// REST-like API и раздача клиента с одного адреса.
import path from 'node:path';
import express from 'express';
import { config, ROOT } from './config.js';
import { ApiError, invalid } from './errors.js';
import { createStore } from './store.js';
import * as check from './validate.js';
import { fromWall } from '../shared/time.js';

function sessionInput(body, { partial, currentId }) {
  check.objectBody(body);
  check.rejectId(body, currentId);
  const input = {};
  const read = (field, parse) => {
    if (!partial || body[field] !== undefined) input[field] = parse(body[field]);
  };
  read('filmTitle', check.filmTitle);
  read('startsAt', check.startsAt);
  read('durationMinutes', check.durationMinutes);
  read('hallId', (value) => check.id(value, 'hallId', 'Выберите зал из списка.'));
  return input;
}

function bookingInput(body, { partial, currentId }) {
  check.objectBody(body);
  check.rejectId(body, currentId);
  if (body.sessionId !== undefined) {
    throw invalid('sessionId', 'Сеанс брони меняется только переносом.');
  }
  const input = { confirmMerge: body.confirmMerge === true };
  if (!partial || body.fullName !== undefined) input.fullName = check.fullName(body.fullName);
  if (!partial || body.tickets !== undefined) input.tickets = check.ticketCount(body.tickets);
  return input;
}

export function createApp(db) {
  const store = createStore(db);
  const app = express();
  app.disable('x-powered-by');

  const api = express.Router();
  api.use(express.json({ limit: '20kb' }));
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  api.get('/config', (req, res) => {
    const { pauseMinutes, maxTicketsPerPerson, timeZone, maxTextLength } = config;
    res.json({ pauseMinutes, maxTicketsPerPerson, timeZone, maxTextLength });
  });
  api.get('/halls', (req, res) => res.json(store.listHalls()));
  api.get('/films', (req, res) => res.json(store.listFilms()));

  api.get('/sessions', (req, res) => {
    const { date, hallId } = req.query;
    if (date !== undefined && !fromWall(date, '00:00', config.timeZone)) {
      throw invalid('date', 'Дата должна быть в виде ГГГГ-ММ-ДД.');
    }
    res.json(store.listSessions({ day: date, hallId }));
  });
  api.post('/sessions', (req, res) => {
    const session = store.createSession(sessionInput(req.body, { partial: false }));
    res.status(201).location(`/api/sessions/${session.id}`).json(session);
  });
  api.get('/sessions/:id', (req, res) => res.json(store.getSession(req.params.id)));
  api.patch('/sessions/:id', (req, res) => {
    const { id } = req.params;
    res.json(store.updateSession(id, sessionInput(req.body, { partial: true, currentId: id })));
  });
  api.delete('/sessions/:id', (req, res) => {
    const confirmed = req.query.confirmBookings ?? '0';
    if (!/^\d{1,6}$/.test(confirmed)) throw invalid('confirmBookings', 'Укажите число броней.');
    res.json(store.deleteSession(req.params.id, Number(confirmed)));
  });

  api.get('/sessions/:id/bookings', (req, res) => res.json(store.listBookings(req.params.id)));
  api.post('/sessions/:id/bookings', (req, res) => {
    const result = store.addBooking(req.params.id, bookingInput(req.body, { partial: false }));
    res.status(result.merged ? 200 : 201).json(result);
  });
  api.patch('/bookings/:id', (req, res) => {
    const { id } = req.params;
    res.json(store.updateBooking(id, bookingInput(req.body, { partial: true, currentId: id })));
  });
  api.delete('/bookings/:id', (req, res) => res.json(store.deleteBooking(req.params.id)));
  api.get('/bookings/:id/transfer-options', (req, res) => res.json(store.transferOptions(req.params.id)));
  api.post('/bookings/:id/transfer', (req, res) => {
    const body = check.objectBody(req.body);
    check.rejectId(body, req.params.id);
    res.json(store.transferBooking(req.params.id, {
      sessionId: check.id(body.sessionId, 'sessionId', 'Выберите сеанс.'),
      confirmMerge: body.confirmMerge === true,
    }));
  });

  api.use((req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Такого адреса в API нет.' } });
  });
  // Express отличает обработчик ошибок по четырём аргументам.
  api.use((error, req, res, _next) => {
    if (error instanceof ApiError) {
      const { status, code, message, field, details } = error;
      return res.status(status).json({ error: { code, message, field, details } });
    }
    if (error.type?.startsWith('entity.') || error.type?.startsWith('encoding.')) {
      return res.status(400).json({ error: { code: 'INVALID', message: 'Тело запроса не удалось прочитать как JSON.' } });
    }
    console.error(error);
    return res.status(500).json({ error: { code: 'INTERNAL', message: 'Сервер не смог выполнить запрос. Данные не изменены.' } });
  });

  app.use('/api', api);
  app.use('/shared', express.static(path.join(ROOT, 'shared')));
  app.use(express.static(path.join(ROOT, 'public')));
  return app;
}
