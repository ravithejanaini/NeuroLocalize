// Compiles src/ to browser JavaScript in dist/app and places the page beside it.
// Three.js is not bundled: the pinned package's build is copied to dist/vendor, the page loads
// it through an import map, and the offline worker lists it with the rest (D49, D251).
//   node scripts/build.ts [--out <dir>]   default dist
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';

const ROOT = resolve(import.meta.dirname, '..');
const DEFAULT_OUT = join(ROOT, 'dist');
const { values } = parseArgs({ options: { out: { type: 'string' } } });
const DIST = values.out === undefined ? DEFAULT_OUT : resolve(values.out);

// The output folder is emptied first, so only clear one that is plainly ours to clear.
const ours = (dir: string): boolean =>
  dir === DEFAULT_OUT || !existsSync(dir) || readdirSync(dir).length === 0 || existsSync(join(dir, 'sw.js'));
if (!ours(DIST)) throw new Error(`${DIST} is not empty and is not an earlier build; not deleting it`);

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
execFileSync(process.execPath, [join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.build.json', '--outDir', join(DIST, 'app')], {
  cwd: ROOT,
  stdio: 'inherit',
});
for (const f of ['index.html', 'manifest.webmanifest', 'icon.svg']) copyFileSync(join(ROOT, 'app', f), join(DIST, f));
// This version of the minified build is one file; test/build.test.ts fails if that changes.
const THREE = join(ROOT, 'node_modules', 'three');
mkdirSync(join(DIST, 'vendor'));
copyFileSync(join(THREE, 'build', 'three.module.min.js'), join(DIST, 'vendor', 'three.module.min.js'));
mkdirSync(join(DIST, 'licences'));
copyFileSync(join(THREE, 'LICENSE'), join(DIST, 'licences', 'three.LICENSE.txt'));

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [relative(DIST, full).split(sep).join('/')];
  });
// The offline worker lists every built file and is versioned by their content.
const shell = files(DIST).sort();
const hash = createHash('sha256');
for (const f of shell) hash.update(f).update(readFileSync(join(DIST, f)));
const worker = readFileSync(join(ROOT, 'app', 'sw.template.js'), 'utf8')
  .replace("'__VERSION__'", JSON.stringify(hash.digest('hex').slice(0, 12)))
  .replace('__FILES__', JSON.stringify(shell));
writeFileSync(join(DIST, 'sw.js'), worker);

const out = files(DIST);
const bytes = out.reduce((n, f) => n + statSync(join(DIST, f)).size, 0);
console.log(`dist: ${out.length} files, ${(bytes / 1024).toFixed(1)} KiB (includes Three.js; the fonts load from Google Fonts)`);
