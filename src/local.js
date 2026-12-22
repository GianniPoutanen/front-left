// Opens the database when running on a computer with Node.
import { DatabaseSync } from 'node:sqlite';
import { createStore } from './store.js';
import { fillDemo } from './demo.js';
import { createSeal, newKey } from './seal.js';

/** options.key is 32 bytes that lock contact details. Without one, only a part of them is kept. */
export function openStore(path, now, { key, ...options } = {}) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000; PRAGMA secure_delete = ON;');
  return createStore({
    exec: (sql) => db.exec(sql),
    prepare: (sql) => db.prepare(sql),
    close: () => db.close(),
    transaction(work) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = work();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  }, now, { ...options, seal: key && createSeal(key) });
}

/** Kept in memory, so the demo never touches real data. */
export const openDemo = (now) => fillDemo((clock) => openStore(':memory:', clock, { key: newKey(), payments: true }), now);
