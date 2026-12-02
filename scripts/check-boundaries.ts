// Enforces the layer table in CLAUDE.md by parsing source files, so comments and
// string contents can neither trip a rule nor satisfy one. `checkBoundaries(root)` runs the
// rules on any repository root, so test/platform.test.ts can run them on planted fixtures.
import ts from 'typescript';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

export type Violation = { file: string; rule: string; detail: string };

/** The one file in src/ that may name the native layer (M2-2, D260). */
const SEAM = 'src/render/platform.ts';

function specifiers(sf: ts.SourceFile): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      out.push(node.moduleSpecifier.text);
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      out.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Module names in type positions too, such as `import('x').T`, which specifiers() skips. */
function typeImports(sf: ts.SourceFile): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      out.push(node.argument.literal.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Each place the name Capacitor is used as code: an identifier, or a quoted key such as `w['Capacitor']`. */
function capacitorNames(sf: ts.SourceFile): number[] {
  const lines: number[] = [];
  const at = (node: ts.Node): number => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === 'Capacitor') lines.push(at(node));
    if (
      ts.isElementAccessExpression(node) &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      node.argumentExpression.text === 'Capacitor'
    ) {
      lines.push(at(node.argumentExpression));
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines;
}

function hasLogic(sf: ts.SourceFile): string | null {
  let found: string | null = null;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isClassDeclaration(node) ||
      ts.isMethodDeclaration(node)
    ) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      found = `${ts.SyntaxKind[node.kind]} at line ${line + 1}`;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const TYPE_ONLY_KB = new Set(['src/kb/vocab.ts', 'src/kb/types.ts']);

/** Every .ts file under root/dir, as absolute paths; none when the folder is missing. */
function tsFiles(root: string, dir: string): string[] {
  const visit = (abs: string): string[] => {
    let entries: string[];
    try {
      entries = readdirSync(abs);
    } catch {
      return [];
    }
    return entries.flatMap((name) => {
      const full = join(abs, name);
      if (statSync(full).isDirectory()) return visit(full);
      return name.endsWith('.ts') ? [full] : [];
    });
  };
  return visit(join(root, dir));
}

export function checkBoundaries(root: string): Violation[] {
  const rel = (p: string): string => relative(root, p).split(sep).join('/');
  const violations: Violation[] = [];
  const flag = (file: string, rule: string, detail: string): void => {
    violations.push({ file: rel(file), rule, detail });
  };
  const inside = (target: string, dir: string): boolean =>
    rel(target) === dir || rel(target).startsWith(`${dir}/`);

  for (const file of [...tsFiles(root, 'src'), ...tsFiles(root, 'spec')]) {
    const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2023, true);
    const here = rel(file);

    // M2-2: the browser cannot resolve a bare specifier, and only the seam sees the native layer.
    if (here.startsWith('src/')) {
      for (const spec of [...specifiers(sf), ...typeImports(sf)]) {
        if (spec === '@capacitor' || spec.startsWith('@capacitor/'))
          flag(file, 'no-capacitor-import', `imports "${spec}" — plugins are reached through window.Capacitor in ${SEAM}`);
      }
      if (here !== SEAM) {
        for (const line of capacitorNames(sf))
          flag(file, 'capacitor-seam', `names Capacitor at line ${line} — only ${SEAM} may`);
      }
    }

    for (const spec of specifiers(sf)) {
      if (!spec.startsWith('.')) {
        const pinnedLibrary = here.startsWith('src/render/') && spec === 'three';
        if (here.startsWith('src/') && !pinnedLibrary)
          flag(file, 'portable', `non-relative import "${spec}" — only src/render may import "three"`);
        else if (here.startsWith('spec/')) flag(file, 'spec-isolation', `non-relative import "${spec}"`);
        continue;
      }
      const target = resolve(dirname(file), spec);

      if (here.startsWith('src/')) {
        for (const banned of ['spec', 'test', 'scripts']) {
          if (inside(target, banned)) flag(file, 'no-circular-validation', `imports ${rel(target)}`);
        }
      }
      if (here.startsWith('src/kb/') && !inside(target, 'src/kb')) {
        flag(file, 'kb-is-leaf', `imports ${rel(target)}`);
      }
      if (here.startsWith('src/engine/')) {
        if (!inside(target, 'src/kb') && !inside(target, 'src/engine')) {
          flag(file, 'engine-layer', `imports ${rel(target)}`);
        }
        if (rel(target) === 'src/kb/mechanisms.ts' || rel(target) === 'src/kb/render.ts') {
          flag(file, 'engine-ignores-mechanisms', `${rel(target)} explains or draws; it must not drive output`);
        }
      }
      if (here.startsWith('src/geometry/') && !['src/kb', 'src/engine', 'src/geometry'].some((d) => inside(target, d))) {
        flag(file, 'geometry-layer', `imports ${rel(target)} — geometry is pure and may not reach the renderer`);
      }
      if (here.startsWith('src/practice/') && !['src/kb', 'src/engine', 'src/practice'].some((d) => inside(target, d))) {
        flag(file, 'practice-layer', `imports ${rel(target)} — practice is pure and may not reach the renderer`);
      }
      if (here.startsWith('src/practice/') && rel(target) === 'src/kb/mechanisms.ts') {
        flag(file, 'practice-layer', `${rel(target)} explains; it must not decide a case`);
      }
      if (here.startsWith('spec/') && !inside(target, 'spec') && rel(target) !== 'src/kb/vocab.ts') {
        flag(file, 'spec-isolation', `imports ${rel(target)} — expectations may see only the vocabulary`);
      }
    }

    if (here.startsWith('src/kb/') && !TYPE_ONLY_KB.has(here)) {
      const logic = hasLogic(sf);
      if (logic) flag(file, 'kb-is-data', logic);
    }
  }

  // A fixture root has no package.json; the repository always does.
  let pkg: { dependencies?: Record<string, string> } = {};
  try {
    pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as typeof pkg;
  } catch {
    pkg = {};
  }
  if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
    violations.push({
      file: 'package.json',
      rule: 'zero-runtime-deps',
      detail: Object.keys(pkg.dependencies).join(', '),
    });
  }

  return violations;
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, '..');
  const violations = checkBoundaries(root);
  if (violations.length > 0) {
    for (const v of violations) console.error(`✗ [${v.rule}] ${v.file}: ${v.detail}`);
    console.error(`\ncheck-boundaries: ${violations.length} violation(s)`);
    process.exit(1);
  }
  console.log(`check-boundaries: ok (${tsFiles(root, 'src').length} src files, ${tsFiles(root, 'spec').length} spec files)`);
}
