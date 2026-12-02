// The platform seam (M2-2): the one file in src/ that may name the native layer
// (scripts/check-boundaries.ts enforces it). The same page runs on the plain web, inside
// claude.ai, and in the iOS and Android apps (D250). On a device Capacitor puts
// `window.Capacitor` on the page before any script runs, with its plugins on
// `window.Capacitor.Plugins`, so nothing here imports a package (docs/mobile-spike.md, Q1, Q2;
// D260). Every call is guarded: a failure answers "not kept" or 'failed', never an exception
// (D49).

export type PlatformKind = 'web' | 'claude' | 'ios' | 'android';

export interface Platform {
  readonly kind: PlatformKind;
  /** Only the standalone web build may register sw.js (D50, D253). */
  readonly offlineWorker: boolean;
  load(key: string): Promise<string | null>;
  /** False when nothing kept it (D49: the page still works and says so). */
  save(key: string, text: string): Promise<boolean>;
  offerFile(name: string, text: string): Promise<'offered' | 'cancelled' | 'failed'>;
  /** The handler returns true when it handled Back. Android only; a no-op elsewhere. */
  onBack(handler: () => boolean): void;
  onResume(handler: () => void): void;
  /** Android: leave the app without killing it. Elsewhere: a no-op. */
  leave(): void;
  /** Hide the native splash after the first frame is drawn. */
  ready(): void;
}

// The shapes the seam relies on, as the 8.x plugin definitions give them. Every member is
// optional, because a fake, an older shell or a missing plugin must not throw.
type Listener = (...args: never[]) => void;
type Plugins = {
  readonly App?: {
    addListener?(event: string, fn: Listener): unknown;
    minimizeApp?(): Promise<void>;
  };
  readonly Preferences?: {
    get?(o: { key: string }): Promise<{ value: string | null }>;
    set?(o: { key: string; value: string }): Promise<void>;
  };
  readonly Filesystem?: {
    writeFile?(o: { path: string; data: string; directory: string; encoding: string }): Promise<{ uri: string }>;
  };
  readonly Share?: { share?(o: { title?: string; files: string[] }): Promise<unknown> };
  readonly SplashScreen?: { hide?(): Promise<void> };
};
type Native = {
  isNativePlatform?(): boolean;
  getPlatform?(): string;
  readonly Plugins?: Plugins;
};
type KeyValueStore = { getItem(key: string): string | null; setItem(key: string, value: string): void };
type Downloads = { save(file: { filename: string; data: string | Blob }): Promise<unknown> };
type Host = { use(name: string): Promise<unknown> };
type Win = {
  readonly claude?: Host;
  readonly Capacitor?: Native;
  readonly localStorage?: KeyValueStore;
  readonly document?: Document;
};

/** Directory.Cache and Encoding.UTF8, as strings: the enums belong to the npm packages (spike Q2). */
const CACHE = 'CACHE';
const UTF8 = 'utf8';
/** How the share plugin rejects when the sheet is dismissed (spike Q10; the iOS source says the same). */
const SHARE_CANCELLED = 'Share canceled';

/** A promise that settles, whatever the call did: it never rejects and never throws. */
function settle<T>(call: () => Promise<T> | undefined, fallback: T): Promise<T> {
  try {
    const p = call();
    return p === undefined ? Promise.resolve(fallback) : Promise.resolve(p).catch(() => fallback);
  } catch {
    return Promise.resolve(fallback);
  }
}

/** Runs a call for its effect only; whatever it throws or rejects with is dropped. */
function fire(call: () => unknown): void {
  try {
    const out = call();
    if (out instanceof Promise) out.catch(() => undefined);
  } catch {
    // Nothing to report: the page works without it.
  }
}

function browserStorage(win: Win): Pick<Platform, 'load' | 'save'> {
  return {
    load: (key) => settle(() => Promise.resolve(win.localStorage?.getItem(key) ?? null), null),
    save: (key, text) =>
      settle(() => {
        const storage = win.localStorage;
        if (!storage) return Promise.resolve(false);
        storage.setItem(key, text);
        return Promise.resolve(true);
      }, false),
  };
}

/** The standalone web build: a plain link to a blob, as before. */
function offerByLink(win: Win, name: string, text: string): Promise<'offered' | 'failed'> {
  return settle(() => {
    const doc = win.document;
    if (!doc) return Promise.resolve('failed' as const);
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = doc.createElement('a');
    a.href = url;
    a.download = name;
    doc.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return Promise.resolve('offered' as const);
  }, 'failed');
}

/** Inside claude.ai the host saves the file. */
function offerByHost(host: Host, name: string, text: string): Promise<'offered' | 'failed'> {
  return settle(async () => {
    const downloads = (await host.use('downloads')) as Downloads | null;
    if (!downloads) return 'failed' as const;
    await downloads.save({ filename: name, data: new Blob([text], { type: 'application/json' }) });
    return 'offered' as const;
  }, 'failed');
}

/** On a device a blob link saves nothing (spike Q4): write to the cache, then open the share sheet. */
async function offerByShare(plugins: Plugins, name: string, text: string): Promise<'offered' | 'cancelled' | 'failed'> {
  const written = await settle(
    () => plugins.Filesystem?.writeFile?.({ path: name, data: text, directory: CACHE, encoding: UTF8 }),
    null,
  );
  if (!written || typeof written.uri !== 'string') return 'failed';
  try {
    const share = plugins.Share?.share;
    if (!share) return 'failed';
    await share.call(plugins.Share, { title: name, files: [written.uri] });
    return 'offered';
  } catch (e) {
    return e instanceof Error && e.message === SHARE_CANCELLED ? 'cancelled' : 'failed';
  }
}

function webPlatform(win: Win): Platform {
  return {
    kind: 'web',
    offlineWorker: true,
    ...browserStorage(win),
    offerFile: (name, text) => offerByLink(win, name, text),
    onBack: () => undefined,
    onResume: (handler) =>
      fire(() =>
        win.document?.addEventListener('visibilitychange', () => {
          if (win.document?.visibilityState === 'visible') handler();
        }),
      ),
    leave: () => undefined,
    ready: () => undefined,
  };
}

function claudePlatform(win: Win, host: Host): Platform {
  return { ...webPlatform(win), kind: 'claude', offlineWorker: false, offerFile: (name, text) => offerByHost(host, name, text) };
}

function nativePlatform(kind: 'ios' | 'android', plugins: Plugins): Platform {
  const listen = (event: string, fn: Listener): void => fire(() => plugins.App?.addListener?.(event, fn));
  const leave = (): void => {
    if (kind === 'android') fire(() => plugins.App?.minimizeApp?.());
  };
  return {
    kind,
    // D253: the files are already in the app; a worker at https://localhost would keep the old build.
    offlineWorker: false,
    // D252: Preferences survives the operating system clearing the WebView's storage.
    load: (key) => settle(async () => (await plugins.Preferences?.get?.({ key }))?.value ?? null, null),
    save: (key, text) =>
      settle(async () => {
        const set = plugins.Preferences?.set;
        if (!set) return false;
        await set.call(plugins.Preferences, { key, value: text });
        return true;
      }, false),
    offerFile: (name, text) => offerByShare(plugins, name, text),
    // Listening for backButton turns off Android's own Back, so what the handler leaves, the app does.
    onBack: (handler) => {
      if (kind === 'android') listen('backButton', () => {
        if (!handler()) leave();
      });
    },
    onResume: (handler) => listen('resume', handler),
    leave,
    ready: () => fire(() => plugins.SplashScreen?.hide?.()),
  };
}

/** Order: the claude.ai host, then Capacitor native, then the plain web. */
export function detectPlatform(win: object): Platform {
  const w = win as Win;
  try {
    if (w.claude) return claudePlatform(w, w.claude);
    const native = w.Capacitor;
    if (native?.isNativePlatform?.() === true) {
      const name = native.getPlatform?.();
      if (name === 'ios' || name === 'android') return nativePlatform(name, native.Plugins ?? {});
    }
  } catch {
    // A host that throws while being asked what it is gets the plain web.
  }
  return webPlatform(w);
}
