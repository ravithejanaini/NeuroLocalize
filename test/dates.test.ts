// The day a saved file is named after is the user's own day, not the day in Greenwich (M1-3).
// The zone is set before any Date is made; Node reads TZ afresh when it changes.
process.env.TZ = 'Asia/Kolkata';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { localDay } from '../src/render/dates.ts';

describe('the local day (M1-3)', () => {
  it('is the day on the clock where the user is', () => {
    // 20:00 in London on the 25th is 01:30 on the 26th in India.
    assert.equal(localDay(new Date('2026-11-25T20:00:00Z')), '2026-11-26');
  });

  it('pads the month and the day', () => {
    assert.equal(localDay(new Date('2026-01-04T06:00:00Z')), '2026-01-04');
  });

  it('does not move a time in the middle of the day', () => {
    assert.equal(localDay(new Date('2026-11-25T08:00:00Z')), '2026-11-25');
  });
});
