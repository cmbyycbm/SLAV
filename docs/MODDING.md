# Modding SLAV

A SLAV mod is an archive like any other, with a `slav/` folder. `examples/plugin` is a complete one: zip its contents and import it.

| Path | Purpose |
| --- | --- |
| `slav/plugins/*.js` | ES modules that run in the app. Off until the user turns them on. |
| `slav/physics/*.json` | Soft-body rules, checked before the built-in `src/physics/rules.json`. |
| `slav/environments/*.json` | Named looks for the Scene tab. Fields: `EnvState` in `src/scene/environment.ts`. |
| `slav/scenes/*.json` | Animation lists in SLAL's JSON format. |

## Plugins

```js
export default { id: 'me.thing', name: 'Thing', setup(slav) { /* … */ } };
```

`slav` has `addPanel({ id, icon, title, order, render(host, app) })`, `addCommand({ id, title, key, run(app) })`, `onPose(dt => …)` (after posing, before physics), `three()` and `app`. Reusing an existing `id` replaces the built-in panel or command. `app.bus` emits `scene`, `stage`, `actors`, `select`, `play`, `edit`, `library` and `ui`; emit `ui` to redraw panels. Call `app.history.commit()` after an undoable change.

## Physics rules

```json
[{ "families": "^canine$",
   "softness": [{ "match": "head|foot", "value": 0 }, { "match": ".", "value": 0.7 }],
   "bones": [{ "id": "Tail", "match": "Tail[2-9]", "stiffness": 200, "damping": 8, "gravity": 0.3, "max": 4 }],
   "regions": [{ "id": "Belly", "bone": "Canine_Spine2", "offset": [0, 0, -10], "radius": 14, "stiffness": 300, "damping": 11, "gravity": 0.1, "max": 2, "unless": "Belly" }] }]
```

`families` matches the folder under `meshes/actors`. `bones` turns skeleton bones into springs. `regions` are soft volumes for meshes without such bones; `offset` is in game units (right, forward, up) from the bone in the rest pose. `softness` (0–1) sets how far skin yields to contact. Patterns are case-insensitive regular expressions, and the first match wins.
