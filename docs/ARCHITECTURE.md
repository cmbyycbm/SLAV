# Architecture

| Folder | Role | Depends on |
| --- | --- | --- |
| `src/formats` | File readers and writers. No DOM, no three.js. | nothing |
| `src/core` | Virtual Data folder, storage, settings, undo, plugins, browser/Android differences (`platform.ts`) | formats |
| `src/library` | Animation library, search, bodies and sliders, repositories, content policy | core, formats |
| `src/anim` | Clips and the non-destructive edit layer | formats |
| `src/actors`, `src/physics`, `src/scene` | Skinned actors, soft body, rendering | the above |
| `src/app.ts` | State and frame loop. The only thing the UI talks to. | all |
| `src/ui` | Plain DOM panels | app |

Things to know before changing code:

- Skeletons live in `view.world` (Skyrim units, Z-up). Skinned meshes sit in `view.skins` with an identity matrix, because the soft-body shader works in world space.
- Everything undoable is plain JSON (`ActorState`, `AnimEdit`, `EnvState`). Change it, then call `history.commit()`.
- Frames are drawn only while something moves. Call `view.touch()` after a visual change.
- The demo pack is written as real files and loaded like a mod, so it exercises the whole path in `npm test` and `npm run e2e`.

## Known limits

- Animation compression: spline and interleaved HKX (what Skyrim uses). XML HKX must be converted first. Exported HKX files are uncompressed.
- AnimObjects are listed but not shown, because their meshes are defined in ESP files. Add them by hand as props or meshes.
- HDT-SMP and CBPC configuration files are not read; soft areas use the rules in `src/physics`.
- Sounds, facial expressions and SexLab P+ `.slr` registries are not supported.
- Zipped BSA files over 600 MB must be imported unzipped.
