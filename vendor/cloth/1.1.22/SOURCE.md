# Cloth simulation

From https://github.com/GiuseppeScottoLavina/html-in-canvas-polyfill, `plugins/cloth` of version 1.1.22 (commit 93c345c), MIT License, Copyright (c) 2026 Giuseppe Scotto Lavina (see `LICENSE`).

`sim.js` (the cloth), `surface.js` (the smooth sheet over it), `cloth.wgsl` (light, shadow, weave) and `index.js` (the plugin) are the author's.

Changes made for CoFilm, marked `CoFilm` in the code:
- import paths; the shader text is fetched (`wgsl.js`).
- From light cloth to canvas: more, smaller cells (`CELLS`), much stiffer on the slant (`SHEAR`), a stronger hand (`GRAB_MAX_G`).
- New options: `gather` (the hand closes on the cloth, so folds run out from it), `rope` (how far the sides may come in), `room` (share of soft light: more makes gentler shadows), `hover` and `poke` (how much a passing or pressing mouse pushes the cloth).
- The page decides which mouse events belong to the cloth (`context.owns`); only the part on screen is painted (`frame.scissor`).
- Less work in a light wind: the wind is worked out every fourth step, and the cloth is not tested against itself while it hangs nearly flat.
