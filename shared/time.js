// Перевод между местным временем кинотеатра и объектом Date.
// Файл общий: его импортирует сервер и загружает браузер.

const formatters = new Map();

function formatter(timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }));
  }
  return formatters.get(timeZone);
}

const pad = (n, size = 2) => String(n).padStart(size, '0');

export function wallParts(date, timeZone) {
  const parts = {};
  for (const { type, value } of formatter(timeZone).formatToParts(date)) parts[type] = Number(value);
  return parts;
}

/** Date → '2026-12-27' по местному времени кинотеатра */
export function dayKey(date, timeZone) {
  const p = wallParts(date, timeZone);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** Date → '18:00' по местному времени кинотеатра */
export function timeText(date, timeZone) {
  const p = wallParts(date, timeZone);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** На сколько минут местное время опережает UTC в этот момент */
export function offsetMinutes(date, timeZone) {
  const p = wallParts(date, timeZone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((wall - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

/** '2026-12-27' + '18:00' → Date. Для несуществующей даты или времени вернёт null */
export function fromWall(day, time, timeZone) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? '');
  const t = /^(\d{1,2}):(\d{2})$/.exec(time ?? '');
  if (!d || !t || Number(t[1]) > 23 || Number(t[2]) > 59) return null;
  const wall = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]));
  let date = new Date(wall - offsetMinutes(new Date(wall), timeZone) * 60000);
  date = new Date(wall - offsetMinutes(date, timeZone) * 60000);
  const same = dayKey(date, timeZone) === day && timeText(date, timeZone) === `${pad(t[1])}:${t[2]}`;
  return same ? date : null;
}

/** Date → '2026-12-27T18:00:00+03:00' */
export function toZonedIso(date, timeZone) {
  const p = wallParts(date, timeZone);
  const offset = offsetMinutes(date, timeZone);
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`
    + `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** Сдвиг календарной даты на n суток */
export function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
