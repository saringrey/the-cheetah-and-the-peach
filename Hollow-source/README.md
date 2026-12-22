# Hollow

In the first snowfall of winter, a robin alights on a little girl’s mitten, then flies ahead into the mist. Follow the lanterns from just behind her shoulder or see the woods through her eyes. The playable area is 92 × 92 metres. A winding trail crosses the hills, with four lamps marking the northern route.

## Play

Open Hollow.html in a browser with WebGL 2 and hardware acceleration. The textures, meshes, sound and runtime are included in that file. No server or network connection is required by the scene.

- The opening plays for 13.6 seconds, then the camera settles behind the girl. Snow keeps falling as you explore. Reload the page to replay the opening.
- Sound starts muted. Use the speaker button or M for the music box, robin calls and wind.
- Tap **Skip intro** or press Space or Escape to begin playing immediately. The game skips the opening automatically when your device requests reduced motion.
- Third person is the default. Press V or tap the top-left view button to switch to first person and back.
- Walk with WASD. Hold Shift to run.
- Drag or use the arrow keys to look around. In third person you can orbit the girl while she stands still. She turns in the direction you walk.
- H toggles the interface.
- On touchscreens, drag on the left to walk and on the right to look.

## Models

`Girl.glb` contains the 1.19 m tall protagonist facing negative Z. Her black hair falls just past her shoulders, and the fur-trimmed hood of her black coat rests on her back. The model includes an articulated hierarchy and three looping clips. Idle, Walk and Run animate in place. For the game’s stride, move the root at 1.42 m/s when walking or 3.45 m/s when running. This portable version uses vertex colors. The game adds custom fabric and hair shading, ground adaptation and camera controls.

`First-snow.glb` contains both the girl and the robin. Play the **First snow** clip once for the full greeting. The forest, camera moves, snowfall and sound are part of the game.

The five forest GLBs contain 20 individually selectable objects. All dimensions use metres and Y is up. The grouped files arrange the objects in a row for inspection. To place a single object, select its named node and reset its translation. The spruce and fern materials use alpha cutouts and need double-sided rendering. For the lantern, position a warm point light at (0, 1.7, 0) relative to its origin. The lantern has an emissive glass material. Scene fog and terrain are implemented in the game code.

## Source

With Node.js 22 or later, run `npm ci`, then `npm run build` for the self-contained HTML or `npm run models` for the GLB collection. Run `npm test` to check camera framing, mode switching, movement, obstacle handling, the cinematic handoff and audio levels.

- main.js handles input, adaptive rendering and sound.
- intro.js controls the three camera shots, the greeting and the flight path. robin.js builds and poses the bird.
- score.js synthesizes the music and sound effects when the game is built.
- snow.js draws drifting flakes against the scene depth buffer. light.js shades the snow on the ground, rocks and foliage.
- player.js handles movement, collisions and both camera modes. The camera retracts near obstructions. In very tight spaces the character is temporarily hidden to keep the view clear.
- girl.js builds the model and computes the gait, terrain adjustments and secondary motion. export-girl.mjs saves the model and animation clips.
- forest.js generates the ground, arranges plants and props, and culls instances.
- light.js contains the material and atmospheric shaders. The horizon constant controls radial visibility in metres. Fog thickens in moving pockets, and both scenery and light halos disappear by 29 metres. The camera far plane extends to 38 metres.
- trees.js and lamps.js generate the trees, grass and lantern geometry.
- scans.js reads the indexed geometry used by the scene. The source glTF files in assets use WebP texture references for the custom loader. Use the exported GLBs for interchange.

## Asset credits

The following photogrammetry and texture assets from [Poly Haven](https://polyhaven.com/license) are available under CC0. The game uses re-encoded textures and simplified levels of detail.

- [Pine Bark](https://polyhaven.com/a/pine_bark) and [Fir Tree 01](https://polyhaven.com/a/fir_tree_01) twig and opacity textures
- [Mud Forest](https://polyhaven.com/a/mud_forest), [Forest Ground 04](https://polyhaven.com/a/forest_ground_04) and [Snow 02](https://polyhaven.com/a/snow_02)
- [Rock Moss Set 01](https://polyhaven.com/a/rock_moss_set_01), [Tree Stump 01](https://polyhaven.com/a/tree_stump_01) and [Fern 02](https://polyhaven.com/a/fern_02)

The runtime uses Three.js under the MIT license. See THREE-LICENSE.txt in the source archive.
