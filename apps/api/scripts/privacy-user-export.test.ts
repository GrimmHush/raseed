import { writeUserExport, type ExportTarget } from './privacy-user-export';

/** M19 (T5, audit-24 row 30, ruling M19-f, D-181): the export is recorded in the platform trail before it is served. */
describe('writeUserExport', () => {
  const companyId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const adminId = '33333333-3333-4333-8333-333333333333';
  const data = { format: 'raseed-user-export/1', tenantUser: { user: { id: userId, email: 'person@example.com', name: 'A Person' } }, platformAdmin: null };

  const recorder = () => {
    const events: string[] = [];
    const entries: unknown[] = [];
    const out: string[] = [];
    return {
      events,
      entries,
      out,
      deps: {
        directory: {
          recordPlatformAuditStrict: async (entry: unknown) => {
            events.push('audit');
            entries.push(entry);
          },
        },
        out: (s: string) => {
          events.push('out');
          out.push(s);
        },
      },
    };
  };

  it('writes PERSONAL_DATA_EXPORTED (ids only) before the JSON, then the JSON once', async () => {
    const r = recorder();
    const target: ExportTarget = { companyId, userId, adminId: null };
    await writeUserExport(data, target, r.deps);
    expect(r.events).toEqual(['audit', 'out']);
    expect(r.entries).toEqual([
      { platformAdminId: null, action: 'PERSONAL_DATA_EXPORTED', companyId, details: { via: 'cli', companyId, targetUserId: userId, targetAdminId: null } },
    ]);
    // Never the email or the name in the trail.
    expect(JSON.stringify(r.entries)).not.toMatch(/person@example\.com|A Person/);
    expect(r.out).toHaveLength(1);
    expect(JSON.parse(r.out[0]!)).toEqual(data);
  });

  it('a platform admin only: no company on the row, the admin id in details', async () => {
    const r = recorder();
    await writeUserExport(data, { companyId: null, userId: null, adminId }, r.deps);
    expect(r.entries).toEqual([
      { platformAdminId: null, action: 'PERSONAL_DATA_EXPORTED', details: { via: 'cli', companyId: null, targetUserId: null, targetAdminId: adminId } },
    ]);
    expect(r.events).toEqual(['audit', 'out']);
  });

  it('Review Focus 5: a failed audit write rejects and nothing reaches stdout', async () => {
    const out = jest.fn();
    const directory = { recordPlatformAuditStrict: async () => Promise.reject(new Error('platform db down')) };
    const failed = writeUserExport(data, { companyId, userId, adminId: null }, { directory, out });
    // A plain Error whose first line is the operator's message (main prints a plain Error's message, never only a trace).
    await expect(failed).rejects.toThrow(/^nothing was exported: the audit row could not be written\n/);
    await expect(failed).rejects.toHaveProperty('constructor', Error);
    expect(out).not.toHaveBeenCalled();
  });
});
