# CoFilm

A static, browser-only OneDrive movie library. GitHub Pages serves native JavaScript modules and CSS; no framework, install step, server, or bundler is required.

## Structure
- `app.js`: browser UI, OneDrive access, cached metadata and playback orchestration.
- `lib/catalog.mjs`: shared filename parsing, stable library keys, title matching and cache rules.
- `lib/sync.mjs`: watch state shared between devices (merge rules, saving) and the film list for the ratings job.
- `theme.js` / `style.css`: automatic theme, common geometry and refractive glass.
- `scripts/ratings.mjs`: IMDb (via Cinemeta), Rotten Tomatoes critics and Douban lookups, run by GitHub Actions.
- `vendor/movi-player/`: self-hosted backup of the pinned player (`element.js` embeds its WASM; `SOURCE.json` records the SHA-256).
- `scripts/vendor-movi.mjs`: refreshes that copy. Upgrade with `node scripts/vendor-movi.mjs <version>`, then set `MOVI_VERSION` in `app.js` to match; `npm run check` fails if the two or the checksum disagree.
- `scripts/ratings-store.mjs`: rating file rules: fail-closed reading, merging, and when a film is due again.

The multi-megabyte Movi player is downloaded only after PLAY/RESUME, not during ordinary browsing. It loads from jsDelivr, pinned to one exact version; if the CDN fails or does not answer within 12 seconds, the byte-identical copy in `vendor/movi-player/<version>/` (served by this site, ~3.6 MB gzipped) is used instead. Cached titles appear before OneDrive revalidation; fresh metadata is not fetched or processed twice.

## Using the site
- **Movies page**: every film on a helix, newest first; filter by genre, decade, country, 4K only or Unwatched to get a grid. The choice lasts for this visit.
- **Detail page**: besides "More like this", rows for the same director and for shared leading cast, taken from this library only.
- **Watched**: a film counts as watched after half a minute of its last 8%, or with the check button on its page. Watched films leave Continue watching; the x on a card removes one by hand and keeps its place.
- **Other devices**: resume points, subtitle offsets, watched marks and match fixes follow the Microsoft account.
- **Fix match**: on a film's page, paste the right IMDb link.
- **Subtitles**: a subtitle file needs the video's file name, or the same full title and year.
- **Versions**: several files of one film share a page; choose one there. The best picture is the default.
- **Install as an app**: iPhone/iPad Safari, Share > Add to Home Screen. Android Chrome, menu > Install app. It opens full screen with the cat icon. The service worker caches nothing, so every release arrives immediately.
- **Player keys**: Space pause/play, F fullscreen, M mute, Up/Down volume, Left/Right skip 10 seconds, Z/X subtitles 0.5 s earlier/later (with Shift 0.1 s; also the −/+ buttons at the top, remembered per file). Cmd/Ctrl/Alt combinations are left to the browser.

## Check changes
Use Node.js 22+ and run `npm run check`. There are no npm dependencies to install. This checks syntax, local HTML assets and the automated tests. The same checks run on pushes and pull requests.

## Ratings job
`.github/workflows/ratings.yml` asks GitHub Actions to run `scripts/ratings.mjs` every 20 minutes (GitHub delays or skips many scheduled runs). It lists the OneDrive Films folder itself, identifies new uploads, and writes `ratings.json` to CoFilm's app folder; no computer or open page is involved. New films are looked up at the next run, recent films daily, older films weekly. Force a full refresh with Actions > Update ratings > Run workflow.

- **Access**: a Microsoft refresh token with the same two permissions as the site, stored encrypted (AES-256-GCM) in `job/token.enc.json`. The key exists only as the repository secret `COFILM_JOB_KEY`. Microsoft replaces the token as it is used; the job commits the new one weekly.
- **Revoke**: delete the secret, and remove CoFilm at https://account.live.com/consent/Manage.
- **Public logs**: the job prints counts only, never titles or IDs.
- **Erotic genre**: force films in or out by IMDb ID in the `overrides` lists of `ratings.json`.

## Privacy and access
CoFilm signs in with a personal Microsoft account using authorization code with PKCE and delegated Graph access. It reads that account's own root Films folder and can write only to its own app folder (OneDrive > Apps). No anonymous link or client secret is needed. This public Pages shell cannot access any files unless Microsoft authorizes the signed-in account. Tokens and the file index stay in the browser tab's session storage; download URLs are requested when playing and not saved there. Watch state is kept on the device and in the app folder; the optional TMDB key and player preferences stay on the device.

## Deliberately unchanged
Playback range caching, resume positions, sidecar and embedded MP4 (mov_text) subtitle loading, movie-grid columns, cast paging and poster-arrow click isolation are not rewritten by this maintenance pass. Further module extraction should be incremental, not a framework migration.
