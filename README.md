# The Cheetah & The Peach

A short story game that runs in the browser. You start in a snowed-in cabin and walk back through the places where two people met: a park at golden hour, a road in a storm, a pond at 4 a.m., a memory that is breaking up into static, and the parking lot where it all began.

![Title screen: a log cabin in falling snow with string lights](docs/title.jpg)

| | |
|---|---|
| ![Alder Park at golden hour](docs/town.jpg) | ![Storm Road at night](docs/stormRoad.jpg) |
| ![The Quiet Hours, by the pond](docs/afterRain.jpg) | ![Signal Decay](docs/signalDecay.jpg) |

## About this edition

This is the public edition. The names, places and story text are fictional, and the pictures are placeholder illustrations (sources in `art/`). The engine, the levels, the shaders and the sound code are the same as in the full game.

## What is in it

- Eleven playable chapters, with saves, a journal, a compass and an ending.
- Weather, foliage, water and lighting written as custom shaders on three.js. Grass and leaves part around the player, and storm gusts move through them.
- Music and ambience generated in code with the Web Audio API. Each chapter has its own motif. The cabin and snow cues are rendered to WAV files by `scripts/build-hollow-assets.mjs`.
- A physics sandbox chapter (Signal Decay) with boxes you can push, spawn and float.
- Reduced motion support, keyboard and pointer controls, and quality settings that adapt to the machine.
- A native macOS wrapper (`native-electron/`) that ships the same web build.

## Run it

Needs Node.js 22 or later and a browser with WebGL 2.

```bash
npm ci
npm run dev
```

Set `VITE_ENABLE_DEBUG_TOOLS=true` when starting the dev server to get a bar that jumps between chapters.

## Checks

```bash
npm run typecheck
npm test
npm run build
```

There are also Playwright browser tests in `tests/e2e` (`npm run test:e2e`). A few of them are out of date with the current menu and debug panel and fail.

## Built with

React 19, TypeScript, three.js, react-three-fiber, GSAP, Zustand, Vite, Vitest and Playwright.

## Credits

- Tree models by [Quaternius](https://quaternius.com) (CC0). License text in `public/models/trees/quaternius/`.
- Bark, ground, snow, rock, stump and fern scans from [Poly Haven](https://polyhaven.com/license) (CC0). The full list is in `Hollow-source/README.md`.
- three.js is MIT licensed. See `Hollow-source/THREE-LICENSE.txt`.

Made by sarin.
