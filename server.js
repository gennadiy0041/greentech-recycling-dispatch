#!/usr/bin/env node
// Статический сервер: npm start → http://localhost:5173
// Браузер загружает ES-модули ядра напрямую, поэтому нужен http://, а не file://.
// /api/assistant — ИИ-помощник диспетчера (ключ берётся из .env и остаётся на сервере).

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)));
try {
  process.loadEnvFile(join(root, '.env'));
} catch {
  /* .env нет — ИИ возьмёт ключ из окружения или будет выключен */
}
// ИИ-диспетчер необязателен: без `npm install` (нет @anthropic-ai/sdk) расчёт и интерфейс работают, панель покажет «нужен сервер».
let handleAssistant = async () => false;
try {
  ({ handleAssistant } = await import('./server/assistant.js'));
} catch (err) {
  console.warn(`ИИ-диспетчер выключен (${err.code ?? err.message}). Для него: npm install и ключ в .env`);
}
const port = Number(process.env.PORT ?? 5173);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.csv': 'text/csv; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.ico': 'image/x-icon',
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (await handleAssistant(req, res, url)) return;
    let path = decodeURIComponent(url.pathname);
    // Секреты и служебное не раздаём: .env, .git, node_modules, серверный код.
    if (/(^|\/)\.|^\/(node_modules|server)(\/|$)/.test(path)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Не найдено');
      return;
    }
    if (path.endsWith('/')) path += 'index.html';
    const file = normalize(join(root, path));
    if (!file.startsWith(root)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    const info = await stat(file);
    if (info.isDirectory()) {
      res.writeHead(302, { Location: `${url.pathname}/` }).end();
      return;
    }
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Не найдено');
  }
});

server.listen(port, () => {
  console.log(`Карта «PULT»:               http://localhost:${port}/  (→ /obhod/)`);
  console.log(`Классическая диспетчерская: http://localhost:${port}/dispatch.html`);
  console.log(`ИИ-помощник: ${process.env.ANTHROPIC_API_KEY ? 'включён' : 'выключен (нет ANTHROPIC_API_KEY в .env)'}`);
});
