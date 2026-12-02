// Practice progress is kept by the platform (D49, D252): browser storage on the web and in
// claude.ai, Preferences in the apps. It may come back empty (a private window, cleared data),
// so every access is guarded and the page works without it. Export and import carry it
// between devices.
import { emptyProgress, parseProgress, type Progress } from '../practice/schedule.ts';
import type { Platform } from './platform.ts';

const KEY = 'neurolocalize.progress.v1';

export async function loadProgress(platform: Platform): Promise<Progress> {
  try {
    const text = await platform.load(KEY);
    return text ? parseProgress(text) : emptyProgress();
  } catch {
    return emptyProgress();
  }
}

/** False when nothing would keep it. */
export async function saveProgress(platform: Platform, p: Progress): Promise<boolean> {
  try {
    return await platform.save(KEY, JSON.stringify(p));
  } catch {
    return false;
  }
}

export const exportText = (p: Progress): string => JSON.stringify(p);

/** Null when the text is not progress this page wrote. */
export function importText(text: string): Progress | null {
  const p = parseProgress(text.trim());
  return p.history.length > 0 || Object.keys(p.pathways).length > 0 ? p : null;
}
