// The page itself, read as text: what it must say on a phone (M1-3).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

const PAGE = readFileSync(resolve(import.meta.dirname, '..', 'app', 'index.html'), 'utf8');

/** The bodies of every `@media (max-width:860px)` block, braces matched. */
function phoneBlocks(css: string): string[] {
  const out: string[] = [];
  const head = /@media \(max-width:\s*860px\)\s*\{/g;
  for (let m = head.exec(css); m; m = head.exec(css)) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    while (i < css.length && depth > 0) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') depth--;
      i++;
    }
    out.push(css.slice(start, i - 1));
  }
  return out;
}

describe('the page on a phone (M1-3)', () => {
  it('has phone blocks to look in', () => {
    assert.ok(phoneBlocks(PAGE).length > 0);
  });

  it('never hides the notice that this is for teaching, not patient care', () => {
    for (const block of phoneBlocks(PAGE)) {
      for (const rule of block.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selectors = (rule[1] ?? '').split(',').map((s) => s.trim());
        if (selectors.includes('.edu')) assert.doesNotMatch(rule[2] ?? '', /display\s*:\s*none/, `.edu is hidden by: ${rule[0].trim()}`);
      }
    }
  });

  // M1-5: the stage keeps at least 44% of a 390 x 844 screen. The header is about 110px once
  // the mode switch is one line, so the stage needs at least half of the rest.
  it('gives the stage at least half of the room under the header', () => {
    const rows = phoneBlocks(PAGE)
      .flatMap((b) => [...b.matchAll(/(?:^|[;}\s])\.app\{[^}]*grid-template-rows:\s*minmax\(0,\s*(\d+)fr\)\s*minmax\(0,\s*(\d+)fr\)/g)])
      .map((m) => [Number(m[1]), Number(m[2])] as const);
    assert.equal(rows.length, 1, 'one phone rule sets the two rows');
    const [stage, sheet] = rows[0] ?? [0, 1];
    assert.ok(stage / (stage + sheet) >= 0.5, `the stage has ${stage}fr of ${stage + sheet}fr`);
  });

  it('keeps the mode switch on one line, after every phone rule for its labels', () => {
    const blocks = phoneBlocks(PAGE).join('\n');
    const last = [...blocks.matchAll(/(^|[;}\s])\.(mode|seg) label\{([^}]*)\}/g)].filter((m) => m[2] === 'mode').at(-1);
    assert.ok(last, 'a phone rule for the mode labels');
    assert.match(last[3] ?? '', /white-space\s*:\s*nowrap/);
    // A later .seg label rule with padding would undo it, as it did.
    const after = blocks.slice((last.index ?? 0) + last[0].length);
    assert.doesNotMatch(after, /(^|[;}\s])\.seg label\{[^}]*padding/);
  });

  // M1-4 finding 5: a short phone (667px, as the iPhone SE) keeps 44% for the stage too.
  it('gives the stage more on a short phone', () => {
    const head = /@media \(max-width:\s*860px\) and \(max-height:\s*700px\)\s*\{([^}]*\{[^}]*\})*[^}]*\}/.exec(PAGE);
    assert.ok(head, 'a rule for short phones');
    const rows = /\.app\{[^}]*grid-template-rows:\s*minmax\(0,\s*(\d+)fr\)\s*minmax\(0,\s*(\d+)fr\)/.exec(head[0]);
    assert.ok(rows, 'it sets the two rows');
    const stage = Number(rows[1]);
    const sheet = Number(rows[2]);
    assert.ok(stage / (stage + sheet) >= 0.54, `the stage has ${stage}fr of ${stage + sheet}fr`);
  });

  it('still says it', () => {
    assert.match(PAGE, /<span class="edu">Teaching tool · not for patient care<\/span>/);
  });
});
