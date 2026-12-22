// Passwords, recovery codes and logging in. No HTTP or HTML in here.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Problem } from './store.js';

const stretch = promisify(scrypt);
// 32 MB for each guess, which makes guessing from a stolen database slow and expensive.
const COST = { N: 2 ** 15, r: 8, p: 3 };
const MIN = 10, MAX = 200;
const QUARTER = 15 * 60_000;

/** Long random secrets don't need stretching. Only this is stored, so a stolen database can't be used to log in. */
export const digest = (secret) => createHash('sha256').update(secret).digest('base64url');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await stretch(password.normalize('NFKC'), salt, 32, { ...COST, maxmem: 2 ** 26 });
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

export async function checkPassword(password, stored) {
  const [, N, r, p, salt, hash] = stored.split('$');
  const wanted = Buffer.from(hash, 'base64url');
  const got = await stretch(password.normalize('NFKC'), Buffer.from(salt, 'base64url'), wanted.length, { N: Number(N), r: Number(r), p: Number(p), maxmem: 2 ** 26 });
  return timingSafeEqual(got, wanted);
}

const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
/** 100 bits, in letters that are hard to mix up. */
const newCode = () => [...randomBytes(20)].map((b) => LETTERS[b % 32]).join('').match(/.{5}/g).join('-');
const plainCode = (code) => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const COMMON = /^(.)\1*$|^(password|passw0rd|qwerty|qwertyuiop|letmein|welcome|iloveyou|football|baseball|dragon|monkey|sunshine|princess|admin|frontleft|front left|abc|abcdefghij|asdfghjkl|1q2w3e4r5t|q1w2e3r4t5)*[\d!@#$%^&*.]*$/i;

function readPassword(value, email) {
  const password = String(value ?? '');
  if (password.length < MIN) throw new Problem(`Use at least ${MIN} characters for your password. A few words together work well.`);
  if (password.length > MAX) throw new Problem(`Use up to ${MAX} characters for your password.`);
  if (COMMON.test(password) || password.toLowerCase() === email || password.toLowerCase() === email.split('@')[0]) throw new Problem('That password is easy to guess. Try a few words together.');
  return password;
}

/** Reserved for examples, so it never belongs to a real person. */
export const DEMO_MAIL = 'demo.example.com';

export function createLogins(store, now) {
  // Counts tries before checking them, so sending many at once gets nobody more.
  const tries = new Map();
  function limit(key, most, length = QUARTER) {
    const time = now().getTime();
    if (tries.size > 10_000) for (const [k, t] of tries) if (t.until <= time) tries.delete(k);
    const seen = tries.get(key);
    const next = seen && seen.until > time ? seen : { count: 0, until: time + length };
    tries.set(key, next);
    if (++next.count > most) throw new Problem('Too many tries. Wait 15 minutes, then try again.');
  }
  /** Five tries for each account from one address, and a wider limit against many addresses at once. */
  function guard(email, from) {
    limit(`from ${from}`, 30);
    limit(`email ${email}`, 50);
    limit(`both ${email} ${from}`, 5);
  }
  const forgive = (email, from) => { tries.delete(`both ${email} ${from}`); };
  // Compared against when there is no such account, so both take as long.
  let nobody;
  const nobodysHash = () => (nobody ??= hashPassword(randomBytes(12).toString('hex')));

  async function verify(email, password, from) {
    guard(email, from);
    const account = store.accountByEmail(email);
    const typed = String(password ?? '').slice(0, MAX);
    const right = await checkPassword(typed, account?.password ?? await nobodysHash());
    if (!account || !right) return null;
    forgive(email, from);
    return account;
  }

  return {
    /** Gives back a session for the cookie, and a recovery code that is only ever shown once. */
    async signUp({ name, email: typed, password }, from) {
      const email = store.readEmail(typed);
      const chosen = readPassword(password, email);
      limit(`new ${from}`, 20);
      const code = newCode();
      const account = store.createAccount({ name, email, password: await hashPassword(chosen), recovery: digest(plainCode(code)) });
      return { session: store.startSession(account.id), code };
    },
    /** A throwaway account for trying things out. Nobody knows its password, so it can't change anything that asks for one. */
    async demoGuest(from) {
      const { session } = await this.signUp({ name: 'Demo guest', email: `guest-${randomBytes(6).toString('hex')}@${DEMO_MAIL}`, password: randomBytes(24).toString('base64url') }, from);
      return session;
    },
    async logIn({ email: typed, password }, from) {
      const email = String(typed ?? '').trim().toLowerCase().slice(0, 254);
      const account = await verify(email, password, from);
      if (!account) throw new Problem("That email and password don't match. Check both and try again.");
      return store.startSession(account.id);
    },
    async reset({ email: typed, code, password }, from) {
      const email = String(typed ?? '').trim().toLowerCase().slice(0, 254);
      const chosen = readPassword(password, email);
      guard(email, from);
      const account = store.accountByEmail(email);
      const given = digest(plainCode(code));
      const right = account && timingSafeEqual(Buffer.from(given), Buffer.from(account.recovery));
      const hash = await hashPassword(chosen);
      const next = newCode();
      // The old code is checked again as it is swapped, so it only ever works once.
      if (!right || !store.changePassword(account.id, { password: hash, recovery: digest(plainCode(next)), used: given })) throw new Problem("That email and recovery code don't match. Check both and try again.");
      forgive(email, from);
      return { session: store.startSession(account.id), code: next };
    },
    /** Changing the password logs out every other device. */
    async change(account, { current, password }, from) {
      const chosen = readPassword(password, account.email);
      if (!await verify(account.email, current, from)) throw new Problem("Your current password isn't right.");
      store.changePassword(account.id, { password: await hashPassword(chosen) });
      return store.startSession(account.id);
    },
    /** Asks for the password again before something that matters. */
    async confirm(account, { current }, from) {
      if (!await verify(account.email, current, from)) throw new Problem("Your password isn't right.");
    },
    async renewCode(account, { current }, from) {
      if (!await verify(account.email, current, from)) throw new Problem("Your password isn't right.");
      const code = newCode();
      store.setRecovery(account.id, digest(plainCode(code)));
      return code;
    },
  };
}
