import { randomUUID } from 'node:crypto';
import type { Schema } from 'mongoose';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function newId(): string {
  return randomUUID();
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

/**
 * Every collection (and every embedded array item that has its own `_id`) is identified by a UUID
 * string instead of a MongoDB ObjectId. Call this on a schema before compiling its model.
 */
export function useUuidIds(schema: Schema): Schema {
  schema.add({ _id: { type: String, default: newId } });
  for (const child of schema.childSchemas) {
    if (child.schema.options._id !== false) useUuidIds(child.schema);
  }
  return schema;
}
