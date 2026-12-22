import { useRef, useState } from 'preact/hooks';

import { currentIndex, isPlaying, shuffle, tracks } from '../state/store';
import type { Track } from '../types/track';
import { formatTime } from '../utils/time';
import type { UiActions } from './types';

function trackCountLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) {
    return `${count} трек`;
  }
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${count} трека`;
  }
  return `${count} треков`;
}

function initialsFor(title: string): string {
  const words = title
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  const first = Array.from(words[0] ?? title.trim())[0] ?? '—';
  const second = words.length > 1 ? (Array.from(words[1] ?? '')[0] ?? '') : '';
  return `${first}${second}`.toUpperCase();
}

function Cover({ track }: { track: Track }) {
  if (track.coverUrl) {
    return <img class="track__cover" src={track.coverUrl} alt="" draggable={false} />;
  }
  return (
    <span class="track__cover track__cover--blank" aria-hidden="true">
      {initialsFor(track.title)}
    </span>
  );
}

export function PlaylistPanel({ actions }: { actions: UiActions }) {
  const list = tracks.value;
  const current = currentIndex.value;
  const playing = isPlaying.value;
  const dragFrom = useRef<number | null>(null);
  const [dropTarget, setDropTarget] = useState<number | null>(null);

  const finishDrag = (): void => {
    dragFrom.current = null;
    setDropTarget(null);
  };

  const handleDrop = (event: DragEvent, index: number): void => {
    event.preventDefault();
    const carried = dragFrom.current;
    let from = carried;
    if (from === null && event.dataTransfer) {
      const parsed = Number.parseInt(event.dataTransfer.getData('text/plain'), 10);
      from = Number.isInteger(parsed) ? parsed : null;
    }
    finishDrag();
    if (from !== null && from !== index) {
      actions.reorderTrack(from, index);
    }
  };

  return (
    <section class="panel" aria-label="Плейлист">
      <header class="panel__head">
        <h2 class="panel__title">Плейлист</h2>
        <span class="panel__meta">
          {list.length === 0 ? 'пусто' : trackCountLabel(list.length)}
        </span>
        <button type="button" class="panel__close" onClick={actions.closePanel}>
          Закрыть
        </button>
      </header>

      <div class="panel__actions">
        <button type="button" class="vd-button" onClick={actions.importFiles}>
          Файлы…
        </button>
        <button type="button" class="vd-button" onClick={actions.importFolder}>
          Папка…
        </button>
        <button
          type="button"
          class="vd-button"
          aria-pressed={shuffle.value}
          onClick={actions.toggleShuffle}
          title="Случайный порядок следующего трека"
        >
          Вперемешку
        </button>
      </div>

      {list.length === 0 ? (
        <div class="panel__empty">
          <p class="panel__empty-title">В плейлисте пока ничего нет.</p>
          <p class="panel__hint">
            Поддерживаются MP3, WAV, OGG и FLAC. Файлы можно перетащить прямо в окно проигрывателя.
          </p>
          <button type="button" class="vd-button" onClick={actions.restoreDemo}>
            Вернуть демо-трек
          </button>
        </div>
      ) : (
        <ol class="track-list">
          {list.map((track, index) => {
            const isCurrent = index === current;
            return (
              <li
                key={track.id}
                class={[
                  'track',
                  isCurrent ? 'track--current' : '',
                  dropTarget === index ? 'track--drop' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                draggable
                onDragStart={(event) => {
                  dragFrom.current = index;
                  event.dataTransfer?.setData('text/plain', String(index));
                  if (event.dataTransfer) {
                    event.dataTransfer.effectAllowed = 'move';
                  }
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  if (event.dataTransfer) {
                    event.dataTransfer.dropEffect = 'move';
                  }
                  if (dropTarget !== index) {
                    setDropTarget(index);
                  }
                }}
                onDragLeave={() => {
                  if (dropTarget === index) {
                    setDropTarget(null);
                  }
                }}
                onDrop={(event) => handleDrop(event, index)}
                onDragEnd={finishDrag}
              >
                <button
                  type="button"
                  class="track__main"
                  aria-current={isCurrent ? 'true' : 'false'}
                  aria-label={`${isCurrent && playing ? 'Играет' : 'Воспроизвести'}: ${track.title}, ${track.artist}, ${formatTime(track.durationSec)}`}
                  onClick={() => actions.playIndex(index)}
                >
                  <Cover track={track} />
                  <span class="track__text">
                    <span class="track__title">{track.title}</span>
                    <span class="track__artist">{track.artist}</span>
                  </span>
                  <span class="track__time">{formatTime(track.durationSec)}</span>
                </button>
                <button
                  type="button"
                  class="track__remove"
                  aria-label={`Убрать из плейлиста: ${track.title}`}
                  onClick={() => actions.removeTrack(index)}
                >
                  Убрать
                </button>
              </li>
            );
          })}
        </ol>
      )}

      <footer class="panel__foot">
        Щелчок по строке запускает трек. Строки можно перетаскивать, чтобы изменить порядок.
      </footer>
    </section>
  );
}
