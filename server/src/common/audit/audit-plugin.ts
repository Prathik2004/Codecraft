import { ClientSession, Schema, Types } from 'mongoose';
import { auditContext } from './audit-context';
import { isUuid, newId } from '../uuid';

type AuditAction = 'CREATE' | 'UPDATE' | 'DELETE';
type Snapshot = Record<string, unknown> | null;
type LeanQuery<T> = {
  session: (session: ClientSession | null) => LeanQuery<T>;
  lean: () => { exec: () => Promise<T> };
};
type AuditModelLike = {
  modelName: string;
  db: {
    collection: (name: string) => {
      insertOne: (
        doc: object,
        options?: { session?: ClientSession },
      ) => Promise<unknown>;
    };
  };
  findById: (id: unknown) => LeanQuery<Snapshot>;
  findOne: (filter: object) => LeanQuery<Snapshot>;
  find: (filter: object) => {
    limit: (value: number) => LeanQuery<Snapshot[]>;
    session: (session: ClientSession | null) => {
      limit: (value: number) => LeanQuery<Snapshot[]>;
    };
  };
};

const excludedKeys = /^(?:_id|__v|createdAt|updatedAt)$/i;
const secretKey = /(password|token|secret|hash|authorization|cookie)/i;
const maxAuditedDocuments = 1_000;

function normalize(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Types.ObjectId) return value.toHexString();
  if (Buffer.isBuffer(value)) return '[binary data omitted]';
  if (typeof value === 'string') {
    if (value.startsWith('data:')) return '[embedded data omitted]';
    return value.length > 2_000 ? `${value.slice(0, 2_000)}…` : value;
  }
  if (Array.isArray(value)) {
    if (depth >= 5) return `[${value.length} items]`;
    return value.slice(0, 50).map((item) => normalize(item, depth + 1));
  }
  if (typeof value === 'object') {
    if (depth >= 5) return '[nested object omitted]';
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !secretKey.test(key))
        .slice(0, 100)
        .map(([key, child]) => [key, normalize(child, depth + 1)]),
    );
  }
  return value;
}

function buildChanges(
  before: Snapshot,
  after: Snapshot,
): Array<{ path: string; before?: unknown; after?: unknown }> {
  const changes: Array<{ path: string; before?: unknown; after?: unknown }> =
    [];

  const visit = (
    left: unknown,
    right: unknown,
    path: string,
    depth: number,
  ) => {
    if (changes.length >= 100) return;
    if (secretKey.test(path.split('.').pop() ?? '')) {
      if (JSON.stringify(left) !== JSON.stringify(right)) {
        changes.push({ path: path || '$redacted' });
      }
      return;
    }

    if (
      left &&
      right &&
      typeof left === 'object' &&
      typeof right === 'object' &&
      !Array.isArray(left) &&
      !Array.isArray(right) &&
      !(left instanceof Date) &&
      !(right instanceof Date) &&
      !(left instanceof Types.ObjectId) &&
      !(right instanceof Types.ObjectId) &&
      depth < 5
    ) {
      const leftRecord = left as Record<string, unknown>;
      const rightRecord = right as Record<string, unknown>;
      const keys = new Set([
        ...Object.keys(leftRecord),
        ...Object.keys(rightRecord),
      ]);
      for (const key of keys) {
        if (excludedKeys.test(key)) continue;
        visit(
          leftRecord[key],
          rightRecord[key],
          path ? `${path}.${key}` : key,
          depth + 1,
        );
      }
      return;
    }

    const normalizedLeft = normalize(left);
    const normalizedRight = normalize(right);
    if (JSON.stringify(normalizedLeft) === JSON.stringify(normalizedRight)) {
      return;
    }

    changes.push({
      path: path || '$document',
      ...(left !== undefined ? { before: normalizedLeft } : {}),
      ...(right !== undefined ? { after: normalizedRight } : {}),
    });
  };

  visit(before, after, '', 0);
  if (changes.length === 100)
    changes.push({ path: '[additional changes omitted]' });
  return changes;
}

async function writeAudit(
  model: {
    db: {
      collection: (name: string) => {
        insertOne: (
          doc: object,
          options?: { session?: ClientSession },
        ) => Promise<unknown>;
      };
    };
    modelName: string;
  },
  action: AuditAction,
  id: unknown,
  before: Snapshot,
  after: Snapshot,
  session?: ClientSession,
): Promise<void> {
  if (model.modelName === 'AuditLog') return;

  const changes = buildChanges(before, after);
  if (changes.length === 0) return;

  const context = auditContext.getStore();
  const actorId =
    context?.actorId && isUuid(context.actorId) ? context.actorId : null;
  const entityId =
    id instanceof Types.ObjectId
      ? id.toHexString()
      : typeof id === 'string' || typeof id === 'number'
        ? String(id)
        : undefined;

  await model.db.collection('audit_logs').insertOne(
    {
      _id: newId() as never,
      occurredAt: new Date(),
      actorId,
      actorRole: context?.actorRole ?? 'SYSTEM',
      requestId: context?.requestId,
      ip: context?.ip,
      userAgent: context?.userAgent,
      action,
      entity: model.modelName,
      entityId,
      changes,
    },
    session ? { session } : undefined,
  );
}

export function auditPlugin(schema: Schema): void {
  schema.pre('save', async function () {
    const model = this.constructor as unknown as AuditModelLike;
    const session = this.$session();
    this.$locals.auditAction = this.isNew ? 'CREATE' : 'UPDATE';
    this.$locals.auditBefore = this.isNew
      ? null
      : await model
          .findById(this._id)
          .session(session ?? null)
          .lean()
          .exec();
    this.$locals.auditSession = session;
  });

  schema.post('save', async function (doc) {
    const locals = doc.$locals;
    await writeAudit(
      doc.constructor as unknown as AuditModelLike,
      (locals.auditAction as AuditAction) ?? 'UPDATE',
      doc._id,
      (locals.auditBefore as Snapshot) ?? null,
      doc.toObject({ depopulate: true, getters: false, virtuals: false }),
      locals.auditSession as ClientSession | undefined,
    );
    delete locals.auditBefore;
    delete locals.auditAction;
    delete locals.auditSession;
  });

  const singleDocumentOperations = [
    'updateOne',
    'findOneAndUpdate',
    'replaceOne',
    'deleteOne',
    'findOneAndDelete',
  ] as const;

  for (const operation of singleDocumentOperations) {
    schema.pre(operation, async function () {
      const query = this as typeof this & {
        model: {
          findOne: AuditModelLike['findOne'];
        };
        getQuery: () => object;
        getOptions: () => { session?: ClientSession };
        $locals: Record<string, unknown>;
      };
      query.$locals = query.$locals ?? {};
      const session = query.getOptions().session;
      query.$locals.auditSession = session;
      query.$locals.auditBefore = await query.model
        .findOne(query.getQuery())
        .session(session ?? null)
        .lean()
        .exec();
    });

    schema.post(operation, async function () {
      const query = this as typeof this & {
        model: AuditModelLike;
        $locals: Record<string, unknown>;
      };
      const before = (query.$locals?.auditBefore as Snapshot) ?? null;
      if (!before) return;
      const session = query.$locals?.auditSession as ClientSession | undefined;

      const removed =
        operation === 'deleteOne' || operation === 'findOneAndDelete';
      const after = removed
        ? null
        : ((await query.model
            .findById(before._id)
            .session(session ?? null)
            .lean()
            .exec()) as Snapshot);
      await writeAudit(
        query.model,
        removed ? 'DELETE' : 'UPDATE',
        before._id,
        before,
        after,
        session,
      );
    });
  }

  for (const operation of ['updateMany', 'deleteMany'] as const) {
    schema.pre(operation, async function () {
      const query = this as typeof this & {
        model: Pick<AuditModelLike, 'find'>;
        getQuery: () => object;
        getOptions: () => { session?: ClientSession };
        $locals: Record<string, unknown>;
      };
      const session = query.getOptions().session;
      const before = await query.model
        .find(query.getQuery())
        .session(session ?? null)
        .limit(maxAuditedDocuments + 1)
        .lean()
        .exec();
      if (before.length > maxAuditedDocuments) {
        throw new Error(
          `Bulk ${operation} exceeds the audit limit of ${maxAuditedDocuments} documents`,
        );
      }
      query.$locals = query.$locals ?? {};
      query.$locals.auditBefore = before;
      query.$locals.auditSession = session;
    });

    schema.post(operation, async function () {
      const query = this as typeof this & {
        model: Pick<AuditModelLike, 'modelName' | 'db' | 'find'>;
        $locals: Record<string, unknown>;
      };
      const before = (query.$locals?.auditBefore as Snapshot[]) ?? [];
      if (before.length === 0) return;
      const session = query.$locals?.auditSession as ClientSession | undefined;

      const removed = operation === 'deleteMany';
      const afterDocs = removed
        ? []
        : await query.model
            .find({ _id: { $in: before.map((doc) => doc?._id) } })
            .session(session ?? null)
            .lean()
            .exec();
      const afterById = new Map(
        afterDocs.map((doc) => [String(doc?._id), doc]),
      );

      for (const oldDoc of before) {
        const after = afterById.get(String(oldDoc?._id)) ?? null;
        await writeAudit(
          query.model,
          removed ? 'DELETE' : 'UPDATE',
          oldDoc?._id,
          oldDoc,
          after,
          session,
        );
      }
    });
  }
}
