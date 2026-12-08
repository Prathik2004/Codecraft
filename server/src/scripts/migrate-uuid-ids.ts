import '../config/load-environment';
import { randomUUID } from 'node:crypto';
import { connect, connection, disconnect } from 'mongoose';

/**
 * One-off migration: rewrites every MongoDB ObjectId in the database (document ids, references and
 * embedded ids) to a UUID string, keeping all references consistent.
 *
 * Safety: each collection is first renamed to `_backup_objectid_<name>` and a converted copy is written
 * under the original name with the same indexes. Drop the backups once you have checked the result.
 * Run `npm run migrate:teachers` first. Users are signed out afterwards because their ids change.
 *
 * Usage: npm run migrate:uuid-ids --workspace server   (with MONGODB_URI set)
 */
const BACKUP_PREFIX = '_backup_objectid_';
const OBJECT_ID_TEXT = /^[0-9a-f]{24}$/;

type Json = unknown;

function isObjectId(value: unknown): value is { toHexString(): string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { _bsontype?: string })._bsontype === 'ObjectId'
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

const ids = new Map<string, string>();

function collect(value: Json): void {
  if (isObjectId(value)) {
    const hex = value.toHexString();
    if (!ids.has(hex)) ids.set(hex, randomUUID());
  } else if (Array.isArray(value)) {
    value.forEach(collect);
  } else if (isPlainObject(value)) {
    Object.values(value).forEach(collect);
  }
}

function convert(value: Json): Json {
  if (isObjectId(value)) return ids.get(value.toHexString());
  // Some fields (audit entity ids) hold the hex text of an id.
  if (typeof value === 'string' && OBJECT_ID_TEXT.test(value) && ids.has(value)) {
    return ids.get(value);
  }
  if (Array.isArray(value)) return value.map(convert);
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, convert(entry)]),
    );
  }
  return value;
}

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('Set MONGODB_URI before running this migration');
  await connect(uri);
  const db = connection.db;
  if (!db) throw new Error('Database connection is not ready');

  const names = (await db.listCollections().toArray())
    .map((entry) => entry.name)
    .filter((name) => !name.startsWith('system.') && !name.startsWith(BACKUP_PREFIX));

  const sources = new Map<string, Record<string, unknown>[]>();
  for (const name of names) {
    const docs = await db.collection(name).find({}).toArray();
    docs.forEach(collect);
    sources.set(name, docs);
  }

  let converted = 0;
  for (const name of names) {
    const docs = sources.get(name) ?? [];
    if (docs.length > 0 && docs.every((doc) => typeof doc._id === 'string')) {
      console.log(`${name}: already uses string ids, skipped`);
      continue;
    }
    const indexes = (await db.collection(name).indexes()).filter((index) => index.name !== '_id_');
    await db.collection(name).rename(`${BACKUP_PREFIX}${name}`, { dropTarget: true });
    const target = db.collection(name);
    if (docs.length > 0) await target.insertMany(docs.map((doc) => convert(doc) as Record<string, unknown>));
    for (const index of indexes) {
      const { key, name: indexName, v: _v, ns: _ns, ...options } = index as Record<string, unknown> & { key: Record<string, 1 | -1>; name: string };
      void _v;
      void _ns;
      await target.createIndex(key, { ...options, name: indexName });
    }
    converted += docs.length;
    console.log(`${name}: ${docs.length} documents converted`);
  }
  console.log(`Done. ${converted} documents rewritten; originals kept as ${BACKUP_PREFIX}<name>.`);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Migration failed');
    process.exitCode = 1;
  })
  .finally(() => disconnect());
