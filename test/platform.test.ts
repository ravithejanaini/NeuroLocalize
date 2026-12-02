// The platform seam (M2-2, D252, D253, D260). Every platform is tried here with a fake window,
// since the native projects do not exist yet (M3-1). The native calls are the ones the spike
// saw resolve on Android (docs/mobile-spike.md, Q2, Q10): `Capacitor.Plugins.*`, the directory
// as the string 'CACHE', and a cancelled share rejecting with "Share canceled".
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { checkBoundaries } from '../scripts/check-boundaries.ts';
import { detectPlatform, type Platform } from '../src/render/platform.ts';
import { registerOffline } from '../src/render/offline.ts';
import { loadProgress, saveProgress } from '../src/render/progress-store.ts';
import { emptyProgress, record } from '../src/practice/schedule.ts';

const KEY = 'neurolocalize.progress.v1';

type Call = { readonly name: string; readonly args: readonly unknown[] };

function memoryStorage(): { getItem(k: string): string | null; setItem(k: string, v: string): void; map: Map<string, string> } {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), map };
}

/** A storage that fails the test if anything touches it. */
const untouchable = {
  getItem: (): never => assert.fail('localStorage was read'),
  setItem: (): never => assert.fail('localStorage was written'),
};

/** A Capacitor native window, recording every plugin call; `over` replaces single methods. */
function nativeWindow(
  platform: 'android' | 'ios',
  over: Record<string, Record<string, (...args: never[]) => unknown>> = {},
): { win: object; calls: Call[]; listeners: Map<string, (...args: unknown[]) => void> } {
  const calls: Call[] = [];
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const prefs = new Map<string, string>();
  const plugin = (name: string, methods: Record<string, (...args: never[]) => unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [m, fn] of Object.entries({ ...methods, ...over[name] })) {
      out[m] = (...args: never[]) => {
        calls.push({ name: `${name}.${m}`, args });
        return fn(...args);
      };
    }
    return out;
  };
  const Plugins = {
    App: plugin('App', {
      addListener: (event: string, fn: (...args: unknown[]) => void) => {
        listeners.set(event, fn);
        return Promise.resolve({ remove: () => Promise.resolve() });
      },
      minimizeApp: () => Promise.resolve(),
    }),
    Preferences: plugin('Preferences', {
      get: ({ key }: { key: string }) => Promise.resolve({ value: prefs.get(key) ?? null }),
      set: ({ key, value }: { key: string; value: string }) => Promise.resolve(void prefs.set(key, value)),
    }),
    Filesystem: plugin('Filesystem', {
      writeFile: ({ path }: { path: string }) => Promise.resolve({ uri: `file:///data/user/0/app/cache/${path}` }),
    }),
    Share: plugin('Share', { share: () => Promise.resolve({ activityType: '' }) }),
    SplashScreen: plugin('SplashScreen', { hide: () => Promise.resolve() }),
  };
  const win = {
    localStorage: untouchable,
    Capacitor: { isNativePlatform: () => true, getPlatform: () => platform, Plugins },
  };
  return { win, calls, listeners };
}

const named = (calls: readonly Call[], name: string): Call[] => calls.filter((c) => c.name === name);

describe('the platform seam picks the platform (M2-2)', () => {
  it('a plain window is the web: the worker on, storage through localStorage', async () => {
    const storage = memoryStorage();
    const p = detectPlatform({ localStorage: storage });
    assert.equal(p.kind, 'web');
    assert.equal(p.offlineWorker, true);
    assert.equal(await p.save(KEY, '{"a":1}'), true);
    assert.equal(storage.map.get(KEY), '{"a":1}');
    assert.equal(await p.load(KEY), '{"a":1}');
    assert.equal(await p.load('nothing-here'), null);
  });

  it('a window whose storage is refused still answers: not kept, nothing loaded (D49)', async () => {
    const refusing = {
      get localStorage(): never {
        throw new Error('SecurityError');
      },
    };
    const p = detectPlatform(refusing);
    assert.equal(p.kind, 'web');
    assert.equal(await p.save(KEY, 'x'), false);
    assert.equal(await p.load(KEY), null);
  });

  it('a window with a claude host is claude.ai: the worker off, the file through downloads', async () => {
    const asked: string[] = [];
    const saved: { filename: string; data: unknown }[] = [];
    const storage = memoryStorage();
    const win = {
      localStorage: storage,
      claude: {
        use: (name: string) => {
          asked.push(name);
          return Promise.resolve(name === 'downloads' ? { save: (f: { filename: string; data: unknown }) => Promise.resolve(void saved.push(f)) } : null);
        },
      },
    };
    const p = detectPlatform(win);
    assert.equal(p.kind, 'claude');
    assert.equal(p.offlineWorker, false);
    assert.equal(await p.offerFile('progress.json', '{"v":1}'), 'offered');
    assert.deepEqual(asked, ['downloads']);
    assert.equal(saved.length, 1);
    assert.equal(saved[0]?.filename, 'progress.json');
    assert.equal(await (saved[0]?.data as Blob).text(), '{"v":1}');
    assert.equal(await p.save(KEY, 'kept'), true);
    assert.equal(storage.map.get(KEY), 'kept');
  });

  it('claude.ai without downloads, or with a failing host, fails without throwing', async () => {
    const none = detectPlatform({ claude: { use: () => Promise.resolve(null) } });
    assert.equal(await none.offerFile('a.json', '{}'), 'failed');
    const broken = detectPlatform({ claude: { use: () => Promise.reject(new Error('no')) } });
    assert.equal(await broken.offerFile('a.json', '{}'), 'failed');
  });

  it('the claude.ai host comes before Capacitor', () => {
    const { win } = nativeWindow('android');
    assert.equal(detectPlatform({ ...win, claude: { use: () => Promise.resolve(null) } }).kind, 'claude');
  });

  it('a Capacitor native Android window is android: the worker off, save through Preferences.set', async () => {
    const { win, calls } = nativeWindow('android');
    const p = detectPlatform(win);
    assert.equal(p.kind, 'android');
    assert.equal(p.offlineWorker, false);
    assert.equal(await p.save(KEY, '{"v":1}'), true);
    assert.deepEqual(named(calls, 'Preferences.set').map((c) => c.args), [[{ key: KEY, value: '{"v":1}' }]]);
    assert.equal(await p.load(KEY), '{"v":1}');
    assert.deepEqual(named(calls, 'Preferences.get').map((c) => c.args), [[{ key: KEY }]]);
  });

  it('a Capacitor native iOS window is ios, with the worker off', () => {
    const p = detectPlatform(nativeWindow('ios').win);
    assert.equal(p.kind, 'ios');
    assert.equal(p.offlineWorker, false);
  });

  it('Capacitor that is not native is the web', () => {
    const p = detectPlatform({ localStorage: memoryStorage(), Capacitor: { isNativePlatform: () => false, getPlatform: () => 'web' } });
    assert.equal(p.kind, 'web');
  });
});

describe('native storage never throws (D49, D252)', () => {
  it('save resolves false when Preferences.set throws', async () => {
    const thrown = nativeWindow('android', { Preferences: { set: () => { throw new Error('disk full'); } } });
    assert.equal(await detectPlatform(thrown.win).save(KEY, 'x'), false);
    const rejected = nativeWindow('android', { Preferences: { set: () => Promise.reject(new Error('disk full')) } });
    assert.equal(await detectPlatform(rejected.win).save(KEY, 'x'), false);
  });

  it('load resolves null when Preferences.get rejects', async () => {
    const { win } = nativeWindow('ios', { Preferences: { get: () => Promise.reject(new Error('gone')) } });
    assert.equal(await detectPlatform(win).load(KEY), null);
  });

  it('a missing plugin is "not kept", not an exception', async () => {
    const win = { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {} } };
    const p = detectPlatform(win);
    assert.equal(await p.save(KEY, 'x'), false);
    assert.equal(await p.load(KEY), null);
    assert.equal(await p.offerFile('a.json', '{}'), 'failed');
    p.onBack(() => true);
    p.onResume(() => undefined);
    p.leave();
    p.ready();
  });
});

describe('the native file goes through the cache and the share sheet (spike Q4, Q10)', () => {
  it('writes to Directory.Cache as text, then shares that uri', async () => {
    const { win, calls } = nativeWindow('android');
    const result = await detectPlatform(win).offerFile('neurolocalize-progress-2026-12-03.json', '{"v":1}');
    assert.equal(result, 'offered');
    assert.deepEqual(named(calls, 'Filesystem.writeFile').map((c) => c.args), [
      [{ path: 'neurolocalize-progress-2026-12-03.json', data: '{"v":1}', directory: 'CACHE', encoding: 'utf8' }],
    ]);
    const share = named(calls, 'Share.share');
    assert.equal(share.length, 1);
    assert.deepEqual((share[0]?.args[0] as { files: string[] }).files, [
      'file:///data/user/0/app/cache/neurolocalize-progress-2026-12-03.json',
    ]);
  });

  it('a cancelled share sheet resolves "cancelled"', async () => {
    // The rejection the spike recorded on Android (Q10); the iOS plugin source rejects with the same words.
    const { win } = nativeWindow('android', { Share: { share: () => Promise.reject(new Error('Share canceled')) } });
    assert.equal(await detectPlatform(win).offerFile('a.json', '{}'), 'cancelled');
  });

  it('any other share failure resolves "failed"', async () => {
    const { win } = nativeWindow('ios', { Share: { share: () => Promise.reject(new Error('Error sharing item')) } });
    assert.equal(await detectPlatform(win).offerFile('a.json', '{}'), 'failed');
  });

  it('a failed write resolves "failed" and opens no share sheet', async () => {
    const { win, calls } = nativeWindow('android', { Filesystem: { writeFile: () => Promise.reject(new Error('no space')) } });
    assert.equal(await detectPlatform(win).offerFile('a.json', '{}'), 'failed');
    assert.equal(named(calls, 'Share.share').length, 0);
  });
});

describe('Back, resume, leave and the splash (M2-2; wired by M2-3, M3-6, M3-7)', () => {
  it('onBack listens for backButton on Android, and leaves the app when nothing handled it', () => {
    const { win, calls, listeners } = nativeWindow('android');
    const p = detectPlatform(win);
    const answers = [true, false];
    let asked = 0;
    p.onBack(() => {
      asked += 1;
      return answers.shift() ?? false;
    });
    assert.deepEqual(named(calls, 'App.addListener').map((c) => c.args[0]), ['backButton']);
    listeners.get('backButton')?.({ canGoBack: false });
    assert.equal(named(calls, 'App.minimizeApp').length, 0, 'handled: the app stays');
    listeners.get('backButton')?.({ canGoBack: false });
    assert.equal(named(calls, 'App.minimizeApp').length, 1, 'not handled: the app leaves');
    assert.equal(asked, 2);
  });

  it('onBack is a no-op on iOS and on the web', () => {
    const { win, calls } = nativeWindow('ios');
    detectPlatform(win).onBack(() => true);
    assert.equal(named(calls, 'App.addListener').length, 0);
    detectPlatform({ localStorage: memoryStorage() }).onBack(() => true);
  });

  it('leave minimizes on Android only', () => {
    const android = nativeWindow('android');
    detectPlatform(android.win).leave();
    assert.equal(named(android.calls, 'App.minimizeApp').length, 1);
    const ios = nativeWindow('ios');
    detectPlatform(ios.win).leave();
    assert.equal(named(ios.calls, 'App.minimizeApp').length, 0);
  });

  it('onResume listens for resume on native', () => {
    const { win, calls, listeners } = nativeWindow('ios');
    let resumed = 0;
    detectPlatform(win).onResume(() => (resumed += 1));
    assert.deepEqual(named(calls, 'App.addListener').map((c) => c.args[0]), ['resume']);
    listeners.get('resume')?.();
    assert.equal(resumed, 1);
  });

  it('ready hides the native splash, and a failing hide does not throw', async () => {
    const { win, calls } = nativeWindow('android');
    detectPlatform(win).ready();
    assert.equal(named(calls, 'SplashScreen.hide').length, 1);
    const failing = nativeWindow('ios', { SplashScreen: { hide: () => Promise.reject(new Error('no splash')) } });
    detectPlatform(failing.win).ready();
    await new Promise((r) => setTimeout(r, 0));
  });
});

describe('progress is kept through the platform (D49, D252)', () => {
  const fake = (stored: string | null, kept: boolean): Platform & { saved: [string, string][] } => {
    const saved: [string, string][] = [];
    return {
      kind: 'web',
      offlineWorker: true,
      saved,
      load: (key) => Promise.resolve(key === KEY ? stored : null),
      save: (key, text) => Promise.resolve(void saved.push([key, text])).then(() => kept),
      offerFile: () => Promise.resolve('offered'),
      onBack: () => undefined,
      onResume: () => undefined,
      leave: () => undefined,
      ready: () => undefined,
    };
  };

  it('loads what was saved under the same key', async () => {
    const p = record(emptyProgress(), ['dorsal_column'], true, 1_000, 7);
    const platform = fake(JSON.stringify(p), true);
    assert.deepEqual(await loadProgress(platform), p);
    assert.equal(await saveProgress(platform, p), true);
    assert.deepEqual(platform.saved, [[KEY, JSON.stringify(p)]]);
  });

  it('nothing stored, or text it did not write, is an empty schedule', async () => {
    assert.deepEqual(await loadProgress(fake(null, true)), emptyProgress());
    assert.deepEqual(await loadProgress(fake('not json', true)), emptyProgress());
  });

  it('a save nothing kept says so', async () => {
    assert.equal(await saveProgress(fake(null, false), emptyProgress()), false);
  });
});

describe('the offline worker is the standalone web build only (D50, D253, spike Q3)', () => {
  const realNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const realWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  afterEach(() => {
    if (realNavigator) Object.defineProperty(globalThis, 'navigator', realNavigator);
    if (realWindow) Object.defineProperty(globalThis, 'window', realWindow);
    else delete (globalThis as { window?: unknown }).window;
  });

  function fakeBrowser(): string[] {
    const registered: string[] = [];
    const serviceWorker = {
      controller: null,
      addEventListener: () => undefined,
      register: (url: string) => {
        registered.push(url);
        return Promise.resolve({});
      },
    };
    Object.defineProperty(globalThis, 'navigator', { value: { serviceWorker }, configurable: true });
    Object.defineProperty(globalThis, 'window', { value: { isSecureContext: true }, configurable: true });
    return registered;
  }

  it('registers sw.js on the web', () => {
    const registered = fakeBrowser();
    registerOffline(detectPlatform({ localStorage: memoryStorage() }), () => undefined);
    assert.deepEqual(registered, ['sw.js']);
  });

  it('registers nothing on Android, iOS or claude.ai, though the WebView would allow it', () => {
    const registered = fakeBrowser();
    registerOffline(detectPlatform(nativeWindow('android').win), () => undefined);
    registerOffline(detectPlatform(nativeWindow('ios').win), () => undefined);
    registerOffline(detectPlatform({ claude: { use: () => Promise.resolve(null) } }), () => undefined);
    assert.deepEqual(registered, []);
  });
});

describe('only the seam sees the native layer (M2-2, scripts/check-boundaries.ts)', () => {
  const FIXTURES = resolve(import.meta.dirname, 'fixtures', 'boundaries');
  const rules = (dir: string): string[] => checkBoundaries(join(FIXTURES, dir)).map((v) => `${v.rule} ${v.file}`);

  it('Capacitor named in platform.ts, or in prose elsewhere, is allowed', () => {
    assert.deepEqual(rules('clean'), []);
  });

  it('window.Capacitor outside platform.ts is flagged, as an identifier and by its quoted name', () => {
    const found = checkBoundaries(join(FIXTURES, 'capacitor-outside')).filter((v) => v.rule === 'capacitor-seam');
    assert.ok(found.every((v) => v.file === 'src/render/main.ts'));
    // Line 2 names it twice, as a type's key and as the property read; line 3 by its quoted key.
    assert.deepEqual(
      found.map((v) => /line (\d+)/.exec(v.detail)?.[1]),
      ['2', '2', '3'],
    );
  });

  it('an import of @capacitor/core in src/ is flagged, even in platform.ts', () => {
    assert.ok(rules('capacitor-import').includes('no-capacitor-import src/render/platform.ts'));
  });

  it('this repository passes', () => {
    assert.deepEqual(checkBoundaries(resolve(import.meta.dirname, '..')), []);
  });
});
