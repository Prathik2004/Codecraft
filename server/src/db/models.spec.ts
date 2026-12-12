import { auditPlugin } from '../common/audit/audit-plugin';
import * as models from './models';

/** Models audited by hand instead (the Gmail mailbox's push cursor would otherwise flood the log). */
const UNAUDITED = new Set(['AuditLogModel', 'GmailMailboxModel']);

describe('model audit coverage', () => {
  const compiled = Object.entries(models).filter(([name]) =>
    name.endsWith('Model'),
  );

  it.each(compiled)('%s records its changes exactly once', (name, model) => {
    const plugins = (model.schema as unknown as { plugins: { fn: unknown }[] })
      .plugins;
    const count = plugins.filter((plugin) => plugin.fn === auditPlugin).length;
    expect(count).toBe(UNAUDITED.has(name) ? 0 : 1);
  });
});
