import { Schema } from 'mongoose';
import { auditPlugin } from './audit-plugin';

type PostHook = (this: unknown, docs: unknown) => Promise<void>;

function insertManyHook(): PostHook {
  const schema = new Schema({ title: String });
  auditPlugin(schema);
  const hook = (
    schema as unknown as {
      s: { hooks: { _posts: Map<string, Array<{ fn: PostHook }>> } };
    }
  ).s.hooks._posts.get('insertMany');
  if (!hook?.length) throw new Error('insertMany hook not registered');
  return hook[0].fn;
}

describe('audit plugin bulk inserts', () => {
  it('records every inserted document with a single audit insert', async () => {
    const insertOne = jest.fn().mockResolvedValue(undefined);
    const insertMany = jest.fn().mockResolvedValue(undefined);
    const session = { id: 'session' };
    const model = {
      modelName: 'ClassSession',
      db: { collection: jest.fn(() => ({ insertOne, insertMany })) },
    };
    const docs = ['a', 'b', 'c'].map((id) => ({
      toObject: () => ({ _id: id, title: `Class ${id}` }),
      $session: () => session,
    }));

    await insertManyHook().call(model, docs);

    expect(insertOne).not.toHaveBeenCalled();
    expect(insertMany).toHaveBeenCalledTimes(1);
    const [entries, options] = insertMany.mock.calls[0] as [
      Array<{ entity: string; entityId: string; action: string }>,
      { session: unknown },
    ];
    expect(entries.map((entry) => entry.entityId)).toEqual(['a', 'b', 'c']);
    expect(entries.every((entry) => entry.entity === 'ClassSession')).toBe(
      true,
    );
    expect(entries.every((entry) => entry.action === 'CREATE')).toBe(true);
    expect(options.session).toBe(session);
  });
});
