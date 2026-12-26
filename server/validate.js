// Разбор тела запроса. Сервер не полагается на проверки в браузере.
import { config } from './config.js';
import { ApiError, invalid } from './errors.js';
import { cleanText } from '../shared/text.js';

const ISO = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d(?::00(?:\.0{1,3})?)?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;

export function objectBody(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'INVALID', 'Ожидается JSON-объект.');
  }
  return body;
}

/** ID назначает сервер. Чужое значение в теле запроса отклоняем целиком */
export function rejectId(body, currentId) {
  if (body.id !== undefined && body.id !== currentId) {
    throw new ApiError(400, 'ID_READONLY', 'ID назначает сервер, изменить его нельзя.', { field: 'id' });
  }
}

function text(value, field, emptyMessage) {
  if (typeof value !== 'string' || !cleanText(value)) throw invalid(field, emptyMessage);
  const clean = cleanText(value);
  if (clean.length > config.maxTextLength) {
    throw invalid(field, `Не больше ${config.maxTextLength} символов.`);
  }
  return clean;
}

export const filmTitle = (value) => text(value, 'filmTitle', 'Укажите название фильма.');
export const fullName = (value) => text(value, 'fullName', 'Укажите ФИО.');

export function ticketCount(value) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw invalid('tickets', 'Количество билетов должно быть целым числом от 1.');
  }
  return value;
}

export function startsAt(value) {
  const match = typeof value === 'string' ? ISO.exec(value) : null;
  const [, y, m, d] = match?.map(Number) ?? [];
  const realDay = match && new Date(Date.UTC(y, m - 1, d)).getUTCDate() === d && m >= 1 && m <= 12;
  const date = realDay ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) {
    throw invalid('startsAt', 'Укажите дату и время начала.');
  }
  return date;
}

export function durationMinutes(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > config.maxDurationMinutes) {
    throw invalid('durationMinutes', 'Длительность должна быть от 1 минуты до 24 часов.');
  }
  return value;
}

export function id(value, field, message) {
  if (typeof value !== 'string' || !value) throw invalid(field, message);
  return value;
}
