// Общие правила для строк и числительных: сервер и браузер сравнивают и склоняют одинаково.

/** Убирает крайние и повторные пробелы, регистр оставляет как ввели */
export const cleanText = (value) => value.normalize('NFC').replace(/\s+/gu, ' ').trim();

/** Ключ сравнения: те же слова в другом регистре считаются совпадением */
export const textKey = (value) => cleanText(value).toLocaleLowerCase('ru');

export function plural(n, one, few, many) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export const tickets = (n) => `${n} ${plural(n, 'билет', 'билета', 'билетов')}`;
export const seats = (n) => `${n} ${plural(n, 'место', 'места', 'мест')}`;
export const bookingsCount = (n) => `${n} ${plural(n, 'бронь', 'брони', 'броней')}`;
export const minutes = (n) => `${n} ${plural(n, 'минута', 'минуты', 'минут')}`;

export function duration(total) {
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m} мин`;
  return m ? `${h} ч ${String(m).padStart(2, '0')} мин` : `${h} ч 00 мин`;
}

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа',
  'сентября', 'октября', 'ноября', 'декабря'];

/** '2026-12-27' → '27 декабря' */
export function dayLong(day) {
  const [, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}
