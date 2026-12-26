# Pack repositories

The app can download packs from any address that serves an `index.json`. The usual use is your own PC feeding your phone over Wi-Fi.

```sh
npm run repo -- build "D:/MO2/mods" slav-repo --name "My packs"
npm run repo -- serve slav-repo
```

`build` turns every archive and sub-folder into one pack, keeping only files the viewer reads. `serve` prints the addresses to enter in the app under Mods → Repositories. Both devices must be on the same network, and the PC's firewall must allow the port (8787).

Animation packs and bodies belong to their authors, and most do not allow re-uploading. Keep a repository of other people's work private to your own devices, or ask the authors first.

## Format

```json
{
  "format": "slav-repo", "version": 1, "name": "My packs",
  "packs": [{ "id": "my-pack", "name": "My pack", "url": "my-pack.zip", "version": "1.2", "author": "Me", "description": "…", "tags": ["dance"], "size": 123456, "sha256": "…", "homepage": "https://…" }]
}
```

`id`, `name` and `url` are required; `url` may be relative. A changed `version` shows an Update button. `sha256` is checked after download when the page runs on HTTPS, localhost or in the app. Hosting elsewhere needs CORS (`Access-Control-Allow-Origin`) for the browser version. A sub-folder may contain `slav-pack.json` with `name`, `version`, `author`, `description`, `tags` or `homepage` to override the generated values.
