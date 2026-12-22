import './styles/tailwind.css';
import './styles/panels.css';

import { mountApp } from './app';

const root = document.querySelector<HTMLDivElement>('#app');

if (root) {
  mountApp(root).catch((error: unknown) => {
    console.error('[Vinyl Deck] запуск не удался', error);
    const message = document.createElement('p');
    message.className = 'fatal-error';
    message.textContent = 'Не удалось запустить Vinyl Deck. Перезапустите приложение.';
    root.replaceChildren(message);
  });
}
