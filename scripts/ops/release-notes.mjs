#!/usr/bin/env node
// M25 T8 (checklist 20 "Release notes generated from conventional commits"): the commit subjects between two refs,
// grouped for a release record.
//
//   pnpm release:notes <fromRef> [toRef=origin/master]
//
// Reads `git log --no-merges` (the merge commits carry no conventional subject), prints Markdown to stdout, no hashes
// (the history was rewritten once; D-163). `docs` and `test` commits are left out. No dependency;
// scripts/ops/release-notes.test.mjs pins parseSubject and render.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const SUBJECT = /^(\w+)(?:\(([^)]*)\))?(!)?: (.+)$/;

// Section order is the output order.
const SECTIONS = [
  ['Features', ['feat']],
  ['Fixes', ['fix']],
  ['Performance', ['perf']],
  ['Other changes', ['refactor', 'build', 'ci', 'chore']],
];
const LEFT_OUT = ['docs', 'test'];

/** @returns {{ type: string, scope: string | null, breaking: boolean, text: string } | null} */
export function parseSubject(subject) {
  const m = SUBJECT.exec(subject);
  return m ? { type: m[1], scope: m[2] || null, breaking: m[3] === '!', text: m[4] } : null;
}

const line = (p) => `- ${p.scope ? `${p.scope}: ` : ''}${p.text}`;

/**
 * @param {{ hash: string, subject: string }[]} commits
 * @param {string} title
 */
export function render(commits, title) {
  const parsed = commits.map((c) => ({ subject: c.subject, p: parseSubject(c.subject) }));
  const groups = [
    ['Breaking', parsed.filter((c) => c.p?.breaking).map((c) => line(c.p))],
    ...SECTIONS.map(([heading, types]) => [
      heading,
      parsed.filter((c) => c.p && !c.p.breaking && types.includes(c.p.type)).map((c) => line(c.p)),
    ]),
    [
      'Unlabelled',
      parsed
        .filter((c) => !c.p || (!c.p.breaking && ![...LEFT_OUT, ...SECTIONS.flatMap(([, t]) => t)].includes(c.p.type)))
        .map((c) => `- ${c.subject}`),
    ],
  ].filter(([, lines]) => lines.length > 0);
  if (groups.length === 0) return `## ${title}\n\nNo user-facing commits.\n`;
  return `## ${title}\n\n${groups.map(([h, lines]) => `### ${h}\n${lines.join('\n')}\n`).join('\n')}`;
}

function main() {
  const [from, to = 'origin/master'] = process.argv.slice(2);
  if (!from) throw new Error('usage: pnpm release:notes <fromRef> [toRef=origin/master]');
  for (const ref of [from, to]) {
    try {
      execFileSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { stdio: 'ignore' });
    } catch {
      throw new Error(`unknown ref: ${ref}`);
    }
  }
  const log = execFileSync('git', ['log', '--no-merges', '--format=%H%x09%s', `${from}..${to}`], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const commits = log
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf('\t');
      return { hash: l.slice(0, i), subject: l.slice(i + 1) };
    });
  process.stdout.write(render(commits, `${from} to ${to}`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (err) {
    console.error(`release:notes: ${err.message}`);
    process.exitCode = 1;
  }
}
