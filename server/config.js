// Параметры кассы задаются один раз здесь. Клиент получает их через GET /api/config.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = Object.freeze({
  /** M: техническая пауза между показами в одном зале, минуты */
  pauseMinutes: 15,
  /** N: сколько билетов можно выдать на одно ФИО в рамках одного сеанса */
  maxTicketsPerPerson: 8,
  /** Местное время кинотеатра. Не зависит от часового пояса браузера и сервера */
  timeZone: 'Europe/Moscow',
  maxDurationMinutes: 24 * 60,
  maxTextLength: 160,
});

export const HALLS = Object.freeze([
  { id: 'hall-1', name: 'Зал 1', capacity: 120 },
  { id: 'hall-2', name: 'Зал 2', capacity: 80 },
  { id: 'hall-3', name: 'Зал 3', capacity: 40 },
]);

export const DEFAULT_DB_PATH = path.join(ROOT, 'data', 'cinema.db');
