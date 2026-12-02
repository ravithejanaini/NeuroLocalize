# Boundary fixtures (M2-2)

Each folder is a miniature repository root for `checkBoundaries(root)` in
`scripts/check-boundaries.ts`. `test/platform.test.ts` runs the check on each one.

| Folder | Holds | The check must report |
|---|---|---|
| `clean/` | `window.Capacitor` in `src/render/platform.ts`; the word in a comment and a string elsewhere | nothing |
| `capacitor-outside/` | `Capacitor` named, as an identifier and as `['Capacitor']`, in `src/render/main.ts` | `capacitor-seam`, twice |
| `capacitor-import/` | an import of `@capacitor/core` in `src/render/platform.ts` | `no-capacitor-import` |

The files are typechecked with the rest of `test/`, so they are written to compile.
