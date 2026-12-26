// Открытие файла SQLite, создание схемы и однократное заполнение.
import { mkdirSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config, HALLS } from './config.js';
import { SEED_DAY } from './seed.js';
import { dayKey, fromWall, toZonedIso } from '../shared/time.js';
import { cleanText, textKey } from '../shared/text.js';

const SCHEMA_VERSION = 1;
// Без похожих символов 0/O и 1/I, чтобы ID легко сверять глазами.
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/** Строковый ID вида S-7KQ2M9XA. Создаёт только сервер */
export function newId(prefix) {
  const chars = Array.from(randomBytes(8), (byte) => ALPHABET[byte % ALPHABET.length]);
  return `${prefix}-${chars.join('')}`;
}

/** BEGIN IMMEDIATE сразу берёт блокировку записи: проверка и запись неделимы даже для двух процессов */
export function transaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* транзакция уже закрыта самой SQLite */ }
    throw error;
  }
}

function seedDay(db, now) {
  const day = dayKey(now, config.timeZone);
  const addSession = db.prepare(`INSERT INTO sessions
    (id, film_title, starts_at, duration_minutes, hall_id, film_key) VALUES (?, ?, ?, ?, ?, ?)`);
  const addBooking = db.prepare(`INSERT INTO bookings
    (id, session_id, full_name, tickets, full_name_key) VALUES (?, ?, ?, ?, ?)`);
  for (const show of SEED_DAY) {
    const sessionId = newId('S');
    const startsAt = toZonedIso(fromWall(day, show.time, config.timeZone), config.timeZone);
    addSession.run(sessionId, show.film.title, startsAt, show.duration, show.hallId, textKey(show.film.title));
    for (const [fullName, tickets] of show.bookings) {
      addBooking.run(newId('B'), sessionId, cleanText(fullName), tickets, textKey(fullName));
    }
  }
}

/**
 * @param {string} file путь к файлу базы
 * @param {{ seed?: boolean, now?: Date }} options seed: добавить начальный день в новую базу
 */
export function openDatabase(file, { seed = true, now = new Date() } = {}) {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');

  transaction(db, () => {
    // Версия схемы хранится в самом файле, поэтому повторный запуск данные не трогает.
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    if (version === SCHEMA_VERSION) return;
    if (version !== 0) throw new Error(`Неизвестная версия базы ${version}: ${file}`);
    db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
    const addHall = db.prepare('INSERT INTO halls (id, name, capacity) VALUES (?, ?, ?)');
    for (const hall of HALLS) addHall.run(hall.id, hall.name, hall.capacity);
    if (seed) seedDay(db, now);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  });
  return db;
}
