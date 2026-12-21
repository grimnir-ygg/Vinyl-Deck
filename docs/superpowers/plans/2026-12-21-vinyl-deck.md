# Vinyl Deck Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Собрать Windows-приложение Vinyl Deck (Tauri 2) с тремя 3D-проигрывателями, прямым управлением железом, Web Audio, плейлистом, системной интеграцией и CI-релизом `.msi`/`.exe`.

**Architecture:** Rust-оболочка Tauri отвечает за окно, трей, меню, клавиши, один экземпляр и безопасный импорт путей; фронтенд на Preact/TypeScript хранит состояние в сигналах, Three.js рисует только активный проигрыватель, `app.ts` связывает сцену, движок и нативные события. Полная Rust-сборка идёт в GitHub Actions на `windows-latest`.

**Tech Stack:** Tauri 2, Rust, Vite 5, TypeScript 5, Preact + @preact/signals, Three.js, postprocessing, GSAP 3, Tailwind CSS 4, music-metadata-browser, zod, Vitest, ESLint, Prettier, Stylelint.

**Spec:** `docs/superpowers/specs/2026-12-21-vinyl-deck-design.md`

## Global Constraints

- Только Windows x64; никаких CDN и внешних запросов в рантайме.
- Только процедурные/собственные ассеты; никаких copyrighted материалов.
- UI без glassmorphism, неоновых градиентов, стоковых иконок, эмодзи и маркетинговых текстов.
- TS strict + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes`.
- Аудио — Web Audio API; `rodio` не подключается.
- Автообновление с подписью и ассоциация файлов в первый релиз не входят.
- Локально нет MSVC: Rust/Tauri проверяются в CI; локальные проверки — typecheck, lint, format, Vitest, Vite build, браузерный smoke.

## Review Focus

- Импорт папок с вложенными, пустыми и недоступными директориями — не падать, вернуть принятые аудиофайлы и отброшенные.
- Автозапуск без жеста и tray Play при заблокированном autoplay — тост, отсутствие необработанного rejection.
- Seek у границ (0, конец, отрицательное время, пустой плейлист) — ограничение диапазона и отсутствие NaN.
- Восстановление настроек с мусором/старой версией/пропавшими файлами — zod-дефолты, пропуск отсутствующих без падения.
- `document.hidden`, 120 Гц кап на 60 Гц экране, reduced motion — отсутствие лишнего рендера, корректный `dt`, отключение анимаций.

---

### Task 1: Каркас проекта, конфигурация и CI

**Files:** `package.json`, `package-lock.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `tailwind.config.ts`, `postcss.config.js`, `eslint.config.js`, `vitest.config.ts`, `.prettierrc`, `.stylelintrc.json`, `.gitignore`, `src/**` (минимальная точка входа), `src-tauri/{Cargo.toml,build.rs,tauri.conf.json,capabilities/default.json,src/main.rs,icons/*}`, `.github/workflows/release.yml`, `README.md`.

**Interfaces:**
- Produces: npm scripts `dev`, `build`, `preview`, `tauri`, `typecheck`, `lint`, `format:check`, `test`, `screenshots`; Vite dev-сервер `http://localhost:1420`; Tauri команды `beforeDevCommand: npm run dev`, `beforeBuildCommand: npm run build`, `frontendDist: ../dist`; targets `["msi", "nsis"]`.
- Produces CI: job `verify-and-build` на `windows-latest`; push main → артефакты, тег `v*` → `tauri-apps/tauri-action@v0` релиз.

- [ ] Инициализировать git, создать конфиги и минимальные `index.html`, `src/main.ts`, `src/styles/tailwind.css`, `src-tauri/src/main.rs` с `tauri::Builder`.
- [ ] Сгенерировать иконки из собственного SVG через `npx tauri icon`.
- [ ] Написать `release.yml` и `.gitignore`; зафиксировать `package-lock.json` и `Cargo.lock` (после CI/локального резолва).
- [ ] Проверить: `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build`.
- [ ] Коммит: `chore: scaffold Vinyl Deck Tauri app and CI`.

### Task 2: Чистая логика — типы, время, плейлист, persist

**Files:** `src/types/{player,track}.ts`, `src/utils/{time,math}.ts`, `src/audio/playlist.ts`, `src/state/store.ts`, `src/state/persist.ts`, тесты рядом.

**Interfaces:**
- Produces types: `PlayerId = 'hifi' | 'dj' | 'soviet'`; `Rpm = 33 | 45`; `FpsCap = 30 | 60 | 120`; `TrackSource = {kind:'demo'} | {kind:'file'; path: string}`; `Track { id, title, artist, album, durationSec, coverUrl?, source, fileName }`; `Settings { schemaVersion: 1, volume, muted, rpm, activePlayer, fpsCap, lastTrackPath: string|null, playlist: string[], shuffle, uiSounds }`.
- Produces `formatTime(seconds): string`, `clamp(value, min, max)`, `playlist.ts`: `moveItem`, `nextIndex`, `prevIndex`, `shuffleOrder`; `persist.ts`: `settingsSchema`, `loadSettings(adapter)`, `createPersist(adapter, getSettings, debounceMs)`; store signals.
- Tests: `formatTime`, `clamp`, очередь (next/prev с зацикливанием, shuffle без повторов, move/remove), persist (дефолты, мусор, roundtrip, миграция/частичные данные).

- [ ] Написать падающие тесты на `time`, `playlist`, `persist`; запустить `npm run test` и убедиться в падении.
- [ ] Реализовать типы и модули; повторить тесты — зелёные.
- [ ] Коммит: `feat: add playlist and persisted settings domain`.

### Task 3: Аудио — движок, метаданные, демо-трек

**Files:** `src/audio/engine.ts`, `src/audio/metadata.ts`, `src/audio/demo.ts`, `src/audio/library.ts`, `src/utils/file.ts`, тесты и фикстуры.

**Interfaces:**
- Produces `AudioEngine(deps?)`: `load(url, durationSec): Promise<void>`, `play(): Promise<void>`, `pause()`, `stop()`, `seek(sec)`, `setVolume(0..1)`, `setMuted(bool)`, `setRpm(33|45)`, `getState()`, `subscribe(listener)`; события `state`, `time`, `ended`, `error`, `autoplay-blocked`.
- Produces `parseTrackMetadata(blob, fileName): Promise<ParsedMetadata>` (title/artist/album/durationSec/coverBlob?), `createDemoTrackSource()` (WAV Blob + метаданные), `setupFirstGesture(engine)`, `gainFromVolume`, `playbackRateForRpm`.
- Produces `importAudioFiles`, `loadTrackSource` (Tauri fs + invoke, browser fallback), `revokeTrackUrls`.
- Tests: мок-адаптер медиаэлемента/AudioContext; gain, mute, rate 33/45, seek clamp, autoplay rejection → событие; фикстуры ID3v2/fallback; WAV демо валиден (RIFF/WAVE, длительность).

- [ ] Тест движка (падает) → реализация → зелёный.
- [ ] Тест метаданных на фикстуре (ID3v2.3 с TIT2/TPE1/TALB/APIC + минимальные MP3-фреймы; fallback на имя файла) → реализация → зелёный.
- [ ] Тест демо-WAV и `playbackRateForRpm` → реализация → зелёный.
- [ ] Коммит: `feat: add audio engine, metadata parsing and generated demo track`.

### Task 4: Rust-оболочка — импорт, меню, трей, клавиши, окно

**Files:** `src-tauri/Cargo.toml`, `src-tauri/src/{main,commands,state,menu,tray,shortcuts}.rs`, `src-tauri/capabilities/default.json`, `src-tauri/tauri.conf.json`.

**Interfaces:**
- Produces IPC `import_audio_paths(paths: Vec<String>) -> ImportResult { accepted: Vec<String>, rejected: Vec<String>, missing: Vec<String> }`; `take_launch_files() -> Vec<String>`; `sync_native_state(player: String, fps_cap: u32, playing: bool)`.
- Produces events: `menu://action` (`open-files`, `open-folder`, `quit`, `player:hifi|dj|soviet`, `fps:30|60|120`, `about`), `tray://action` (`play-pause`, `next`, `prev`, `toggle-window`, `quit`), `media://action` (`play-pause`, `next`, `prev`), `open-files` (Vec<String>).
- Capabilities: `core:default`, `dialog:allow-open`, `fs:allow-read-file`, `store:default`; окно 1600×1000, min 1280×800, title «Vinyl Deck», theme Dark.
- Plugins: single-instance (первым), window-state, store, fs, dialog, global-shortcut; трей и меню нативные; close → hide to tray.
- Rust tests: `is_audio_path`, `scan_audio_paths` (вложенность, пустая папка, нечитаемая, дубликаты), `parse_launch_files`.

- [ ] Написать тесты для чистых функций `commands.rs` (TDD); реализовать модули и плагины.
- [ ] Локально: `cargo fmt --check` (через `%USERPROFILE%\.cargo\bin\cargo.exe`), насколько возможно; полная проверка в CI.
- [ ] Коммит: `feat: add native Tauri shell, tray, menu and audio import`.

### Task 5: 3D-сцена, три проигрывателя и управление железом

**Files:** `src/scene/{renderer,lighting,environment,materials,vinyl,tonearm,controls3d,frameLimiter}.ts`, `src/players/{base,factory,hi-fi,dj,soviet}.ts`, `src/utils/math.ts`.

**Interfaces:**
- Produces `createScene(canvas, callbacks, options)` → `{ setPlayer(id, instant), update(dt, view), dispose(), getMetrics() }`, где `view` содержит `track`, `progress`, `duration`, `time`, `rpm`, `isPlaying`, `volume`, `level`, `muted`, `fpsCap`, `reducedMotion`.
- Produces `FrameLimiter(cap)`: `consume(nowMs): boolean`, `setCap`, `reset`; `angleToRatio`, `ratioToAngle`, `volumeToKnobAngle`, `rmsToNeedle`.
- Produces callbacks: `command('play-pause'|'next'|'prev'|'stop'|'mute')`, `seekRatio(ratio)`, `seekBy(delta)`, `setVolume(v)`, `toggleRpm()`, `toggleMotor()`, `needleDrop(ratio)`.
- Refs: `PlayerRefs { anchors: { lcd, lcdCtx, label, labelCtx, vu, vuCtx, strobe, progressFill, progressBg }, interactive: Map<string, Object3D[]> }`.
- Produces `SelectiveBloom`/`BloomEffect` + ACES + SMAA composer; `RoomEnvironment`; PBR wood/metal/plastic/glass; тени PCFSoftShadowMap; crossfade снимком в 2D-canvas; reduced motion.

- [ ] Написать тесты `frameLimiter`, `angleToRatio`/`ratioToAngle`, `volumeToKnobAngle`, `rmsToNeedle` (сначала падают).
- [ ] Реализовать общие материалы/винил/тонарм, рефы, три модели с уникальным визуалом и узлами.
- [ ] Реализовать `controls3d`: raycast hover, кнопки, тонарм (drag + drop), ручка (drag/wheel), 33/45, рычаг DJ, прогресс-шкала, индикаторы.
- [ ] Реализовать рендерер/композер/камеру/crossfade/FPS-кап/метрики dev; тесты зелёные.
- [ ] Коммит: `feat: build 3D scene with three interactive turntables`.

### Task 6: UI, доступность, клавиатура и связующий слой

**Files:** `src/main.ts`, `src/app.ts`, `src/ui/{PlaylistPanel,SettingsPanel,Toast,Overlay}.tsx`, `src/styles/{tailwind.css,panels.css}`, `src/state/*`, `src/types/*`, `src/audio/*`.

**Interfaces:**
- Produces `mountApp(root)`; `AppController` подписывает store → `scene.update` и `engine`; обрабатывает действия из UI/3D/клавиатуры/меню/трея/медиа/drop/dialog; ошибки → тосты.
- Клавиши: Space, ←/→ ±5 c, ↑/↓ громкость, `,`/`.`, M, R, 1/2/3, Ctrl+O, Esc (игнор на input/textarea/select и при модификаторах кроме Ctrl+O).
- UI: две вкладки-панели, список с обложками/длительностью/drag-reorder/удалением/shuffle, настройки, тосты; пустое состояние + демо-трек; первый жест создаёт AudioContext; reduced motion через matchMedia; aria-overlay с фокус-стилем и aria-live.
- Браузерный fallback: `<input type=file multiple accept=...>` для файлов, скрытый input `webkitdirectory` для папки, localStorage-адаптер.

- [ ] Собрать store/контроллер; подключить движок и сцену; проверить, что `npm run typecheck` и `npm run test` зелёные.
- [ ] Сверстать панели/тосты/оверлей; добавить клавиатуру, drag-drop, диалоги, персист, tray/menu/media listeners.
- [ ] Проверить `npm run lint`, `npm run build`; браузерный smoke в dev-режиме, исправить ошибки консоли/визуал.
- [ ] Коммит: `feat: wire playlist, settings and accessibility UI`.

### Task 7: Документация, скриншоты, финальная верификация

**Files:** `README.md`, `docs/screenshots/*`, `scripts/screenshots.mjs` (при необходимости), `.github/workflows/release.yml`, `docs/superpowers/*`.

**Interfaces:** README на русском с установкой, управлением, сборкой, релизом и честными ограничениями; скриншоты трёх проигрывателей, плейлиста и настроек из браузерного dev-режима.

- [ ] Снять скриншоты в Edge/Chromium headless (Vite dev/preview) с параметрами сцены; просмотреть изображения, поправить визуальные дефекты.
- [ ] Актуализировать README, проверить отсутствие внешних URL в `src/`.
- [ ] Финальный прогон: `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run test`, `npm run build`, `git status`; повторить при необходимости.
- [ ] Коммит: `docs: add README and scene screenshots`.
- [ ] Передать пользователю: git-репозиторий готов, инструкция по созданию GitHub-репозитория, пушу и получению артефактов CI; отметить, что установка на чистую Windows и скриншот установщика проверяются после первого релиза.
