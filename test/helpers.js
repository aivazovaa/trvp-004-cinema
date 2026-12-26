import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { openDatabase } from '../server/db.js';

/** Отдельный сервер на случайном порту с отдельным файлом SQLite */
export async function startServer({ seed = false, file } = {}) {
  const dir = file ? null : mkdtempSync(path.join(tmpdir(), 'trvp-004-'));
  const dbFile = file ?? path.join(dir, 'test.db');
  const db = openDatabase(dbFile, { seed });
  const server = await new Promise((resolve) => {
    const instance = createApp(db).listen(0, '127.0.0.1', () => resolve(instance));
  });
  const url = `http://localhost:${server.address().port}`;

  async function call(method, route, body) {
    const response = await fetch(`${url}/api${route}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  const all = (sql) => db.prepare(sql).all().map((row) => ({ ...row }));
  return {
    url, db, dbFile, call,
    get: (route) => call('GET', route),
    post: (route, body) => call('POST', route, body),
    patch: (route, body) => call('PATCH', route, body),
    del: (route) => call('DELETE', route),
    /** Полный снимок строк: им сравниваем базу до и после отказа */
    snapshot: () => ({
      sessions: all('SELECT * FROM sessions ORDER BY id'), bookings: all('SELECT * FROM bookings ORDER BY id'),
    }),
    integrity: () => ({
      foreignKeys: all('PRAGMA foreign_key_check'), check: all('PRAGMA integrity_check')[0].integrity_check,
    }),
    async stop({ keep = false } = {}) {
      server.closeAllConnections();
      await new Promise((resolve) => { server.close(resolve); });
      db.close();
      if (dir && !keep) rmSync(dir, { recursive: true, force: true });
    },
  };
}
