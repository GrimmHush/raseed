import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ReportId, REPORT_ROLES } from '@raseed/shared';

/**
 * C28 (D-131): docs/reports.md documents every report. Each `ReportId` has its own `## ... (`ID`)` heading, and the
 * section names the roles `REPORT_ROLES` gives it, so a new report or a role change fails here until the document says so.
 */
const doc = readFileSync(join(__dirname, '../../../../docs/reports.md'), 'utf8');

function section(id: string): string | null {
  const heading = new RegExp(`^## .*\\(\`${id}\`\\)\\s*$`, 'm').exec(doc);
  if (!heading) return null;
  const rest = doc.slice(heading.index + heading[0].length);
  const next = rest.search(/^## /m);
  return next === -1 ? rest : rest.slice(0, next);
}

describe('docs/reports.md', () => {
  it.each(Object.values(ReportId))('has a heading for %s', (id) => {
    expect(section(id)).not.toBeNull();
  });

  it.each(Object.values(ReportId))('names the roles REPORT_ROLES gives %s, and only those', (id) => {
    const body = section(id) ?? '';
    const line = /^- \*\*Roles:\*\* (.*)$/m.exec(body);
    expect(line).not.toBeNull();
    const named = [...line![1]!.matchAll(/`([A-Z_]+)`/g)].map((m) => m[1]).sort();
    expect(named).toEqual([...REPORT_ROLES[id]].sort());
  });

  it.each(['Inputs', 'Filters', 'Formula', 'Sort', 'Totals', 'Provisional', 'Cap', 'Decisions'])('every section has a %s line', (field) => {
    const missing = Object.values(ReportId).filter((id) => !new RegExp(`^- \\*\\*${field}:\\*\\* \\S`, 'm').test(section(id) ?? ''));
    expect(missing).toEqual([]);
  });
});
