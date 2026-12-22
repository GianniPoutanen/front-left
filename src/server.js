// Runs the app on a computer with Node.
import { createServer } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHandler } from './app.js';
import { openDemo, openStore } from './local.js';

const names = ['app', 'door', 'form', 'guests', 'places', 'manage', 'room', 'schedule', 'venue'].map((name) => `${name}.js`);
const TYPES = { 'style.css': 'text/css', 'icon.svg': 'image/svg+xml', ...Object.fromEntries(names.map((name) => [name, 'text/javascript'])) };

export function createApp(store, options = {}) {
  const files = Object.fromEntries(Object.entries(TYPES).map(([name, type]) => [name, { type, body: readFileSync(new URL(`../public/${name}`, import.meta.url)) }]));
  return createServer(createHandler(store, { files, ...options }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const share = process.argv.includes('--share');
  const demo = process.argv.includes('--demo') ? () => openDemo() : undefined;
  const port = Number(process.env.PORT) || (demo ? 4000 : 3000);
  if (!demo) mkdirSync(new URL('../data/', import.meta.url), { recursive: true });
  const store = demo ? demo() : openStore(process.env.DB_PATH || fileURLToPath(new URL('../data/app.db', import.meta.url)));
  const address = share && Object.values(networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;
  const shareHost = address ? `${address}:${port}` : '';
  createApp(store, { shareHost, demo }).listen(port, share ? '0.0.0.0' : '127.0.0.1', () => {
    console.log(`Front Left${demo ? ' demo' : ''}: open http://localhost:${port}`);
    if (shareHost) console.log(`On the same Wi-Fi: http://${shareHost}`);
  });
}
