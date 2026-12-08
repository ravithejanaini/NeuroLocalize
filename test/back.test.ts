// One order for Back and Escape (M2-3, D262). Escape on the web and Android's Back both ask
// `backAction` what to undo: a walk first, then presentation, then the part card, and only when
// none is open does Back leave the app. All eight states of the three flags are listed by hand,
// so a change of order shows here as a failed row, not as a passing rule that was rewritten.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { backAction, type BackAction, type BackState } from '../src/render/back.ts';

const CASES: readonly (readonly [BackState, BackAction])[] = [
  [{ walking: false, presenting: false, partOpen: false }, 'leave-app'],
  [{ walking: false, presenting: false, partOpen: true }, 'close-part'],
  [{ walking: false, presenting: true, partOpen: false }, 'leave-present'],
  [{ walking: false, presenting: true, partOpen: true }, 'leave-present'],
  [{ walking: true, presenting: false, partOpen: false }, 'end-walk'],
  [{ walking: true, presenting: false, partOpen: true }, 'end-walk'],
  [{ walking: true, presenting: true, partOpen: false }, 'end-walk'],
  [{ walking: true, presenting: true, partOpen: true }, 'end-walk'],
];

describe('Back and Escape undo one thing at a time, in one order (M2-3)', () => {
  for (const [state, expected] of CASES) {
    const name = `walking ${state.walking}, presenting ${state.presenting}, part open ${state.partOpen} → ${expected}`;
    it(name, () => assert.equal(backAction(state), expected));
  }

  it('covers every one of the eight states exactly once', () => {
    const seen = new Set(CASES.map(([s]) => `${s.walking}${s.presenting}${s.partOpen}`));
    assert.equal(seen.size, 8);
  });

  it('undoes everything in three presses from the fullest state, then leaves', () => {
    let state: BackState = { walking: true, presenting: true, partOpen: true };
    const done: BackAction[] = [];
    for (let i = 0; i < 4; i++) {
      const a = backAction(state);
      done.push(a);
      if (a === 'end-walk') state = { ...state, walking: false };
      else if (a === 'leave-present') state = { ...state, presenting: false };
      else if (a === 'close-part') state = { ...state, partOpen: false };
    }
    assert.deepEqual(done, ['end-walk', 'leave-present', 'close-part', 'leave-app']);
  });
});
