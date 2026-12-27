# SkyViewer

Browser-based Skyrim SE `.hkx` / SexLab animation viewer. It reads the game's Data folder directly (BSAs + loose files) and needs no install.

## Run
Double-click `start.bat`. It opens http://localhost:8790/ and starts `server.ps1`.
The Data path and port are in `config.json` (made from `config.example.json` on first start). The first launch builds `user/esm_index.json` from the plugins, which takes about a minute. Rebuild it from Settings after you change your mod list.

## Controls
- Camera: WASD to move, Q/E for down/up, Shift to go faster, RMB to look, MMB to pan, the wheel to dolly, Alt+LMB to orbit. F focuses the actors.
- Tools (1-5): Select (gizmo: T move, R rotate, Y scale), Pose (click a bone to rotate it), Drag (IK; Ctrl drags fingers and toes, Shift discards the pose on release), Pin, Push.
- Double-click the floor to move the stage there. P takes a screenshot. Space plays or pauses.
- Scenes: save and load them from 🏛 Scene > Saved scenes (stored as `user/scene_*.json`).
- Looks: save an actor's appearance (body, sliders, race, skin, outfit, add-ons, overlays) and apply it to any actor from 👤 Actors > Looks (stored as `user/look_*.json`).
- Resume: the whole session auto-saves to `user/autosave.json` and is restored at start. Delete that file to start fresh.
- Tab hides all panels. Drag a panel edge to resize it. Right-click a section header to hide it; ⚙ Settings > Interface brings sections back and sets UI size and accent colour.

- Touch: drag to orbit, two fingers to pan and pinch, tap to select, double-tap to focus. On a phone the panels open as sheets.

## Animation packs (📦 Packs tab)
Install a pack from a download link or a file (zip, 7z, rar), remove it again, or load a list of packs and pick from it. A pack is any archive with a `meshes`, `textures` or `SLAnims` folder; it goes to `packs/<name>/` and the game folder is never changed. Links to Google Drive, Dropbox and GitHub files work directly; sites that need a login need the file downloaded first.
A list is a JSON file at any link: `[{ "name": "My pack", "url": "https://…/pack.zip", "info": "optional text" }]`.

## Android app
`android/` holds a small Java shell around the same `web/` files. `Store.java` answers the same addresses as `server.ps1`, from files built into the APK and from installed packs.
1. Start `server.ps1 -Port 8791 -Export <SkyViewer>\tools\android-assets`, open the viewer on that port and run `(await import('/js/exporter.js')).run(console.log)` in the browser console. It exports people, races, clothes, creatures, furniture, the game's animations and the rooms in `ROOMS`.
2. Run `android/pack-assets.ps1`. It shrinks the export into `core.7z`, which goes into the APK and is unpacked on first start, and optional packs (Armor, Clothes, Creatures, Rooms, Animations) that you open in the app's Packs tab.
3. Run `android/build.ps1`. It needs a JDK, the Android SDK (platform and build-tools 34) and the commons-compress, xz, junrar and slf4j-api jars in `tools/`.
Phones without desktop texture formats decode them in software (`web/js/dds.js`). RAR5 archives are not supported in the app.

## Races
👥 Actors: pick a race (Nord … Orc use the head race morphs; Khajiit/Argonian swap head, hands, tail, beast skeleton and skin textures). Male Argonians use the Brutish Argonian Male head and horns by default (🦎 toggle). ⚙ Settings > New actors sets the default sex (Auto follows the animation; ♂ makes every human role male), default race per sex and the Brutish default. Races are in `web/js/races.js`.

## Animations
Tracks are matched to bones by the bone names stored in the .hkx, so animations made on bigger skeletons (156/242-bone XPMSE builds) play correctly. Files without names borrow the name order from `user/refnames.json` (same track count). Scenes whose files are not installed are hidden (count in ⚙ > Data). ⚙ > Animation check scans every scene and lists problems.

## Bodies, sliders and addons (👕 Wardrobe tab)
- **Body type (BodySlide sets):** pick any BodySlide slider set (CBBE, 3BA, UNP/BHUNP, SAM, HIMBO, HoT, TNG and so on). The set's source mesh loads with all of its sliders, no BodySlide build needed. The sliders appear under Actors > Body shape. You can apply BodySlide presets and save the result as the default body for new male or female actors.
- **Mod folders:** `config.json` > `modPaths` lists folders that are read in addition to Data. It is set to the Vortex staging folder, so mods that are disabled or that lose a file conflict (for example HIMBO next to HoT) can still be used. Add an MO2 `mods` folder or an unpacked mod folder the same way. Each subfolder counts as one mod.
- **Addons:** TNG, SOS, HoT Vagina and HIMBO 3BA vagina (one click loads the matching body, the piece and its fit slider), BodyMann, Babo/BakaFactory ABC creature bodies, MNC creature parts and game-ready bodies from mods. The catalog is in `web/js/addons.js` (regex, slot, sex, creature).
- **Skin overlays:** RaceMenu overlay textures (pubes, body hair, blush, tattoos), drawn on top of the body and following its sliders.
- **LE / SE / AE:** reads 32-bit (LE) and 64-bit (SE/AE) Havok packfiles, NIFs from both LE (NiTriShape) and SE (BSTriShape), and BSA v104 and v105. AE Creation Club BSAs are indexed like any other BSA. Havok tagfile/XML `.hkx` files are not supported; convert those with an HKX converter.

## Where to modify
| What | File |
|---|---|
| Physics bones/rules, stiffness, damping, collisions | `web/js/physics.js` (`PHYS`, `PHYS_EXCLUDE`, `PHYS_GLOBAL`) |
| Camera speed/sensitivity | `web/js/camera.js` (`CAM`) |
| Default body/head/hair meshes, collider list, skin brightness | `web/js/actor.js` (`HUMAN`, `HUMAN_COLL`, `SKIN`) |
| Races (parts, textures, tints) | `web/js/races.js` |
| Expression presets, stage timers, creature mapping | `web/js/sexlab.js` (`EXPRESSIONS`, `TIMERS`, `resolveCreature`) |
| Environments (any interior cell by EditorID) | `web/js/scene.js` (`ENVS`) |
| Creature meshes, folders and scale | `web/js/creatures.js` |
| Alpha-cutout texture names | `web/js/nif.js` (`CUTOUT`) |
| Animation sources (FNIS lists, SLAL json, vanilla) | `web/js/sexlab.js` (`scanAnimations`) |
| UI panels | `web/js/ui.js` |

Parsers: `hkx.js` (Havok packfile + spline anims), `vfs.js` (BSA v104/105), `nif.js`, `dds.js`, `tri.js` (RaceMenu/expression morphs), `esm.js` (cells, lights, anim objects).
