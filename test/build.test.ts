// The build is self-contained as far as Three.js goes (D251, M1-1): the page, and the offline
// worker, name the copy in the output and no CDN. Builds once into a temporary folder, so a
// test run never touches dist/.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';

const ROOT = resolve(import.meta.dirname, '..');
const THREE = join(ROOT, 'node_modules', 'three');
const VENDORED = 'vendor/three.module.min.js';

const sha256 = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');

describe('the build serves Three.js and the fonts itself (M1-1, M1-2)', () => {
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

  // M1-2: the fonts are served from the build as well, so the page asks no other host for anything.
  it('names no font host in the page or the worker', () => {
    for (const file of ['index.html', 'sw.js']) {
      assert.doesNotMatch(read(file), /googleapis|gstatic/, file);
    }
  });

  it('links the page to its own font faces', () => {
    assert.match(read('index.html'), /<link rel="stylesheet" href="fonts\.css">/);
  });

  it('has every font the faces name, and the worker lists each', () => {
    const css = read('fonts.css');
    const urls = [...css.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map((m) => m[1] as string);
    assert.equal(urls.length, 14, 'Archivo 3 weights, Plex Mono 3, Source Serif 4 one variable face, each in latin and latin-ext');
    const listed = JSON.parse(/const APP = (\[.*?\]);/.exec(read('sw.js'))?.[1] ?? '[]') as string[];
    for (const url of urls) {
      assert.ok(existsSync(join(out, url)), `${url} is in the output`);
      assert.ok(listed.includes(url), `${url} is cached for offline use`);
    }
  });

  it('keeps the three family names the page asks for', () => {
    const css = read('fonts.css');
    for (const family of ['Archivo', 'Source Serif 4', 'IBM Plex Mono']) assert.match(css, new RegExp(`font-family:\\s*["']${family}["']`), family);
  });

  // M1-4 finding 3: nothing is fetched from elsewhere, so the worker has no list of such files.
  it('has a worker that fetches nothing from another site at install', () => {
    const worker = read('sw.js');
    assert.doesNotMatch(worker, /REMOTE|mode: 'cors'/);
  });

  // M1-4 finding 4: the build marks the folder it writes, and only a marked folder is emptied.
  it('marks its own output, and does not cache the mark', () => {
    assert.ok(existsSync(join(out, '.neurolocalize-build')));
    const listed = JSON.parse(/const APP = (\[.*?\]);/.exec(read('sw.js'))?.[1] ?? '[]') as string[];
    assert.ok(!listed.some((f) => f.includes('.neurolocalize-build')));
  });

  it('refuses to empty a folder it did not write, even one with an sw.js', () => {
    const other = mkdtempSync(join(tmpdir(), 'not-ours-'));
    try {
      writeFileSync(join(other, 'sw.js'), '// someone else');
      writeFileSync(join(other, 'index.html'), '<p>someone else</p>');
      assert.throws(() =>
        execFileSync(process.execPath, [join(ROOT, 'scripts', 'build.ts'), '--out', other], { cwd: ROOT, stdio: 'pipe', timeout: 120_000 }),
      );
      assert.deepEqual(readdirSync(other).sort(), ['index.html', 'sw.js']);
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  it('keeps the licence of each font family with the build', () => {
    for (const [pkg, name] of [
      ['@fontsource/archivo', 'archivo'],
      ['@fontsource-variable/source-serif-4', 'source-serif-4'],
      ['@fontsource/ibm-plex-mono', 'ibm-plex-mono'],
    ] as const) {
      assert.equal(sha256(join(out, 'licences', `${name}.OFL.txt`)), sha256(join(ROOT, 'node_modules', pkg, 'LICENSE')), name);
    }
  });
});
