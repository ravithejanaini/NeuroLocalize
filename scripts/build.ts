// Compiles src/ to browser JavaScript in dist/app and places the page beside it.
// Three.js is not bundled: the pinned package's build is copied to dist/vendor, the page loads
// it through an import map, and the offline worker lists it with the rest (D49, D251). The
// fonts are copied the same way and named by app/fonts.css (M1-2).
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

// The output folder is emptied first, so only clear one that is plainly ours to clear: the
// project's own dist, an empty or absent folder, or one this build marked (M1-4 finding 4).
const MARK = '.neurolocalize-build';
const ours = (dir: string): boolean =>
  dir === DEFAULT_OUT || !existsSync(dir) || readdirSync(dir).length === 0 || existsSync(join(dir, MARK));
if (!ours(DIST)) throw new Error(`${DIST} is not empty and is not an earlier build; not deleting it`);

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
writeFileSync(join(DIST, MARK), 'Written by scripts/build.ts; the next build may empty this folder.\n');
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
// The fonts (M1-2): every file app/fonts.css names, from the pinned @fontsource packages, and
// each family's licence beside them.
const FONTS: Record<string, string> = {
  archivo: join(ROOT, 'node_modules', '@fontsource', 'archivo'),
  'source-serif-4': join(ROOT, 'node_modules', '@fontsource-variable', 'source-serif-4'),
  'ibm-plex-mono': join(ROOT, 'node_modules', '@fontsource', 'ibm-plex-mono'),
};
const fontsCss = readFileSync(join(ROOT, 'app', 'fonts.css'), 'utf8');
writeFileSync(join(DIST, 'fonts.css'), fontsCss);
mkdirSync(join(DIST, 'fonts'));
for (const [, file] of fontsCss.matchAll(/url\(fonts\/([^)]+)\)/g)) {
  const family = Object.keys(FONTS).find((f) => file?.startsWith(`${f}-`));
  if (!family || !file) throw new Error(`fonts.css names ${file}, from no known package`);
  copyFileSync(join(FONTS[family] as string, 'files', file), join(DIST, 'fonts', file));
}
for (const [family, dir] of Object.entries(FONTS)) copyFileSync(join(dir, 'LICENSE'), join(DIST, 'licences', `${family}.OFL.txt`));

// Every built file, less the mark, which is not part of the page.
const files = (dir: string): string[] =>
  readdirSync(dir).filter((name) => name !== MARK).flatMap((name) => {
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
console.log(`dist: ${out.length} files, ${(bytes / 1024).toFixed(1)} KiB (includes Three.js and the fonts; nothing loads from elsewhere)`);
