import { activePlayer, fpsCap, reducedMotion, uiSounds } from '../state/store';
import { FPS_CAPS, PLAYER_IDS, PLAYER_LABELS, type FpsCap, type PlayerId } from '../types/player';
import type { UiActions } from './types';

const KEYS: ReadonlyArray<readonly [string, string]> = [
  ['Пробел', 'воспроизведение / пауза'],
  ['← / →', 'назад или вперёд на 5 секунд'],
  ['↑ / ↓', 'громкость'],
  [', / .', 'предыдущий или следующий трек'],
  ['M', 'без звука'],
  ['R', 'скорость 33⅓ / 45'],
  ['1 / 2 / 3', 'Hi-Fi / DJ / Советский'],
  ['Ctrl+O', 'добавить файлы'],
  ['Esc', 'закрыть панель'],
];

function fpsLabel(cap: FpsCap): string {
  return `${cap}`;
}

function playerLabel(id: PlayerId): string {
  return PLAYER_LABELS[id];
}

export function SettingsPanel({ actions }: { actions: UiActions }) {
  const motion = reducedMotion.value;
  const sounds = uiSounds.value;

  return (
    <section class="panel" aria-label="Настройки">
      <header class="panel__head">
        <h2 class="panel__title">Настройки</h2>
        <span class="panel__meta">0.1.0</span>
        <button type="button" class="panel__close" onClick={actions.closePanel}>
          Закрыть
        </button>
      </header>

      <div class="settings">
        <section class="settings__group" aria-labelledby="settings-player">
          <h3 id="settings-player" class="settings__title">
            Проигрыватель
          </h3>
          <div class="segmented" role="group" aria-label="Выбор проигрывателя">
            {PLAYER_IDS.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={activePlayer.value === id}
                onClick={() => actions.selectPlayer(id)}
              >
                {playerLabel(id)}
              </button>
            ))}
          </div>
        </section>

        <section class="settings__group" aria-labelledby="settings-fps">
          <h3 id="settings-fps" class="settings__title">
            Частота кадров
          </h3>
          <div class="segmented" role="group" aria-label="Предел частоты кадров">
            {FPS_CAPS.map((cap) => (
              <button
                key={cap}
                type="button"
                aria-pressed={fpsCap.value === cap}
                onClick={() => actions.setFpsCap(cap)}
              >
                {fpsLabel(cap)}
              </button>
            ))}
          </div>
          <p class="settings__note">
            Верхний предел. Фактическая частота зависит от экрана и нагрузки; сцена рисуется только
            для активного проигрывателя.
          </p>
        </section>

        <section class="settings__group" aria-labelledby="settings-interface">
          <h3 id="settings-interface" class="settings__title">
            Интерфейс
          </h3>
          <label class="check">
            <input type="checkbox" checked={sounds} onChange={actions.toggleUiSounds} />
            <span>Звуки клавиш, иглы и рычага</span>
          </label>
          <p class="settings__note">
            Уменьшение движения:{' '}
            {motion ? 'включено системной настройкой' : 'выключено системной настройкой'}. При
            включённом режиме камера переключается без полёта, стробоскоп не мигает.
          </p>
        </section>

        <section class="settings__group" aria-labelledby="settings-playlist">
          <h3 id="settings-playlist" class="settings__title">
            Плейлист
          </h3>
          <div class="settings__row">
            <button type="button" class="vd-button" onClick={actions.restoreDemo}>
              Вернуть демо-трек
            </button>
            <button type="button" class="vd-button" onClick={actions.importFiles}>
              Добавить файлы…
            </button>
          </div>
        </section>

        <section class="settings__group" aria-labelledby="settings-keys">
          <h3 id="settings-keys" class="settings__title">
            Клавиши
          </h3>
          <dl class="keys">
            {KEYS.map(([key, description]) => (
              <div class="keys__row" key={key}>
                <dt>
                  <kbd>{key}</kbd>
                </dt>
                <dd>{description}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section class="settings__group" aria-labelledby="settings-about">
          <h3 id="settings-about" class="settings__title">
            О программе
          </h3>
          <p class="settings__note">
            Vinyl Deck 0.1.0. Три процедурные модели, Web Audio и Three.js. Все текстуры и звуки
            создаются локально; сеть не используется.
          </p>
        </section>
      </div>
    </section>
  );
}
