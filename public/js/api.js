export class RequestError extends Error {
  constructor(message, { code = 'NETWORK', field, details } = {}) {
    super(message);
    Object.assign(this, { code, field, details });
  }
}

async function request(method, path, body) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new RequestError('Нет связи с сервером кассы. Проверьте, что он запущен, и повторите.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new RequestError(data?.error?.message ?? 'Сервер ответил с ошибкой. Повторите запрос.', data?.error);
  }
  return data;
}

const e = encodeURIComponent;
export const api = {
  config: () => request('GET', '/config'),
  halls: () => request('GET', '/halls'),
  films: () => request('GET', '/films'),
  sessions: (date) => request('GET', `/sessions?date=${e(date)}`),
  session: (id) => request('GET', `/sessions/${e(id)}`),
  createSession: (data) => request('POST', '/sessions', data),
  updateSession: (id, data) => request('PATCH', `/sessions/${e(id)}`, data),
  deleteSession: (id, bookings) => request('DELETE', `/sessions/${e(id)}?confirmBookings=${bookings}`),
  bookings: (sessionId) => request('GET', `/sessions/${e(sessionId)}/bookings`),
  addBooking: (sessionId, data) => request('POST', `/sessions/${e(sessionId)}/bookings`, data),
  updateBooking: (id, data) => request('PATCH', `/bookings/${e(id)}`, data),
  deleteBooking: (id) => request('DELETE', `/bookings/${e(id)}`),
  transferOptions: (id) => request('GET', `/bookings/${e(id)}/transfer-options`),
  transfer: (id, data) => request('POST', `/bookings/${e(id)}/transfer`, data),
};
