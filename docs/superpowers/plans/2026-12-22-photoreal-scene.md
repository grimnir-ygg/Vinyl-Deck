# Photoreal Scene Overhaul Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the three Vinyl Deck turntables look photorealistic through high-resolution procedural PBR textures, beveled detailed geometry, a studio environment/lighting setup, and crisp labels/post-processing.

**Architecture:** A deterministic Node script generates tileable PBR maps (albedo/normal/roughness) into `src/assets/textures`; a texture library preloads them and builds `MaterialSet`; new geometry/parts helpers and rewritten tonearm, vinyl and player modules assemble detailed devices using the existing control constants and hit zones; custom PMREM studio environments, 2K shadows and tuned ACES/bloom/MSAA finish the image.

**Tech Stack:** Three.js r187 (`RoundedBoxGeometry`, `mergeGeometries`, PMREM), `postprocessing` 6.39, GSAP, Vite 5, TypeScript strict, Vitest, Node `zlib` PNG encoder.

**Spec:** `docs/superpowers/specs/2026-12-22-photoreal-scene-design.md`

## Global Constraints

- No CDN or runtime external requests; all assets are generated in-repo, no copyrighted models/textures/fonts/logos.
- No Rust/Tauri code changes; no new runtime dependencies; generator uses built-in Node modules only.
- Keep interfaces and constants: `VinylScene`, `PlayerBuild`, `PlayerRefs`, `TonearmRig`, `TonearmAnimator`, `ControlsCallbacks`, `ControlId`, `SceneView`, `PLINTH_*`, `KEY_ROW_*`, `RPM_*`, `KNOB_POS`, `PROGRESS_*`, `DISPLAY_*`, `TONEARM_*`; control hit zones and positions stay unchanged.
- Keep FPS cap 30/60/120, reduced-motion, hover highlight, press animations, knob rotation sign, progress fill scaling, DJ strobe synchronization.
- Assets ≤ ~25 MB; active player target ≤ 180 draw calls and ≤ 400k triangles.
- Strict TS (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`); ESLint/Prettier clean; `npx prettier --write <files>` instead of `npm run format` (blocked).

## Review Focus

- Texture manifest mismatch (missing/renamed PNG) must fail in tests and in the app with `stage-error`, not a black scene.
- Controls and hit zones must still respond after geometry changes (hover, click, drag tonearm, wheel knob, progress seek).
- Textures must not stretch on box sides or look blurry at DPR 2 (world-scaled box UVs, max anisotropy).
- Screenshots must remain deterministic and wait for texture + scene readiness; no console errors.
- Tonearm stylus tip must remain at `(TONEARM_LENGTH, -TONEARM_HEIGHT_ABOVE_RECORD, 0)` in `pitchGroup` so groove tracking stays aligned.

---

### Task 1: Procedural PBR texture pipeline

**Files:**
- Create: `scripts/generate-textures.mjs`
- Create: `src/scene/textureAssets.test.ts`
- Create: `src/assets/textures/*.png` (12 ids × 3 maps)
- Modify: `package.json` (scripts `textures:generate`, `textures:check`)
- Modify: `.github/workflows/release.yml` (step `Textures check` before `Unit tests`)

**Interfaces:**
- Consumes: nothing.
- Produces: files named `<id>_albedo.png`, `<id>_normal.png`, `<id>_roughness.png` for ids `walnut` (2048×1024), `oak` (2048×1024), `table` (2048×2048), `aluminum` (1024×1024), `anodized-dark` (1024×1024), `anodized-black` (1024×1024), `hammertone` (1024×1024), `plastic` (1024×1024), `rubber` (512×512), `felt` (512×512), `vinyl` (2048×2048), `paper` (512×512). Normal maps 1024² for non-vinyl, roughness 1024² for non-vinyl, both 2048² for vinyl. CLI `node scripts/generate-textures.mjs [--out <dir>] [--check]`.

- [ ] **Step 1: Write `src/scene/textureAssets.test.ts`** reading PNG IHDR headers and pixels (`node:fs`, `node:zlib`): for each id/map assert existence, dimensions, color type 2 or 0; normal maps have stddev > 2 and blue mean > red/green; roughness stddev > 1; albedo has pixel range > 8; total bytes ≤ 26 MB. Run `npx vitest run src/scene/textureAssets.test.ts` and confirm failure (files missing).
- [ ] **Step 2: Implement `scripts/generate-textures.mjs`**: PNG RGB/gray encoder with CRC32 + `deflateSync`; seeded PRNG, value noise/fbm/domain warp; generators for wood (walnut/oak/table planks), brushed/anodized/hammertone metals, plastic, rubber, felt, vinyl grooves, paper; Sobel normal map (OpenGL) and roughness derivation; `--out`, `--check`; print total size.
- [ ] **Step 3: Generate assets** with `node scripts/generate-textures.mjs`; visually spot-check a couple of PNGs and confirm `--check` passes and total ≤ 25 MB.
- [ ] **Step 4: Run Vitest** for the new test and existing suite; fix until PASS.
- [ ] **Step 5: Wire scripts + CI** (`"textures:generate": "node scripts/generate-textures.mjs"`, `"textures:check": "node scripts/generate-textures.mjs --check"`, CI step `Textures check` after `Format check`).
- [ ] **Step 6: Commit** `feat: generate procedural pbr texture library`.

### Task 2: Texture library, materials, geometry utilities, app preload

**Files:**
- Create: `src/scene/textureLib.ts`, `src/scene/geometry.ts`, `src/scene/geometry.test.ts`
- Rewrite: `src/scene/materials.ts`
- Modify: `src/scene/renderer.ts` (accept textures, call `createMaterials(anisotropy, textures)`), `src/app.ts` (preload, loading indicator, error text), `src/styles/panels.css` (`.stage-loading`)
- Later tasks may add fields to `MaterialSet`; keep existing field names and `lightWood` as alias.

**Interfaces:**
- `textureLib.ts`: `type TextureId = 'walnut' | 'oak' | ... | 'paper'`; `interface MaterialMaps { albedo: Texture; normal: Texture; roughness: Texture }`; `type TextureSet = Record<TextureId, MaterialMaps>`; `preloadSceneTextures(): Promise<void>`; `getTextureSet(anisotropy: number): TextureSet`; `resetSceneTexturesForTests(): void`.
- `geometry.ts`: `applyBoxUVs(geometry: BufferGeometry, tile: number): BufferGeometry`; `planarRadialUVs(geometry: BufferGeometry, radius: number, center?: [number, number]): BufferGeometry`; `createRoundedBox(width, height, depth, radius, segments?): BufferGeometry` (calls `applyBoxUVs` is caller's job); `latheProfile(points: Array<[number, number]>, segments?: number): LatheGeometry`; `mergeStatic(root: Object3D, options?: { keep?: (mesh: Mesh) => boolean }): void`.
- `materials.ts`: `createMaterials(anisotropy: number, textures: TextureSet): MaterialSet`; new fields `oak`, `brushedAluminum`, `darkAluminum`, `blackMetal`, `charcoalMetal`, `hammertone`, `chrome`, `copper`, `brass`, `rubber`, `greyPlastic`, `ivoryPlastic`, `blackPlastic`, `felt`, `glass`, `vinyl`, `table`, `walnut`, `lightWood`, `shared`, `dispose`.
- `renderer.ts`: `SceneOptions.textures: TextureSet`.

- [ ] **Step 1: Write failing tests** in `src/scene/geometry.test.ts`: box UVs stay within `[0, size/tile]` and change when tile changes; radial UVs centered at 0.5 with radius 0.5; `mergeStatic` reduces two meshes sharing material into one and keeps shadow flags. Run and see fail.
- [ ] **Step 2: Implement `textureLib.ts` and `geometry.ts`**; run tests until PASS.
- [ ] **Step 3: Rewrite `materials.ts`** using map sets (wood colored; metals/plastics neutral albedo tinted by `color`; vinyl physical with clearcoat/anisotropy; glass smoked acrylic physical; `lightWood` = oak material).
- [ ] **Step 4: Integrate preload** in `app.ts`/`renderer.ts`: loading placeholder in `TEMPLATE` (`#stage-loading`, class `stage-loading`, text «Загрузка сцены…»), `createController` awaits `preloadSceneTextures()` (catching failure), constructor passes textures to `createScene` or shows `stage-error` with texture-specific text; remove loader once scene attempted. Add `.stage-loading` CSS matching stage-error style.
- [ ] **Step 5: Verify** `npm run typecheck`, `npm run test`, `npm run format:check`, quick dev-server load with no console errors.
- [ ] **Step 6: Commit** `feat: add pbr texture library and material set`.

### Task 3: Shared parts, vinyl, tonearm

**Files:**
- Create: `src/scene/parts.ts`
- Modify: `src/scene/vinyl.ts`, `src/scene/tonearm.ts`, `src/players/base.ts` (sharp label textures, widget delegation where needed)
- Test: `src/scene/tonearm.test.ts` (extend with stylus-tip local position guard), existing tests.

**Interfaces:**
- `parts.ts` exports: `createFoot(options)`, `createBeveledKey(options)` returning `{ group, hit }`, `createLedge`, `createScrew`, `createLedBezel`, `createKnobAssembly(options)` returning `{ group, hit, indicatorMaterial }` (replaces `createKnob` visually, same signature shape as `KnobHandle`), `createContactShadow(width, depth, opacity)`, `createDisplayBezel(width, height, depth, material)`.
- `vinyl.ts`: `createVinyl(options)` same `VinylOptions` plus optional `strobe?: boolean`; `VinylRecord` unchanged fields; `platterMaterial` used on lathe platter; `labelTexture.anisotropy` set by caller via `texture.anisotropy`? Keep default 16.
- `tonearm.ts`: same exports and options; internal meshes rebuilt; stylus tip local X = `TONEARM_LENGTH`, bottom of stylus at `-TONEARM_HEIGHT_ABOVE_RECORD`.
- `base.ts`: `createTextTexture` and `createCanvasPanel` use higher resolution/`maxAnisotropy` parameter (default 16) and `LinearMipmapLinearFilter`.

- [ ] **Step 1: Add tonearm test** asserting exported `stylusTipLocalPosition()` equals `(TONEARM_LENGTH, -TONEARM_HEIGHT_ABOVE_RECORD, 0)` (implement helper in tonearm.ts) and existing angle tests still pass; run to see new test fail.
- [ ] **Step 2: Implement `parts.ts` + HUD/material updates in `base.ts`**; keep hit volumes invisible.
- [ ] **Step 3: Rebuild `vinyl.ts`** (lathe platter with bevels, mat, disc with chamfer, paper-grain 1024 label, spindle cap, optional strobe ring/dots) preserving API.
- [ ] **Step 4: Rebuild `tonearm.ts`** visual rig (flange/screws, gimbal, scaled counterweight, high-segment tube, headshell, cartridge with screws, finger lift, stylus) keeping animator and coordinates.
- [ ] **Step 5: Run tests/typecheck**; fix until PASS; commit `feat: rebuild tonearm, vinyl and shared hardware parts`.

### Task 4: Three redesigned players

**Files:**
- Rewrite: `src/players/hi-fi.ts`, `src/players/dj.ts`, `src/players/soviet.ts` (using `parts.ts`, new materials, `mergeStatic` for static groups, enhanced label textures, contact shadows, updated rest posts)
- Modify: `src/players/base.ts` (only if shared helpers need signatures changed)

**Interfaces:**
- Consumes Tasks 2–3 helpers and `MaterialSet`.
- Produces: same `PlayerBuild` fields, cameras `camera`, `refs` registrations, control IDs and positions unchanged.

- [ ] **Step 1: Hi-Fi** rebuild: rounded walnut case + inset brushed deck + chrome trim + detailed feet; S-arm with copper accent, rest/cradle; 1024×256 amber LCD under glass with bezel screws; beveled keys in frames; knurled knob + scale ring; 33/45 in chrome rings; LED bezels; smoked lid with hinges/frame; badge plate; contact shadow. Register all existing hit volumes unchanged; merge static decorations.
- [ ] **Step 2: DJ** rebuild: black rounded plinth + charcoal deck + corner screws + side vents + platter recess; straight black arm, red accent, rests; lever in metal gate; cool LCD; LED bezels; strobe dots physical; badge; contact shadow; merge static.
- [ ] **Step 3: «Верста»** rebuild: rounded oak case + hammertone deck + alu trim + embossed badge; VU 1024×512 under glass with bezel; Cyrillic keys; faceted knob in ring with scale; straight arm; lamp bezel; feet; contact shadow; merge static.
- [ ] **Step 4: Verify** typecheck/lint/tests/build; start dev server, capture screenshots, confirm all controls still work via temp smoke script; commit `feat: rebuild three players with photoreal hardware`.

### Task 5: Studio environment, lighting, post-processing

**Files:**
- Rewrite: `src/scene/environment.ts` (studio env palettes + PMREM target per style + sharper table)
- Modify: `src/scene/lighting.ts` (2048 shadows, tighter camera, tuned palettes), `src/scene/renderer.ts` (environment switching, bloom/ACES/vignette/MSAA, exposure), possibly `src/scene/materials.ts` intensities.

**Interfaces:**
- `createEnvironment(renderer): SceneEnvironment & { setStyle(style: LightingStyle): void }` with `texture` getter or `getTexture(style)`; renderer calls `environment.setStyle(id)` in `setPlayer` and initial.
- Post chain: RenderPass → bloom (`luminanceThreshold` ~0.85, intensity ~0.45–0.55, radius ~0.35, levels 5–6) + ACES Filmic + Vignette; `EffectComposer(renderer, { frameBufferType: HalfFloatType, multisampling: 4 })`; SMAA fallback only if multisampling unsupported/throws.

- [ ] **Step 1: Implement studio env** (gradient dome + emissive softbox planes + lamp sphere/ring, three palettes) baked with `PMREMGenerator.fromScene(..., 0.03)`, dispose properly.
- [ ] **Step 2: Lighting** update palettes/intensities, shadow map 2048, tighter shadow camera, radius 3, bias/normalBias; optional RectAreaLight top softbox if stable.
- [ ] **Step 3: Renderer/post** update composer options, bloom, exposure, vignette, environment switching in `setPlayer`; table material scale/repeat polish.
- [ ] **Step 4: Verify** typecheck/tests/build + screenshots; tune until no washout and crisp reflections; commit `feat: studio lighting, environment and post-processing`.

### Task 6: Screenshots, visual polish, regression, docs, release

**Files:**
- Modify: `scripts/screenshots.mjs` (detail close-ups `details-hi-fi.png`, `details-dj.png`, `details-soviet.png`; wait for texture/scene readiness), `README.md` (texture pipeline, updated screenshots, status), `docs/screenshots/*.png`.

- [ ] **Step 1: Update screenshot script** to wait for loader removal + scene frames and capture detail views (e.g., via temporary player switch + camera? Use existing UI keys/DOM or simply capture full frame + zoomed crop via `Page.captureScreenshot` clip around tonearm/knob; simplest: clip rectangles at 1440×900: right-center tonearm / bottom controls).
- [ ] **Step 2: Visual iteration** — start `npm run dev`, run `npm run screenshots`, inspect all images; fix blur, aliasing, highlights, geometry glitches, text legibility; repeat until good.
- [ ] **Step 3: Regression** — run temp smoke script (`C:\Users\AppData\Local\Temp\vd-smoke-app.mjs`) against dev server, typecheck, lint, format:check, tests, build, `npm run textures:check`; ensure no console errors.
- [ ] **Step 4: Update README** (texture generator scripts, fresh screenshots, metrics/status), run prettier, commit `feat: polished photoreal screenshots and docs`.
- [ ] **Step 5: Push to `origin main`**, watch GitHub Actions run, confirm artifact `vinyl-deck-windows`; fix CI issues if any.
