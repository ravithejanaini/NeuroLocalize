// The user's own calendar day, for naming what they save (M1-3). Built from the local clock: the
// UTC date is a day behind in India between midnight and half past five in the morning.
const pad = (n: number): string => String(n).padStart(2, '0');

/** The local date as YYYY-MM-DD. */
export const localDay = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
