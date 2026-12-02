// The build is self-contained as far as Three.js goes (D251, M1-1): the page, and the offline
// worker, name the copy in the output and no CDN. Builds once into a temporary folder, so a
// test run never touches dist/.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';

const ROOT = resolve(import.meta.dirname, '..');
const THREE = join(ROOT, 'node_modules', 'three');
const VENDORED = 'vendor/three.module.min.js';

const sha256 = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');

describe('the build serves Three.js itself (M1-1)', () => {
  let out = '';
  const read = (file: string): string => readFileSync(join(out, file), 'utf8');

  before(
    () => {
      out = mkdtempSync(join(tmpdir(), 'neurolocalize-build-'));
      execFileSync(process.execPath, [join(ROOT, 'scripts', 'build.ts'), '--out', out], {
        cwd: ROOT,
        stdio: 'pipe',
        timeout: 120_000,
      });
    },
    { timeout: 120_000 },
  );
  after(() => rmSync(out, { recursive: true, force: true }));

  it('names no CDN in the page', () => {
    assert.ok(!read('index.html').includes('cdn.jsdelivr.net'));
  });

  it('maps three to the copy beside the page', () => {
    const found = /<script type="importmap">([\s\S]*?)<\/script>/.exec(read('index.html'));
    assert.ok(found?.[1], 'the page has an import map');
    assert.deepEqual(JSON.parse(found[1]), { imports: { three: `./${VENDORED}` } });
  });

  it('copies the pinned build byte for byte', () => {
    assert.equal(sha256(join(out, VENDORED)), sha256(join(THREE, 'build', 'three.module.min.js')));
  });

  it('copies whatever that file imports relatively', () => {
    const imports = [...read(VENDORED).matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)];
    for (const [, specifier] of imports) {
      assert.ok(existsSync(join(out, dirname(VENDORED), specifier!)), `${specifier} is in the output`);
    }
  });

  it('has the offline worker list the copy and fetch nothing from the CDN', () => {
    const worker = read('sw.js');
    assert.ok(!worker.includes('jsdelivr'));
    const listed = /const APP = (\[.*?\]);/.exec(worker);
    assert.ok(listed?.[1], 'the worker has its file list');
    assert.ok((JSON.parse(listed[1]) as string[]).includes(VENDORED));
  });

  it('keeps the Three.js licence with the build', () => {
    assert.equal(sha256(join(out, 'licences', 'three.LICENSE.txt')), sha256(join(THREE, 'LICENSE')));
  });
});
