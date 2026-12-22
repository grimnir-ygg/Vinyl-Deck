import {
  activePlayer,
  currentTime,
  currentTrack,
  duration,
  isPlaying,
  muted,
  progress,
  rpm,
  volume,
} from '../state/store';
import { PLAYER_IDS, PLAYER_LABELS } from '../types/player';
import { formatTime } from '../utils/time';
import type { UiActions } from './types';

/**
 * Keyboard and screen-reader equivalent of the 3D hardware. It stays clipped to
 * a single pixel until one of its controls receives focus.
 */
export function AccessibilityLayer({ actions }: { actions: UiActions }) {
  const track = currentTrack.value;
  const playing = isPlaying.value;
  const volumePercent = Math.round(volume.value * 100);
  const progressPercent = Math.round(progress.value * 100);

  return (
    <section class="a11y-layer" aria-label="Доступное управление проигрывателем">
      <h2 class="a11y-layer__title">Доступное управление</h2>
      <p class="a11y-layer__now">{track ? `${track.title} — ${track.artist}` : 'Трек не выбран'}</p>

      <div class="a11y-layer__row" role="group" aria-label="Транспорт">
        <button
          type="button"
          class="vd-button"
          aria-pressed={playing}
          onClick={() => actions.command('play-pause')}
        >
          {playing ? 'Пауза' : 'Воспроизведение'}
        </button>
        <button type="button" class="vd-button" onClick={() => actions.command('prev')}>
          Предыдущий
        </button>
        <button type="button" class="vd-button" onClick={() => actions.command('next')}>
          Следующий
        </button>
        <button type="button" class="vd-button" onClick={() => actions.command('stop')}>
          Стоп
        </button>
        <button
          type="button"
          class="vd-button"
          aria-pressed={muted.value}
          onClick={() => actions.command('mute')}
        >
          Без звука
        </button>
      </div>

      <div class="a11y-layer__row" role="group" aria-label="Скорость вращения">
        <button
          type="button"
          class="vd-button"
          aria-pressed={rpm.value === 33}
          onClick={() => {
            if (rpm.value !== 33) actions.toggleRpm();
          }}
        >
          33⅓ об/мин
        </button>
        <button
          type="button"
          class="vd-button"
          aria-pressed={rpm.value === 45}
          onClick={() => {
            if (rpm.value !== 45) actions.toggleRpm();
          }}
        >
          45 об/мин
        </button>
      </div>

      <label class="a11y-layer__slider">
        <span>Громкость: {volumePercent}%</span>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={volumePercent}
          aria-valuetext={`${volumePercent}%`}
          onInput={(event) => actions.setVolume(Number(event.currentTarget.value) / 100)}
        />
      </label>

      <label class="a11y-layer__slider">
        <span>
          Позиция иглы: {formatTime(currentTime.value)} из {formatTime(duration.value)}
        </span>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={progressPercent}
          aria-valuetext={`${formatTime(currentTime.value)} из ${formatTime(duration.value)}`}
          onInput={(event) => actions.seekRatio(Number(event.currentTarget.value) / 100)}
        />
      </label>

      <div class="a11y-layer__row" role="group" aria-label="Проигрыватель">
        {PLAYER_IDS.map((id) => (
          <button
            key={id}
            type="button"
            class="vd-button"
            aria-pressed={activePlayer.value === id}
            onClick={() => actions.selectPlayer(id)}
          >
            {PLAYER_LABELS[id]}
          </button>
        ))}
      </div>

      <div class="a11y-layer__row" role="group" aria-label="Панели">
        <button type="button" class="vd-button" onClick={() => actions.openPanel('playlist')}>
          Плейлист
        </button>
        <button type="button" class="vd-button" onClick={() => actions.openPanel('settings')}>
          Настройки
        </button>
        <button type="button" class="vd-button" onClick={actions.importFiles}>
          Открыть файлы
        </button>
      </div>
    </section>
  );
}
