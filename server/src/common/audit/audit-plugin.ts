import { ClientSession, Schema, Types } from 'mongoose';
import {
  AuditAction as AuditActionEnum,
  AuditCategory,
  AuditOutcome,
} from './audit-log.schema';
import { SECRET_KEY, sanitizeForAudit } from './audit-redact';
import {
  buildAuditEntry,
  insertAuditEntries,
  insertAuditEntry,
} from './audit-writer';

type AuditAction = 'CREATE' | 'UPDATE' | 'DELETE';
type Snapshot = Record<string, unknown> | null;
type LeanQuery<T> = {
  session: (session: ClientSession | null) => LeanQuery<T>;
  lean: () => { exec: () => Promise<T> };
};
type AuditCollectionLike = {
  insertOne: (
    doc: object,
    options?: { session?: ClientSession },
  ) => Promise<unknown>;
  insertMany: (
    docs: object[],
    options?: { session?: ClientSession; ordered?: boolean },
  ) => Promise<unknown>;
};
type AuditModelLike = {
  modelName: string;
  db: { collection: (name: string) => AuditCollectionLike };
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
const maxAuditedDocuments = 1_000;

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
    if (SECRET_KEY.test(path.split('.').pop() ?? '')) {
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

    const normalizedLeft = sanitizeForAudit(left);
    const normalizedRight = sanitizeForAudit(right);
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

/** Builds the audit entry for one change, or null when nothing worth recording changed. */
function auditEntryFor(
  modelName: string,
  action: AuditAction,
  id: unknown,
  before: Snapshot,
  after: Snapshot,
) {
  if (modelName === 'AuditLog') return null;

  const changes = buildChanges(before, after);
  if (changes.length === 0) return null;

  const entityId =
    id instanceof Types.ObjectId
      ? id.toHexString()
      : typeof id === 'string' || typeof id === 'number'
        ? String(id)
        : undefined;

  return buildAuditEntry({
    category: AuditCategory.DATA,
    action: AuditActionEnum[action],
    outcome: AuditOutcome.SUCCESS,
    entity: modelName,
    entityId,
    changes,
  });
}

async function writeAudit(
  model: Pick<AuditModelLike, 'db' | 'modelName'>,
  action: AuditAction,
  id: unknown,
  before: Snapshot,
  after: Snapshot,
  session?: ClientSession,
): Promise<void> {
  const entry = auditEntryFor(model.modelName, action, id, before, after);
  if (!entry) return;
  await insertAuditEntry(entry, { session, connection: model.db as never });
}

/** Records many changes with one insert, inside the same session as the data they describe. */
async function writeAudits(
  model: Pick<AuditModelLike, 'db' | 'modelName'>,
  changes: Array<{
    action: AuditAction;
    id: unknown;
    before: Snapshot;
    after: Snapshot;
  }>,
  session?: ClientSession,
): Promise<void> {
  const entries = changes
    .map((change) =>
      auditEntryFor(
        model.modelName,
        change.action,
        change.id,
        change.before,
        change.after,
      ),
    )
    .filter((entry) => entry !== null);
  await insertAuditEntries(entries, {
    session,
    connection: model.db as never,
  });
}

export function auditPlugin(schema: Schema, _options?: unknown): void {
  void _options;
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
    'findOneAndReplace',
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

  schema.post('insertMany', async function (docs: unknown) {
    const model = this as AuditModelLike;
    const inserted = Array.isArray(docs) ? docs : [docs];
    // Documents from one insertMany share a session, so their audit rows go in one insert.
    const bySession = new Map<
      ClientSession | undefined,
      Array<{
        action: AuditAction;
        id: unknown;
        before: Snapshot;
        after: Snapshot;
      }>
    >();
    for (const doc of inserted) {
      const snapshot =
        doc && typeof (doc as { toObject?: unknown }).toObject === 'function'
          ? (doc as { toObject: (o: object) => Snapshot }).toObject({
              depopulate: true,
              getters: false,
              virtuals: false,
            })
          : (doc as Snapshot);
      if (!snapshot) continue;
      const session =
        typeof (doc as { $session?: unknown }).$session === 'function'
          ? ((doc as { $session: () => ClientSession | null }).$session() ??
            undefined)
          : undefined;
      const group = bySession.get(session) ?? [];
      group.push({
        action: 'CREATE',
        id: snapshot._id,
        before: null,
        after: snapshot,
      });
      bySession.set(session, group);
    }
    for (const [session, changes] of bySession) {
      await writeAudits(model, changes, session);
    }
  });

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

      await writeAudits(
        query.model,
        before.map((oldDoc) => ({
          action: removed ? 'DELETE' : 'UPDATE',
          id: oldDoc?._id,
          before: oldDoc,
          after: afterById.get(String(oldDoc?._id)) ?? null,
        })),
        session,
      );
    });
  }
}
