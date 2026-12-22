// Runs the app on a computer with Node.
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHandler } from './app.js';
import { openDemo, openStore } from './local.js';
import { newKey } from './seal.js';
import { createWallet } from './wallet.js';
import { createPayPal } from './paypal.js';
import { createPayments } from './payments.js';

const names = ['app', 'door', 'form', 'guests', 'places', 'place', 'prompts', 'rows', 'manage', 'checklist', 'room', 'schedule', 'venue'].map((name) => `${name}.js`);
const icons = ['tickets', 'schedule', 'venue', 'checklist', 'access', 'sales', 'timeline', 'crew', 'budget', 'comms', 'stage'];
const TYPES = { 'style.css': 'text/css', 'icon-app.png': 'image/png', ...Object.fromEntries(icons.map((name) => [`icon-${name}.webp`, 'image/webp'])), ...Object.fromEntries(names.map((name) => [name, 'text/javascript'])) };

export function createApp(store, options = {}) {
  const files = Object.fromEntries(Object.entries(TYPES).map(([name, type]) => [name, { type, body: readFileSync(new URL(`../public/${name}`, import.meta.url)) }]));
  const { bookingsPerMinute = Infinity, secure = false, ...rest } = options;
  const handle = createHandler(store, { files, ...rest });
  // One address can't fill an event with orders it never pays for.
  let seen = new Map(), minute = 0;
  return createServer((req, res) => {
    req.secure = secure;
    req.from = req.socket.remoteAddress;
    if (req.method === 'POST' && /^\/[eo]\//.test(req.url)) {
      const now = Math.floor(Date.now() / 60_000);
      if (now !== minute) { minute = now; seen = new Map(); }
      const from = req.socket.remoteAddress;
      seen.set(from, (seen.get(from) ?? 0) + 1);
      if (seen.get(from) > bookingsPerMinute) { res.writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '60' }); return res.end('Too many bookings at once. Wait a minute and try again.'); }
    }
    return handle(req, res);
  });
}

/** Google Wallet stays off until both settings are there. See README.md. */
function googleWallet() {
  const { FRONT_LEFT_WALLET_ISSUER: issuer, FRONT_LEFT_WALLET_KEY: file } = process.env;
  if (!issuer || !file) return undefined;
  const { client_email: email, private_key: key } = JSON.parse(readFileSync(file, 'utf8'));
  return createWallet({ issuer, email, key });
}

/** PayPal's test keys, from a file you make yourself. Without it, paid tickets stay off. See README.md. */
function paypalKeys() {
  const file = process.env.FRONT_LEFT_PAYPAL || new URL('../paypal-test.key', import.meta.url);
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT' && !process.env.FRONT_LEFT_PAYPAL) return null;
    throw error;
  }
  try {
    const { id, secret } = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (id && secret) return { id, secret };
  } catch { /* The message below never shows what is in the file. */ }
  throw new Error('paypal-test.key should look like {"id": "...", "secret": "..."}');
}

/** The key that locks contact details. It lives outside the data folder, so a copy of that folder is no use alone. */
function contactKey() {
  if (process.env.FRONT_LEFT_KEY) return Buffer.from(process.env.FRONT_LEFT_KEY, 'base64');
  const file = new URL('../contact-details.key', import.meta.url);
  try { writeFileSync(file, newKey().toString('base64'), { flag: 'wx', mode: 0o600 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  return Buffer.from(readFileSync(file, 'utf8'), 'base64');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const share = process.argv.includes('--share');
  const demo = process.argv.includes('--demo') ? () => openDemo() : undefined;
  const port = Number(process.env.PORT) || (demo ? 4000 : 3000);
  if (!demo) mkdirSync(new URL('../data/', import.meta.url), { recursive: true });
  const keys = demo ? null : paypalKeys();
  const store = demo ? demo() : openStore(process.env.DB_PATH || fileURLToPath(new URL('../data/app.db', import.meta.url)), undefined, { key: contactKey(), payments: keys ? 'paypal' : false });
  const payments = keys ? createPayments(store, createPayPal(keys)) : undefined;
  if (payments) { payments.sweep(); setInterval(() => payments.sweep(), 300_000).unref(); }
  if (!demo) { store.forgetOld(); setInterval(() => store.forgetOld(), 3_600_000).unref(); }
  const address = share && Object.values(networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;
  const shareHost = address ? `${address}:${port}` : '';
  createApp(store, { shareHost, demo, payments, bookingsPerMinute: 30, wallet: demo ? undefined : googleWallet(), secure: process.env.FRONT_LEFT_HTTPS === '1' }).listen(port, share ? '0.0.0.0' : '127.0.0.1', () => {
    console.log(`Front Left${demo ? ' demo' : ''}: open http://localhost:${port}`);
    if (payments) console.log('PayPal test payments are on. No real money moves.');
    if (shareHost) console.log(`On the same Wi-Fi: http://${shareHost}`);
  });
}
