// Builds docs/memory/INDEX.md, and checks that every entry can be trusted. See AGENTS.md.
// npm run memory            writes the index
// npm run memory -- --stale lists entries whose files have changed since someone last checked them
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const KINDS = { decisions: 'Decisions', lessons: 'Lessons' };
const MAX_SUMMARY = 180;
const MAX_BODY = 2500; // characters
const MAX_ENTRIES = 120; // every agent reads the whole index
// The repository is public, and so is everything in here.
const SECRETS = [/-----BEGIN [A-Z ]*PRIVATE KEY/, /\bgh[pousr]_\w{20,}/, /\bgithub_pat_\w{20,}/, /\bsk-[\w-]{20,}/, /\bAKIA[0-9A-Z]{16}\b/, /\b[\w.+-]+@(?!example\.)[\w-]+\.[a-z]{2,}\b/i];
const isDay = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text));

function parse(text) {
  const [, head, body] = text.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) ?? [];
  if (head === undefined) return null;
  return { fields: Object.fromEntries(head.split('\n').filter((l) => l.includes(':')).map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()])), body: body.trim() };
}

/** Gives back the entries, and everything that is wrong with them. root is the project's folder. */
export function readMemory(root) {
  const entries = [], problems = [];
  for (const kind of Object.keys(KINDS)) {
    const folder = join(root, 'docs/memory', kind);
    for (const file of existsSync(folder) ? readdirSync(folder).sort() : []) {
      const path = `docs/memory/${kind}/${file}`;
      const wrong = (text) => problems.push(`${path}: ${text}`);
      if (!/^[a-z0-9]+(-[a-z0-9]+)*\.md$/.test(file)) { wrong('name it like-this.md'); continue; }
      const text = readFileSync(join(folder, file), 'utf8');
      const found = parse(text);
      if (!found) { wrong('it has to start with --- and its fields'); continue; }
      const { fields, body } = found;
      const files = (fields.files ?? '').split(',').map((f) => f.trim()).filter(Boolean);
      for (const name of ['summary', 'source', 'checked']) if (!fields[name]) wrong(`${name} is missing`);
      if (fields.summary?.length > MAX_SUMMARY) wrong(`summary is over ${MAX_SUMMARY} characters`);
      if (fields.checked && !isDay(fields.checked)) wrong('checked has to be a date like 2027-01-31');
      if (!body) wrong('it says nothing');
      if (body.length > MAX_BODY) wrong(`it is over ${MAX_BODY} characters. Split it, or cut it down`);
      for (const f of files) if (!existsSync(join(root, f))) wrong(`${f} does not exist any more`);
      if (fields.replaced_by && !existsSync(join(root, 'docs/memory', fields.replaced_by))) wrong(`replaced_by ${fields.replaced_by} does not exist`);
      if (SECRETS.some((s) => s.test(text))) wrong('it looks like it has a secret or an email address in it, and this repository is public');
      entries.push({ ...fields, kind, path, link: `${kind}/${file}`, files });
    }
  }
  const current = entries.filter((e) => !e.replaced_by);
  if (current.length > MAX_ENTRIES) problems.push(`docs/memory has ${current.length} entries, and ${MAX_ENTRIES} is the most. Merge or remove some.`);
  return { entries, current, problems };
}

export function indexOf({ current }) {
  const list = (kind) => current.filter((e) => e.kind === kind).map((e) => `- [${e.link.split('/')[1].slice(0, -3)}](${e.link}): ${e.summary}`).join('\n') || 'None yet.';
  return `<!-- Made by "npm run memory". Don't edit it by hand. -->
# Project memory

[architecture](architecture.md): how the app fits together today. Read it before your first change.

${Object.entries(KINDS).map(([kind, title]) => `## ${title}\n\n${list(kind)}`).join('\n\n')}
`;
}

/** Entries with a file that was committed to after the day they were last checked. */
export function staleEntries(root, { current }) {
  const changed = (file) => execFileSync('git', ['log', '-1', '--format=%cs', '--', file], { cwd: root, encoding: 'utf8' }).trim();
  return current.map((e) => ({ path: e.path, checked: e.checked, files: e.files.filter((f) => changed(f) > e.checked) })).filter((e) => e.files.length);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const memory = readMemory(root);
  if (process.argv.includes('--stale')) {
    for (const e of staleEntries(root, memory)) console.log(`${e.path} (checked ${e.checked}): ${e.files.join(', ')}`);
  } else {
    writeFileSync(join(root, 'docs/memory/INDEX.md'), indexOf(memory));
    console.log(`${memory.current.length} entries in docs/memory/INDEX.md`);
  }
  if (memory.problems.length) { console.error(memory.problems.join('\n')); process.exitCode = 1; }
}
