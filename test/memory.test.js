import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { indexOf, readMemory, staleEntries } from '../scripts/memory.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const entry = (fields = {}, body = 'Because.') => `---\n${Object.entries({ summary: 'A thing', files: 'src/a.js', source: 'a commit', checked: '2027-01-02', ...fields }).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n\n${body}\n`;

function project(t, files) {
  const folder = mkdtempSync(join(tmpdir(), 'memory-'));
  t.after(() => rmSync(folder, { recursive: true }));
  for (const [name, text] of Object.entries({ 'src/a.js': '', ...files })) {
    mkdirSync(join(folder, name, '..'), { recursive: true });
    writeFileSync(join(folder, name), text);
  }
  return folder;
}

test('the project memory is sound, and its index is up to date', () => {
  const memory = readMemory(root);
  assert.deepEqual(memory.problems, []);
  assert.equal(readFileSync(join(root, 'docs/memory/INDEX.md'), 'utf8').replace(/\r\n/g, '\n'), indexOf(memory), 'run "npm run memory" and commit docs/memory/INDEX.md');
});

test('what is wrong with a memory entry is explained', (t) => {
  const problemsOf = (text, name = 'a-thing.md') => readMemory(project(t, { [`docs/memory/lessons/${name}`]: text })).problems.join('\n');
  assert.equal(problemsOf(entry()), '');
  assert.match(problemsOf('Just text'), /has to start with ---/);
  assert.match(problemsOf(entry(), 'A Thing.md'), /name it like-this\.md/);
  assert.match(problemsOf(entry({ source: null })), /source is missing/);
  assert.match(problemsOf(entry({ checked: 'today' })), /date like/);
  assert.match(problemsOf(entry({ files: 'src/a.js, src/gone.js' })), /src\/gone\.js does not exist/);
  assert.match(problemsOf(entry({ replaced_by: 'lessons/gone.md' })), /replaced_by lessons\/gone\.md does not exist/);
  assert.match(problemsOf(entry({}, 'x'.repeat(2501))), /over 2500/);
  assert.match(problemsOf(entry({}, 'Ask sam@front.test')), /repository is public/);
  assert.equal(problemsOf(entry({}, 'Ask sam@example.com')), '');
});

test('replaced entries stay on file but leave the index', (t) => {
  const memory = readMemory(project(t, {
    'docs/memory/decisions/old-way.md': entry({ summary: 'The old way', replaced_by: 'decisions/new-way.md' }),
    'docs/memory/decisions/new-way.md': entry({ summary: 'The new way' }),
  }));
  assert.deepEqual(memory.problems, []);
  assert.match(indexOf(memory), /\[new-way\]\(decisions\/new-way\.md\): The new way/);
  assert.doesNotMatch(indexOf(memory), /old-way/);
});

test('an entry is stale once its files change after it was checked', (t) => {
  const folder = project(t, { 'docs/memory/lessons/old.md': entry({ checked: '2026-01-01' }), 'docs/memory/lessons/new.md': entry({ checked: '2026-03-01' }) });
  const git = (...args) => execFileSync('git', args, { cwd: folder, env: { ...process.env, GIT_COMMITTER_DATE: '2026-02-01T12:00:00Z', GIT_AUTHOR_DATE: '2026-02-01T12:00:00Z' } });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'First');
  assert.deepEqual(staleEntries(folder, readMemory(folder)), [{ path: 'docs/memory/lessons/old.md', checked: '2026-01-01', files: ['src/a.js'] }]);
});
