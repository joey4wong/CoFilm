# CoFilm

A static, browser-only OneDrive movie library. GitHub Pages serves native JavaScript modules and CSS; no framework, install step, server, or bundler is required.

## Structure
- `app.js`: browser UI, OneDrive access, cached metadata and playback orchestration.
- `lib/catalog.mjs`: shared filename parsing, stable library keys, title matching and cache rules.
- `theme.js` / `style.css`: automatic theme, common geometry and refractive glass.
- `scripts/ratings.mjs`: scheduled IMDb (via Cinemeta), Rotten Tomatoes critics and Douban lookups.
- `vendor/movi-player/`: self-hosted backup of the pinned player (`element.js` embeds its WASM; `SOURCE.json` records the SHA-256).
- `scripts/vendor-movi.mjs`: refreshes that copy. Upgrade with `node scripts/vendor-movi.mjs <version>`, then set `MOVI_VERSION` in `app.js` to match; `npm run check` fails if the two or the checksum disagree.
- `scripts/ratings-store.mjs`: encrypted storage, atomic writes and fail-closed recovery.

The multi-megabyte Movi player is downloaded only after PLAY/RESUME, not during ordinary browsing. It loads from jsDelivr, pinned to one exact version; if the CDN fails or does not answer within 12 seconds, the byte-identical copy in `vendor/movi-player/<version>/` (served by this site, ~3.6 MB gzipped) is used instead. Cached titles appear before OneDrive revalidation; fresh metadata is not fetched or processed twice.

## Using the site
- **Movies page**: a shuffled poster ring; filter by genre, decade, country or 4K only (Genres is a filter here, not a separate page) to get a grid, newest first. The choice lasts for this visit.
- **Detail page**: besides "More like this", rows for the same director and for shared leading cast, taken from this library only.
- **Install as an app**: iPhone/iPad Safari, Share > Add to Home Screen. Android Chrome, menu > Install app. It opens full screen with the cat icon. The service worker caches nothing, so every release arrives immediately.
- **Player keys**: Space pause/play, F fullscreen, M mute, Up/Down volume, Left/Right skip 10 seconds, Z/X subtitles 0.5 s earlier/later (with Shift 0.1 s; also the −/+ buttons at the top, remembered per file). Cmd/Ctrl/Alt combinations are left to the browser.

## Check changes
Use Node.js 22+ and run `npm run check`. There are no npm dependencies to install. This checks syntax, local HTML assets and the automated tests. The same checks run on pushes and pull requests.

The legacy ratings workflow is paused because it consumed an anonymous OneDrive link. The existing encrypted ratings snapshot is retained. A browser that previously unlocked CoFilm can derive and keep the archive key locally; new browsers can still use the live metadata sources.

## Privacy and access
CoFilm signs in with a personal Microsoft account using authorization code with PKCE and delegated read-only Graph access. It reads that account's own root Films folder. No anonymous link or client secret is needed. This public Pages shell cannot access any files unless Microsoft authorizes the signed-in account. Tokens and the file index stay in the browser tab's session storage; download URLs are requested when playing and not saved there. Optional TMDB settings and local playback preferences remain on the device.

## Deliberately unchanged
Playback range caching, resume positions, sidecar and embedded MP4 (mov_text) subtitle loading, movie-grid columns, cast paging and poster-arrow click isolation are not rewritten by this maintenance pass. Further module extraction should be incremental, not a framework migration.
