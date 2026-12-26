// Проверки API на настоящем файле SQLite. Для каждого отказа сравниваем строки базы до и после.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { startServer } from './helpers.js';
import { ROOT } from '../server/config.js';

const FILM = 'Проходя МиМАПР';
const iso = (time, day = '2026-12-27') => `${day}T${time}:00+03:00`;

let api;
before(async () => { api = await startServer(); });
after(async () => { await api.stop(); });
beforeEach(() => { api.db.exec('DELETE FROM bookings; DELETE FROM sessions;'); });

async function session(time, extra = {}) {
  const { day, ...rest } = extra;
  const result = await api.post('/sessions', {
    filmTitle: FILM, startsAt: iso(time, day), durationMinutes: 120, hallId: 'hall-1', ...rest,
  });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body;
}

async function booking(sessionId, fullName, tickets) {
  const result = await api.post(`/sessions/${sessionId}/bookings`, { fullName, tickets });
  assert.ok(result.status < 300, JSON.stringify(result.body));
  return result.body.booking;
}

/** Занимает на сеансе ровно count мест разными людьми */
async function occupy(sessionId, count) {
  for (let left = count, i = 1; left > 0; left -= 8, i += 1) {
    await booking(sessionId, `Зритель ${i}`, Math.min(left, 8));
  }
}

async function refused(request, status, code, message) {
  const snapshot = api.snapshot();
  const result = await request();
  assert.equal(result.status, status, JSON.stringify(result.body));
  assert.equal(result.body.error.code, code);
  if (message) assert.match(result.body.error.message, message);
  assert.deepEqual(api.snapshot(), snapshot, 'после отказа база изменилась');
  return result.body.error;
}

const free = async (id) => (await api.get(`/sessions/${id}`)).body.freeSeats;

describe('расписание', () => {
  test('18:00–20:00: 20:14 отклонён, 20:15 разрешён', async () => {
    await session('18:00');
    const error = await refused(() => api.post('/sessions', {
      filmTitle: 'Другой', startsAt: iso('20:14'), durationMinutes: 60, hallId: 'hall-1',
    }), 409, 'SCHEDULE_CONFLICT', /Зал 1 занят: «Проходя МиМАПР», 18:00–20:00.*20:15/);
    assert.deepEqual(error.details.allowedStarts, [iso('16:45'), iso('20:15')]);
    await session('20:15');
  });

  test('то же правило при вставке более раннего показа', async () => {
    await session('18:00');
    await refused(() => api.post('/sessions', {
      filmTitle: FILM, startsAt: iso('15:46'), durationMinutes: 120, hallId: 'hall-1',
    }), 409, 'SCHEDULE_CONFLICT', /15:45/);
    await session('15:45');
  });

  test('переход через полночь: 23:30–01:00, затем 01:14 и 01:15', async () => {
    await session('23:30', { durationMinutes: 90 });
    await refused(() => api.post('/sessions', {
      filmTitle: FILM, startsAt: iso('01:14', '2026-12-28'), durationMinutes: 60, hallId: 'hall-1',
    }), 409, 'SCHEDULE_CONFLICT', /01:15/);
    const next = await session('01:15', { day: '2026-12-28', durationMinutes: 60 });
    assert.equal(next.startsAt, iso('01:15', '2026-12-28'));
  });

  test('другой зал в то же время разрешён', async () => {
    await session('18:00');
    await session('18:00', { hallId: 'hall-2' });
  });

  test('сохранение без изменений, увеличение длительности до конфликта, маленький зал', async () => {
    const first = await session('18:00');
    await session('20:15');
    const { filmTitle, startsAt, durationMinutes, hallId } = first;
    const same = await api.patch(`/sessions/${first.id}`, { filmTitle, startsAt, durationMinutes, hallId });
    assert.equal(same.status, 200);
    assert.deepEqual(same.body, first);
    await refused(() => api.patch(`/sessions/${first.id}`, { durationMinutes: 121 }), 409, 'SCHEDULE_CONFLICT', /20:15/);
    await occupy(first.id, 41);
    await refused(() => api.patch(`/sessions/${first.id}`, { hallId: 'hall-3' }), 409, 'NOT_ENOUGH_SEATS', /Зал 3 вмещает 40/);
    assert.equal((await api.patch(`/sessions/${first.id}`, { hallId: 'hall-2' })).body.freeSeats, 39);
  });

  test('меняются все поля, а ID подменить нельзя', async () => {
    const first = await session('18:00');
    const changed = await api.patch(`/sessions/${first.id}`, {
      filmTitle: '  Новый   фильм ', startsAt: iso('10:05', '2026-12-29'), durationMinutes: 75, hallId: 'hall-2',
    });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.id, first.id);
    assert.equal(changed.body.filmTitle, 'Новый фильм');
    assert.equal(changed.body.endsAt, iso('11:20', '2026-12-29'));
    await refused(() => api.patch(`/sessions/${first.id}`, { id: 'S-CHUZHOY' }), 400, 'ID_READONLY');
    await refused(() => api.post('/sessions', {
      id: 'S-SVOY', filmTitle: FILM, startsAt: iso('12:00'), durationMinutes: 60, hallId: 'hall-1',
    }), 400, 'ID_READONLY');
    assert.throws(() => api.db.exec(`UPDATE sessions SET id = 'S-1' WHERE id = '${first.id}'`), /менять нельзя/);
  });

  test('неверные поля сеанса не сохраняются', async () => {
    const good = { filmTitle: FILM, startsAt: iso('12:00'), durationMinutes: 60, hallId: 'hall-1' };
    for (const [field, value] of [
      ['filmTitle', '   '], ['filmTitle', 5], ['startsAt', '2026-02-30T10:00:00+03:00'], ['startsAt', '2026-12-27T10:00'],
      ['startsAt', 'завтра'], ['durationMinutes', 0], ['durationMinutes', 90.5], ['durationMinutes', '90'], ['hallId', 'hall-9'],
    ]) {
      const error = await refused(() => api.post('/sessions', { ...good, [field]: value }), 400, 'INVALID');
      assert.equal(error.field, field);
    }
  });
});

describe('брони', () => {
  test('3 + 5 на одно ФИО дают одну запись на 8, девятый билет отклонён', async () => {
    const show = await session('18:00');
    const first = await booking(show.id, 'Бурков Павел Викторович', 3);
    const second = await booking(show.id, '  бурков   ПАВЕЛ викторович ', 5);
    assert.deepEqual(second, { ...first, tickets: 8 });
    await refused(() => api.post(`/sessions/${show.id}/bookings`, { fullName: 'Бурков Павел Викторович', tickets: 1 }),
      409, 'TICKET_LIMIT', /Уже забронировано 8 билетов/);
    assert.equal((await api.get(`/sessions/${show.id}/bookings`)).body.length, 1);
    assert.equal(await free(show.id), 112);
  });

  test('сообщение о лимите называет, сколько ещё можно', async () => {
    const show = await session('18:00');
    await booking(show.id, 'Бурков Павел Викторович', 3);
    const error = await refused(() => api.post(`/sessions/${show.id}/bookings`, { fullName: 'Бурков Павел Викторович', tickets: 6 }),
      409, 'TICKET_LIMIT');
    assert.equal(error.message, 'Уже забронировано 3 билета. Можно добавить ещё 5.');
  });

  test('неверное количество, пустое ФИО и чужой ID отклонены', async () => {
    const show = await session('18:00');
    const saved = await booking(show.id, 'Бурков Павел Викторович', 2);
    const add = (body) => () => api.post(`/sessions/${show.id}/bookings`, body);
    for (const tickets of [0, -1, 1.5, '2', null]) {
      await refused(add({ fullName: 'Иванов Иван', tickets }), 400, 'INVALID', /целым числом от 1/);
      await refused(() => api.patch(`/bookings/${saved.id}`, { tickets }), 400, 'INVALID');
    }
    await refused(add({ fullName: '   ', tickets: 1 }), 400, 'INVALID', /ФИО/);
    await refused(add({ tickets: 1 }), 400, 'INVALID', /ФИО/);
    await refused(add({ id: 'B-1', fullName: 'Иванов Иван', tickets: 1 }), 400, 'ID_READONLY');
    await refused(() => api.patch(`/bookings/${saved.id}`, { id: 'B-1', tickets: 3 }), 400, 'ID_READONLY');
    await refused(() => api.patch(`/bookings/${saved.id}`, { sessionId: 'S-1' }), 400, 'INVALID', /переносом/);
  });

  test('осталось 2 места: 3 отклонены, 2 заполняют зал ровно', async () => {
    const show = await session('21:15', { hallId: 'hall-3' });
    await occupy(show.id, 38);
    await refused(() => api.post(`/sessions/${show.id}/bookings`, { fullName: 'Бурков Павел Викторович', tickets: 3 }),
      409, 'NOT_ENOUGH_SEATS', /осталось 2 места/);
    await booking(show.id, 'Бурков Павел Викторович', 2);
    assert.equal(await free(show.id), 0);
    await refused(() => api.post(`/sessions/${show.id}/bookings`, { fullName: 'Иванов Иван', tickets: 1 }),
      409, 'NOT_ENOUGH_SEATS', /мест не осталось/);
  });

  test('редактирование заменяет количество и не считает старую версию дважды', async () => {
    const show = await session('21:15', { hallId: 'hall-3' });
    await occupy(show.id, 32);
    const own = await booking(show.id, 'Бурков Павел Викторович', 6);
    const edited = await api.patch(`/bookings/${own.id}`, { tickets: 8 });
    assert.equal(edited.status, 200);
    assert.deepEqual(edited.body.booking, { ...own, tickets: 8 });
    assert.equal(await free(show.id), 0);
    await refused(() => api.patch(`/bookings/${own.id}`, { tickets: 9 }), 409, 'TICKET_LIMIT');
    const renamed = await api.patch(`/bookings/${own.id}`, { fullName: 'Буркова Полина Викторовна', tickets: 1 });
    assert.deepEqual(renamed.body.booking, { ...own, fullName: 'Буркова Полина Викторовна', tickets: 1 });
  });

  test('смена ФИО на записанное: предупреждение, затем объединение с ID целевой записи', async () => {
    const show = await session('18:00');
    const target = await booking(show.id, 'Ким Артём Сергеевич', 4);
    const other = await booking(show.id, 'Ким Артем', 3);
    const rename = { fullName: 'ким артём сергеевич' };
    await refused(() => api.patch(`/bookings/${other.id}`, rename), 409, 'MERGE_REQUIRED', /станет 7 билетов/);
    await refused(() => api.patch(`/bookings/${other.id}`, { ...rename, tickets: 5, confirmMerge: true }), 409, 'TICKET_LIMIT');
    const merged = await api.patch(`/bookings/${other.id}`, { ...rename, confirmMerge: true });
    assert.deepEqual(merged.body.booking, { ...target, tickets: 7 });
    assert.deepEqual((await api.get(`/sessions/${show.id}/bookings`)).body, [{ ...target, tickets: 7 }]);
  });
});

describe('перенос', () => {
  test('другой фильм, нехватка мест и превышение лимита: три отказа без потери брони', async () => {
    const from = await session('20:30');
    const full = await session('21:15', { hallId: 'hall-3' });
    const alien = await session('18:30', { hallId: 'hall-2', filmTitle: 'Восстание ЭВМ' });
    const busy = await session('10:00', { hallId: 'hall-2' });
    await occupy(full.id, 38);
    await booking(busy.id, 'Бурков Павел Викторович', 5);
    const own = await booking(from.id, 'Бурков Павел Викторович', 4);
    const move = (sessionId) => () => api.post(`/bookings/${own.id}/transfer`, { sessionId, confirmMerge: true });
    await refused(move(alien.id), 409, 'DIFFERENT_FILM', /только на другой сеанс фильма «Проходя МиМАПР»/);
    const seatsError = await refused(move(full.id), 409, 'NOT_ENOUGH_SEATS');
    assert.equal(seatsError.message, 'На сеанс в 21:15 осталось 2 места. Для переноса нужно 4.');
    await refused(move(busy.id), 409, 'TICKET_LIMIT', /получится 9/);
    await refused(move(from.id), 409, 'SAME_SESSION');
    await refused(move('S-NET'), 404, 'NOT_FOUND');
    assert.deepEqual((await api.get(`/sessions/${from.id}/bookings`)).body, [own]);
    const options = (await api.get(`/bookings/${own.id}/transfer-options`)).body.map((option) => option.session.id);
    assert.deepEqual(options, [busy.id, full.id], 'в списке только другие сеансы того же фильма');
  });

  test('без объединения ID сохраняется, с объединением остаётся ID целевой записи', async () => {
    const from = await session('20:30');
    const to = await session('18:00', { filmTitle: ' проходя  мимапр ' });
    const own = await booking(from.id, 'Бурков Павел Викторович', 4);
    const moved = await api.post(`/bookings/${own.id}/transfer`, { sessionId: to.id });
    assert.equal(moved.status, 200);
    assert.deepEqual(moved.body.booking, { ...own, sessionId: to.id });
    assert.equal(moved.body.from.freeSeats, 120);
    assert.equal(moved.body.to.freeSeats, 116);

    const second = await booking(from.id, 'бурков павел викторович', 2);
    await refused(() => api.post(`/bookings/${second.id}/transfer`, { sessionId: to.id }), 409, 'MERGE_REQUIRED', /станет 6 билетов/);
    const merged = await api.post(`/bookings/${second.id}/transfer`, { sessionId: to.id, confirmMerge: true });
    assert.deepEqual(merged.body.booking, { ...own, sessionId: to.id, tickets: 6 });
    assert.deepEqual((await api.get(`/sessions/${from.id}/bookings`)).body, []);
    assert.equal(await free(from.id), 120);
    assert.equal(await free(to.id), 114);
  });
});

describe('удаление и целостность', () => {
  test('удаление брони и сеанса с подтверждением числа броней', async () => {
    const show = await session('18:00');
    const first = await booking(show.id, 'Волкова Елена Игоревна', 3);
    await booking(show.id, 'Ким Артём Сергеевич', 4);
    await booking(show.id, 'Соколова Анна Олеговна', 2);
    assert.equal((await api.del(`/bookings/${first.id}`)).body.session.freeSeats, 114);
    const error = await refused(() => api.del(`/sessions/${show.id}`), 409, 'CONFIRM_BOOKINGS', /2 брони/);
    assert.deepEqual(error.details, { bookingCount: 2, bookedTickets: 6 });
    await refused(() => api.del(`/sessions/${show.id}?confirmBookings=1`), 409, 'CONFIRM_BOOKINGS');
    assert.equal((await api.del(`/sessions/${show.id}?confirmBookings=2`)).status, 200);
    assert.deepEqual(api.snapshot(), { sessions: [], bookings: [] });
    assert.deepEqual(api.integrity(), { foreignKeys: [], check: 'ok' });
    assert.equal((await api.del(`/sessions/${show.id}`)).status, 404);
  });

  test('внешний ключ не даёт осиротить брони прямым удалением', async () => {
    const show = await session('18:00');
    await booking(show.id, 'Ким Артём Сергеевич', 4);
    assert.throws(() => api.db.exec('DELETE FROM sessions'), /FOREIGN KEY/);
  });

  test('неверный JSON и неизвестный адрес', async () => {
    const response = await fetch(`${api.url}/api/sessions`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{',
    });
    assert.equal(response.status, 400);
    assert.equal((await api.post('/sessions', [])).status, 400);
    assert.equal((await api.get('/net')).status, 404);
  });
});

describe('процессы', () => {
  /** Настоящий сервер отдельным процессом, как при npm start */
  async function spawnServer(dbFile) {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'server/index.js')],
      { env: { ...process.env, DB_PATH: dbFile, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] });
    await once(child.stdout, 'data');
    return {
      url: `http://localhost:${port}/api`,
      async stop() { const exit = once(child, 'exit'); child.kill('SIGTERM'); await exit; },
    };
  }
  const post = (url, body) => fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });

  test('два сервера на одном файле: последнее место достаётся одному запросу', async () => {
    const show = await session('18:00', { hallId: 'hall-3' });
    const servers = await Promise.all([spawnServer(api.dbFile), spawnServer(api.dbFile)]);
    try {
      await occupy(show.id, 39);
      for (let round = 0; round < 10; round += 1) {
        const statuses = (await Promise.all(servers.map((server, i) => post(
          `${server.url}/sessions/${show.id}/bookings`, { fullName: `Последний ${i}`, tickets: 1 },
        )))).map((response) => response.status).sort();
        assert.deepEqual(statuses, [201, 409]);
        assert.equal(await free(show.id), 0);
        api.db.exec("DELETE FROM bookings WHERE full_name LIKE 'Последний%'");
      }
    } finally {
      await Promise.all(servers.map((server) => server.stop()));
    }
  });

  test('данные переживают перезапуск, начальный день добавляется один раз', async () => {
    const seeded = await startServer({ seed: true });
    const { dbFile } = seeded;
    try {
      const list = (await seeded.get('/sessions')).body;
      assert.deepEqual(list.map((s) => s.freeSeats), [54, 12, 111, 38, 16, 2]);
      assert.ok(!seeded.snapshot().bookings.some((b) => b.full_name === 'Бурков Павел Викторович'));
      await seeded.del(`/sessions/${list[0].id}?confirmBookings=${list[0].bookingCount}`);
      const saved = seeded.snapshot();
      const again = await spawnServer(dbFile);
      const after = await (await fetch(`${again.url}/sessions`)).json();
      await again.stop();
      assert.equal(after.length, 5);
      assert.deepEqual(seeded.snapshot(), saved);
      assert.deepEqual(seeded.integrity(), { foreignKeys: [], check: 'ok' });
    } finally {
      await seeded.stop();
    }
  });
});
