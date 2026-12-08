// One order for Back and Escape (M2-3, D262). Escape on the web and Android's Back
// (through `platform.onBack`) both ask this what to undo, so the two can never disagree.
// Pure, and decides nothing about the scene: main.ts carries out the answer.

export type BackAction = 'end-walk' | 'leave-present' | 'close-part' | 'leave-app';

export interface BackState {
  readonly walking: boolean;
  readonly presenting: boolean;
  /** A part is chosen. In presentation its card is hidden, and presentation is undone first. */
  readonly partOpen: boolean;
}

/** The innermost thing open is undone first; with nothing open, Back leaves the app. */
export function backAction(s: BackState): BackAction {
  if (s.walking) return 'end-walk';
  if (s.presenting) return 'leave-present';
  if (s.partOpen) return 'close-part';
  return 'leave-app';
}
