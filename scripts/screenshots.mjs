// Снимает скриншоты интерфейса из браузерного dev/preview-режима через
// headless Chrome или Edge (CDP). Запуск:
//   npm run dev            # в отдельном терминале, порт 1420
//   npm run screenshots    # или: node scripts/screenshots.mjs --url http://localhost:5173
// Требуется Node 22+ (встроенный WebSocket) и установленный Chrome/Edge.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const urlFlag = args.indexOf('--url');
const baseUrl = (
  urlFlag >= 0 && args[urlFlag + 1]
    ? args[urlFlag + 1]
    : (process.env.VD_URL ?? 'http://localhost:1420')
).replace(/\/$/, '');
const outDir = path.resolve('docs/screenshots');
const width = 1440;
const height = 900;
const port = 9355;

const browserCandidates = [
  process.env.VD_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);

const browserPath = browserCandidates.find((candidate) => fs.existsSync(candidate));
if (!browserPath) {
  console.error('Не найден Chrome или Edge. Укажите путь в переменной VD_BROWSER.');
  process.exit(1);
}
if (typeof WebSocket === 'undefined') {
  console.error('Нужен Node 22+ со встроенным WebSocket.');
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  const response = await fetch(baseUrl, { signal: AbortSignal.timeout(4000) });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
} catch {
  console.error(
    `Сервер ${baseUrl} недоступен. Сначала запустите «npm run dev» или «npm run preview».`,
  );
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vinyl-deck-shots-'));
const proc = spawn(
  browserPath,
  [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`,
    '--hide-scrollbars',
    '--enable-unsafe-swiftshader',
    '--use-angle=swiftshader',
    '--ignore-gpu-blocklist',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--force-device-scale-factor=1',
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);

let ws;
let exitCode = 0;

try {
  let target;
  for (let attempt = 0; attempt < 80 && !target; attempt += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((item) => item.type === 'page');
    } catch {
      // Браузер ещё не поднял порт отладки.
    }
    if (!target) {
      await sleep(200);
    }
  }
  if (!target) {
    throw new Error('не удалось подключиться к отладочному порту браузера');
  }

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('WebSocket CDP не открылся'));
  });

  let seq = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) {
        reject(new Error(message.error.message));
      } else {
        resolve(message.result);
      }
      return;
    }
    if (message.method === 'Runtime.exceptionThrown') {
      errors.push(
        message.params.exceptionDetails.exception?.description ??
          message.params.exceptionDetails.text,
      );
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      errors.push(
        message.params.args
          .map((arg) => String(arg.value ?? arg.description ?? arg.type))
          .join(' '),
      );
    }
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      errors.push(message.params.entry.text);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = (seq += 1);
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ?? result.exceptionDetails.text,
      );
    }
    return result.result.value;
  };
  const pressKey = async (key, code, virtualKeyCode, text) => {
    const base = {
      key,
      code,
      windowsVirtualKeyCode: virtualKeyCode,
      nativeVirtualKeyCode: virtualKeyCode,
    };
    await send('Input.dispatchKeyEvent', {
      type: text ? 'keyDown' : 'rawKeyDown',
      ...base,
      ...(text ? { text } : {}),
    });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  };
  const waitFor = async (expression, timeoutMs = 20000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (await evaluate(expression)) {
        return;
      }
      await sleep(250);
    }
    throw new Error(`Не дождались условия: ${expression}`);
  };
  const shoot = async (name) => {
    const result = await send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(outDir, `${name}.png`);
    fs.writeFileSync(file, Buffer.from(result.data, 'base64'));
    console.log(`Сохранено: ${path.relative(process.cwd(), file)}`);
  };
  const openTab = async (panel) => {
    await evaluate(`document.querySelector('.app-tab[data-panel="${panel}"]').click()`);
    await sleep(450);
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Page.navigate', { url: `${baseUrl}/` });
  await waitFor(`(() => {
    const canvas = document.querySelector('#scene');
    const loader = document.querySelector('#stage-loading');
    const track = document.querySelector('.track__title, .a11y-layer__now');
    return Boolean(canvas && canvas.width > 600 && loader?.hidden === true && track);
  })()`);
  await sleep(2200);

  await shoot('hi-fi');

  await pressKey('2', 'Digit2', 50, '2');
  await sleep(1800);
  await shoot('dj');

  await pressKey('3', 'Digit3', 51, '3');
  await sleep(1800);
  await shoot('soviet');

  await pressKey('1', 'Digit1', 49, '1');
  await sleep(1600);
  await openTab('playlist');
  await shoot('playlist');

  await openTab('settings');
  await shoot('settings');
  // Clicking the active tab again closes the side panel.
  await openTab('settings');

  // Higher-resolution detail renders of each turntable (no panels open).
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1920,
    height: 1200,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await sleep(1400);
  await pressKey('1', 'Digit1', 49, '1');
  await sleep(1800);
  await shoot('details-hi-fi');

  await pressKey('2', 'Digit2', 50, '2');
  await sleep(1800);
  await shoot('details-dj');

  await pressKey('3', 'Digit3', 51, '3');
  await sleep(1800);
  await shoot('details-soviet');

  if (errors.length > 0) {
    console.error('Ошибки в консоли страницы:');
    for (const error of errors) {
      console.error(`  ${error}`);
    }
    exitCode = 1;
  }
} catch (error) {
  console.error(
    `Не удалось снять скриншоты: ${error instanceof Error ? error.message : String(error)}`,
  );
  exitCode = 1;
} finally {
  try {
    ws?.close();
  } catch {
    // Соединение уже закрыто.
  }
  proc.kill();
  await sleep(500);
  try {
    fs.rmSync(profile, { recursive: true, force: true });
  } catch {
    // Профиль во временной папке; если файл занят, его уберёт система.
  }
}

process.exit(exitCode);
