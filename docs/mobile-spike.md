# M2-1 spike: Capacitor 8 with no bundler

Run 2026-12-02. A throwaway Capacitor app was built around a copy of `dist/`, with one test page.
It lived in the session scratchpad and was never in this repository. Every answer below rests on
the log excerpt or screenshot quoted with it. Nothing here comes from documentation alone.

## Set-up

| Thing | Value | How it was read |
|---|---|---|
| Capacitor | `core`, `cli`, `android`, `ios` 8.6.3; `app` 8.1.2, `preferences` 8.0.1, `filesystem` 8.1.5, `share` 8.0.3, `splash-screen` 8.0.2 (the 4.5 pins) | `npm ls --depth=0` |
| Generated Android project | minSdk 24, compileSdk 36, targetSdk 36, AGP 8.13.0, Gradle 8.14.3 | `variables.gradle`, `build.gradle`, the wrapper |
| JDK used to build | Temurin 21.0.13.1+2, at `D:\Android\jdk-21` | `java -version` |
| Emulator | API 36 `google_apis` x86_64, Pixel 7 profile, 1080 × 2400 at 420 dpi, WHPX acceleration | `adb shell getprop`, `wm size`, `wm density` |
| Android on the emulator | 16 (SDK 36) | `getprop ro.build.version.release` / `.sdk` |
| System WebView on the emulator | 133.0.6943.137 | `dumpsys package com.google.android.webview` |
| Capacitor config | `{ "appId": "io.github.ravithejanaini.nlspike", "appName": "NL Spike", "webDir": "www" }`, with no `bundledWebRuntime` and no `server` block | the file |
| Web folder | `node scripts/build.ts --out spike/www`, with `index.html` renamed `app.html` and the test page as `index.html` | build output: 77 files, 1801.1 KiB |

The test page logged one line per finding, each starting `SPIKE Qn`.

### Toolchain finding: Android Studio's own JDK is too new

Section 4.5 assumes Android Studio bundles JDK 21. **Android Studio 2026.2.2 bundles JDK 25**
(`openjdk 25.0.4.1`), and Gradle 8.14.3 cannot run on it. The first `assembleDebug` failed:

```
* What went wrong:
BUG! exception in phase 'semantic analysis' in source unit '_BuildScript_' Unsupported class file major version 69
```

Class version 69 is Java 25. With `JAVA_HOME` set to Temurin 21, the same project built:
`BUILD SUCCESSFUL`, a debug APK of 5,127,083 bytes. **Every Android build, locally and on CI, sets
`JAVA_HOME` to a JDK 21.** Android Studio's own JDK must not be used (D260).

## The console tag (verified)

The page's console reaches logcat under the tag **`Capacitor/Console`**, at level `I`.
`BridgeWebChromeClient.onConsoleMessage` uses `Logger.tags("Console")`, and `Logger.LOG_TAG_CORE`
is `"Capacitor"`. Observed:

```
I/Capacitor/Console: File: https://localhost/ - Line 19 - Msg: SPIKE Q1 classic-head typeof=object native=true platform=android
```

Plugin calls themselves log at `V/Capacitor`, for example
`V/Capacitor: callback: 128000087, pluginId: Preferences, methodName: set, …`.
Filter with `adb logcat -s Capacitor/Console` for the page, or add `Capacitor` for the bridge.

## Answers

### Q1. Is `window.Capacitor` there before module scripts run? — **Yes**

Command: install, `adb logcat -c`, `adb shell am start -W -n io.github.ravithejanaini.nlspike/.MainActivity`,
then `adb logcat -d -v tag`.

```
I/Capacitor/Console: File: https://localhost/ - Line 19 - Msg: SPIKE Q1 classic-head typeof=object native=true platform=android
I/Capacitor/Console: File: https://localhost/ - Line 38 - Msg: SPIKE Q1 module typeof=object native=true platform=android origin=https://localhost
```

Capacitor injects `window.Capacitor` before even a classic script in `<head>` runs, so it is
there for every module. `isNativePlatform()` returns `true` and `getPlatform()` returns
`'android'`. The origin is `https://localhost`.

### Q2. Do the plugins work through `Capacitor.Plugins` with no import? — **Yes**

The page has no `@capacitor/*` import, and the config has no `bundledWebRuntime`.

```
SPIKE Q2 App typeof=object registered=true
SPIKE Q2 Preferences typeof=object registered=true
SPIKE Q2 Filesystem typeof=object registered=true
SPIKE Q2 Share typeof=object registered=true
SPIKE Q2 SplashScreen typeof=object registered=true
SPIKE Q2 App.getInfo {"name":"NL Spike","id":"io.github.ravithejanaini.nlspike","build":"1","version":"1.0"}
SPIKE Q2 Preferences.get {"value":"1796230993246"}
SPIKE Q2 Filesystem.writeFile {"uri":"file:///data/user/0/io.github.ravithejanaini.nlspike/cache/spike.json"}
SPIKE Q2 Share.canShare {"value":true}
SPIKE Q2 SplashScreen.hide resolved
SPIKE Q2 App.addListener ok
```

Each `Capacitor.Plugins.X` exists, `Capacitor.isPluginAvailable('X')` is `true`, and every call
resolved. `Directory.Cache` is passed as the string `'CACHE'`, since the enum belongs to the npm
package. `App.addListener('appStateChange', …)` delivered events (see Q5). **The fallback of
vendored `dist/esm` and import-map entries is not needed.**

### Q3. Does `navigator.serviceWorker.register('sw.js')` succeed at `https://localhost`? — **Yes**

```
SPIKE Q3 register resolved scope=https://localhost/
SPIKE Q3 unregistered again
```

The WebView registers a worker at the app's origin without complaint. Nothing stops the native app
from caching a stale copy of its own files, so the "no offline worker in the native app" rule
(correction 5, D253) has to be enforced by the seam. M2-2's `Platform` must keep `sw.js`
unregistered on `ios` and `android`.

### Q4. Does a blob link with `download` save anything? — **No, silently**

Tap "Q4 blob download", then search for the file:

```
SPIKE Q4 clicked blob link
$ adb shell ls -l /sdcard/Download/
-rw-rw---- 1 u0_a204 media_rw 30 2026-12-02 22:26 q6-progress.json      (the file pushed for Q6; nothing new)
$ adb shell "find /sdcard -name 'spike-q4*'"                           (no output)
$ adb shell run-as io.github.ravithejanaini.nlspike find . -name '*q4*'  (no output)
```

No file was saved, no prompt appeared, and the page received no error. Capacitor's Android
source has no `DownloadListener` (`grep -rn DownloadListener` over `@capacitor/android` finds
none), so the WebView drops the download. **The progress export must go through
`Filesystem.writeFile` to `CACHE` plus `Share.share` on native (Q10). The blob link stays web-only.**

### Q5. Does a `target="_blank"` https link open the system browser, and does the app keep its state? — **Yes, and yes**

Tap "Q5 open example.com", then check the top activity, press Back, and check again:

```
topResumedActivity=… com.android.chrome/org.chromium.chrome.browser.firstrun.FirstRunActivity t9
SPIKE Q5 appStateChange {"isActive":false} counter=1
SPIKE Q5 visibility=hidden counter=1
topResumedActivity=… io.github.ravithejanaini.nlspike/.MainActivity t8
SPIKE Q5 appStateChange {"isActive":true} counter=1
SPIKE Q5 visibility=visible counter=1
```

Chrome opened in its own task (t9; the app is t8). On return, the same page resumed with no
reload: the counter, set once per page load, is still 1. On this fresh emulator Chrome showed its
first-run screen, which was left alone. A real phone goes straight to the page.

### Q6. Does `<input type=file accept="application/json,.json">` open a picker and return the text? — **Yes**

`q6-progress.json` was pushed to `/sdcard/Download/`. Tap "Q6 pick JSON", then in the picker open
the menu, choose Downloads and tap the file:

```
topResumedActivity=… com.google.android.documentsui/com.android.documentsui.picker.PickActivity t8
SPIKE Q6 picked name=q6-progress.json type=application/json size=30 text={"q6":"picked from Downloads"}
```

The system document picker opens (Recent first, with Downloads one tap away) and the file's full
text reaches the page. D49's "load progress from a file" works unchanged.

### Q7. Does the app run fully with `INTERNET` removed? — **Yes**

The `<uses-permission android:name="android.permission.INTERNET" />` line was deleted from the
app manifest, then the app rebuilt and reinstalled clean.

```
$ grep uses-permission …/merged_manifest/debug/processDebugMainManifest/AndroidManifest.xml
<uses-permission android:name="io.github.ravithejanaini.nlspike.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION" />
$ adb shell dumpsys package io.github.ravithejanaini.nlspike | grep -ic android.permission.INTERNET
0
SPIKE Q1 module typeof=object native=true platform=android origin=https://localhost
SPIKE Q2 Preferences.get {"value":"1796231167732"}
SPIKE Q3 register resolved scope=https://localhost/
SPIKE Q7 page ran to the end
```

No plugin brings `INTERNET` back through manifest merging. Opening `app.html`, the real build,
showed the full app: header, mode switch, the 3D cord with its labels, the lesion sheet, and the
Archivo, Source Serif 4 and IBM Plex Mono faces. `Capacitor/Console` and `chromium` logged nothing.
Capacitor serves `https://localhost` from the APK's assets, so no network is involved.
**The release manifest can drop `INTERNET`.** Source and GitHub links still open, because they hand
off to the browser by intent (Q5).

### Q8. Are the `--safe-area-inset-*` variables set by SystemBars? — **Yes, but which path depends on the WebView version**

Each value was logged on load, and again after switching to 3-button navigation with
`adb shell cmd overlay enable com.android.internal.systemui.navbar.threebutton`
(`settings get secure navigation_mode`: `2` = gesture, `0` = 3-button):

```
gesture  : SPIKE Q8 vars top="0px" right="0px" bottom="0px" left="0px" env-probe=0px vw=581x1183 dpr=2.625
3-button : SPIKE Q8 vars top="0px" right="0px" bottom="0px" left="0px" env-probe=0px vw=581x1149 dpr=2.625
3-button navigation bar: InsetsSource type=navigationBars frame=[0,2274][1080,2400]  (126 px)
```

The screenshots show the page starting below the 136 px status-bar and cutout area and ending
above the navigation bar, in both modes. The page's viewport meta has `viewport-fit=cover`.

`SystemBars.java` in 8.6.3 explains why. With `insetsHandling` left at its default, `"css"`, it
chooses one of two paths:

- **System WebView below 140** (this emulator has 133): it pads the WebView natively by the bars'
  insets, then injects `--safe-area-inset-*` as `0px`. The page is never under a bar.
- **System WebView 140 or later, with `viewport-fit=cover`**: it passes the insets through, so the
  page draws under the bars, and injects the real insets, in CSS px, as `--safe-area-inset-*`.

So the variables are always set. They read zero only because the native padding already did the
work. Real phones update the System WebView through the Play Store, so most will take the second
path. This emulator image has no Play Store and stays on 133, which means **the second path was
not observed here**. It is read from the source, and it must be seen on a real phone at M2-2's
manual gate (open: A7).

**Consequence for M2-2.** Write insets as
`var(--safe-area-inset-top, env(safe-area-inset-top, 0px))`, and the same for each side. That is
correct on both Android paths and on iOS, which sets `env()`. Never assume either path. No
`@capacitor/status-bar` is needed.

### Q9. Does `npx cap add ios` work on Windows? — **Yes, it generates; it cannot build**

```
$ npx cap add ios
√ Adding native Xcode project in ios in 87.58ms
[info] All Capacitor plugins have a Package.swift file and will be included in Package.swift
[info] Writing Package.swift
[success] ios platform added!
```

It writes `ios/App/App.xcodeproj`, `ios/App/CapApp-SPM/Package.swift`, with Swift Package Manager
and no CocoaPods, and copies the web folder. The generated `Package.swift` uses forward-slash
relative paths (`path: "../../../node_modules/@capacitor/app"`) and pins
`capacitor-swift-pm` `exact: "8.6.3"`, so it is portable to the macOS runner. M3-1 can therefore
generate and commit `ios/` from Windows. Building, signing and simulator runs stay on the CI
runner (A6).

### Q10. Does `Share.share({ files: [uri] })` open the share sheet for a file in `Directory.Cache`? — **Yes. Cancelling rejects.**

Tap "Q10 share cached file":

```
SPIKE Q10 uri=file:///data/user/0/io.github.ravithejanaini.nlspike/cache/spike.json
V/Capacitor: callback: 20481464, pluginId: Share, methodName: share, methodData: {"title":"spike","files":["file:\/\/\/data\/user\/0\/io.github.ravithejanaini.nlspike\/cache\/spike.json"]}
topResumedActivity=… com.android.intentresolver/.ChooserActivityLauncher t8
```

The system share sheet opened with "Sharing 1 file · spike.json", offering Quick Share, Drive and
Gmail. Pressing Back to dismiss it:

```
SPIKE Q10 share threw Error: Share canceled
```

**Cancelling rejects the promise** with message `Share canceled` and no `code`. M2-2 must treat
that as an ordinary outcome, showing no error to the user.

## What this changes downstream

1. The seam reads `window.Capacitor` and `window.Capacitor.Plugins` directly. No vendored
   `@capacitor/core`, no import-map entries (Q1, Q2).
2. On `ios` and `android` the seam never registers `sw.js`. Nothing in the WebView prevents it,
   so the rule depends on the seam alone (Q3).
3. The native progress export is `Filesystem.writeFile` to `CACHE` followed by `Share.share`, and a
   rejected share with `Share canceled` is not an error (Q4, Q10). The import is the unchanged
   file input (Q6).
4. Links to sources open the system browser through `target="_blank"`, and the app keeps its
   state (Q5).
5. The Android release manifest may drop `INTERNET` (Q7). M3-3 decides it.
6. Safe areas use the `var(--safe-area-inset-*, env(safe-area-inset-*, 0px))` form. The WebView ≥ 140
   path is still to be seen on a real phone (Q8, A7).
7. `ios/` can be generated on Windows (Q9).
8. Every Android build uses a JDK 21, not Android Studio's bundled JDK 25 (D260).
