import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, access, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {stagePages} from './stage-pages.mjs';

test('Pages artifact includes public assets and excludes code, secrets and repository metadata', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'rh-pages-test-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  const root = path.join(base, 'checkout'), output = path.join(base, 'artifact');
  await mkdir(root);
  for (const dir of ['assets', 'data', '.well-known', 'scripts', '.git', 'private']) await mkdir(path.join(root, dir));
  for (const [file, text] of Object.entries({'index.html':'public', 'CNAME':'railhygiene.in', '.nojekyll':'', 'assets/main.js':'public', 'data/latest.json':'{}', '.well-known/assetlinks.json':'[]', '.env':'secret', 'serviceAccountKey.json':'secret', 'scripts/driver.mjs':'private', 'private/key.json':'secret', 'REPORT.md':'internal'}))
    await writeFile(path.join(root, file), text);
  const result = await stagePages(root, output);
  assert.equal(result.files, 6);
  assert.equal(await readFile(path.join(output, '.well-known/assetlinks.json'), 'utf8'), '[]');
  for (const file of ['.git', '.env', 'serviceAccountKey.json', 'scripts', 'private', 'REPORT.md']) await assert.rejects(access(path.join(output, file)));
  await assert.rejects(stagePages(root, path.join(root, 'artifact')), /outside/);
});

test('Pages artifact fails closed on private files within public folders', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'rh-pages-test-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  const root = path.join(base, 'checkout'); await mkdir(path.join(root, 'data'), {recursive: true});
  await writeFile(path.join(root, 'index.html'), 'public');
  await writeFile(path.join(root, 'data/.env'), 'secret');
  await assert.rejects(stagePages(root, path.join(base, 'artifact')), /Private path/);
});
