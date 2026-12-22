// Opens the database when running on a computer with Node.
import { DatabaseSync } from 'node:sqlite';
import { createStore } from './store.js';
import { fillDemo } from './demo.js';

export function openStore(path, now) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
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
  }, now);
}

/** Kept in memory, so the demo never touches real data. */
export const openDemo = (now) => fillDemo((clock) => openStore(':memory:', clock), now);
