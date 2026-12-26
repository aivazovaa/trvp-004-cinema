// Сеансы и брони: правила задания и запросы к SQLite.
// Каждое изменение проверяет условия и пишет данные внутри одной транзакции.
import { config } from './config.js';
import { newId, transaction } from './db.js';
import { ApiError, notFound } from './errors.js';
import { filmImages } from './films.js';
import { findConflict } from './schedule.js';
import { addDays, dayKey, fromWall, timeText, toZonedIso } from '../shared/time.js';
import { bookingsCount, cleanText, dayLong, minutes, plural, seats, textKey, tickets } from '../shared/text.js';

const MINUTE = 60_000;
const N = config.maxTicketsPerPerson;
const at = (date) => timeText(date, config.timeZone);

const SESSION_SQL = `
  SELECT s.id, s.film_title, s.film_key, s.starts_at, s.duration_minutes, s.hall_id,
         h.name AS hall_name, h.capacity,
         COALESCE(SUM(b.tickets), 0) AS booked, COUNT(b.id) AS booking_count
  FROM sessions s
  JOIN halls h ON h.id = s.hall_id
  LEFT JOIN bookings b ON b.session_id = s.id`;

function toSession(row) {
  const start = new Date(row.starts_at);
  const end = new Date(start.getTime() + row.duration_minutes * MINUTE);
  return {
    id: row.id,
    filmTitle: row.film_title,
    startsAt: row.starts_at,
    endsAt: toZonedIso(end, config.timeZone),
    durationMinutes: row.duration_minutes,
    hallId: row.hall_id,
    hallName: row.hall_name,
    capacity: row.capacity,
    bookedTickets: row.booked,
    freeSeats: row.capacity - row.booked,
    bookingCount: row.booking_count,
    images: filmImages(row.film_key),
  };
}

const toBooking = (row) => ({
  id: row.id, sessionId: row.session_id, fullName: row.full_name, tickets: row.tickets,
});

export function createStore(db) {
  const sql = {
    halls: db.prepare('SELECT id, name, capacity FROM halls ORDER BY name'),
    hall: db.prepare('SELECT id, name, capacity FROM halls WHERE id = ?'),
    session: db.prepare(`${SESSION_SQL} WHERE s.id = ? GROUP BY s.id`),
    sessions: db.prepare(`${SESSION_SQL} GROUP BY s.id ORDER BY unixepoch(s.starts_at), h.name`),
    sessionsBetween: db.prepare(`${SESSION_SQL}
      WHERE unixepoch(s.starts_at) >= ? AND unixepoch(s.starts_at) < ?
      GROUP BY s.id ORDER BY unixepoch(s.starts_at), h.name`),
    sameFilm: db.prepare(`${SESSION_SQL} WHERE s.film_key = ? AND s.id <> ?
      GROUP BY s.id ORDER BY unixepoch(s.starts_at), h.name`),
    hallShows: db.prepare(`SELECT id, film_title, starts_at, duration_minutes FROM sessions
      WHERE hall_id = ? AND id <> ? AND unixepoch(starts_at) BETWEEN ? AND ?`),
    films: db.prepare(`SELECT film_title, film_key, duration_minutes FROM sessions
      ORDER BY unixepoch(starts_at) DESC`),
    addSession: db.prepare(`INSERT INTO sessions
      (id, film_title, starts_at, duration_minutes, hall_id, film_key) VALUES (?, ?, ?, ?, ?, ?)`),
    updateSession: db.prepare(`UPDATE sessions
      SET film_title = ?, starts_at = ?, duration_minutes = ?, hall_id = ?, film_key = ? WHERE id = ?`),
    deleteSession: db.prepare('DELETE FROM sessions WHERE id = ?'),
    booking: db.prepare('SELECT * FROM bookings WHERE id = ?'),
    bookingByName: db.prepare('SELECT * FROM bookings WHERE session_id = ? AND full_name_key = ?'),
    bookings: db.prepare('SELECT * FROM bookings WHERE session_id = ?'),
    addBooking: db.prepare(`INSERT INTO bookings
      (id, session_id, full_name, tickets, full_name_key) VALUES (?, ?, ?, ?, ?)`),
    setTickets: db.prepare('UPDATE bookings SET tickets = ? WHERE id = ?'),
    updateBooking: db.prepare('UPDATE bookings SET full_name = ?, tickets = ?, full_name_key = ? WHERE id = ?'),
    moveBooking: db.prepare('UPDATE bookings SET session_id = ? WHERE id = ?'),
    deleteBooking: db.prepare('DELETE FROM bookings WHERE id = ?'),
    deleteSessionBookings: db.prepare('DELETE FROM bookings WHERE session_id = ?'),
  };

  const change = (action) => transaction(db, action);

  function requireSession(id) {
    const row = sql.session.get(id);
    if (!row) throw notFound('Сеанс не найден. Возможно, его уже удалили.');
    return { ...toSession(row), filmKey: row.film_key, start: new Date(row.starts_at) };
  }

  function requireBooking(id) {
    const row = sql.booking.get(id);
    if (!row) throw notFound('Бронь не найдена. Возможно, её уже удалили.');
    return row;
  }

  const publicSession = (id) => toSession(sql.session.get(id));

  // --- Сеансы ---

  function checkSchedule({ start, durationMinutes, hall, exceptId = '' }) {
    // Показ длится не дольше суток, поэтому трёх дней в обе стороны хватает и для подсказки времени.
    const from = Math.floor(start.getTime() / 1000);
    const shows = sql.hallShows.all(hall.id, exceptId, from - 3 * 86400, from + 3 * 86400)
      .map((row) => ({ id: row.id, title: row.film_title, start: new Date(row.starts_at), durationMinutes: row.duration_minutes }));
    const conflict = findConflict(shows, start, durationMinutes, config.pauseMinutes);
    if (!conflict) return;

    const day = dayKey(start, config.timeZone);
    const withDay = (date) => {
      const other = dayKey(date, config.timeZone);
      return other === day ? at(date) : `${dayLong(other)} в ${at(date)}`;
    };
    const { show } = conflict;
    const showEnd = new Date(show.start.getTime() + show.durationMinutes * MINUTE);
    const allowed = [conflict.before, conflict.after].filter(Boolean);
    throw new ApiError(409, 'SCHEDULE_CONFLICT',
      `${hall.name} занят: «${show.title}», ${withDay(show.start)}–${at(showEnd)}. `
      + `Между показами нужна пауза ${minutes(config.pauseMinutes)}. `
      + `Ближайшее допустимое начало: ${allowed.map(withDay).join(' или ')}.`, {
        field: 'startsAt',
        details: {
          hallName: hall.name,
          sessionId: show.id,
          filmTitle: show.title,
          allowedStarts: allowed.map((date) => toZonedIso(date, config.timeZone)),
        },
      });
  }

  function requireHall(id) {
    const hall = sql.hall.get(id);
    if (!hall) throw new ApiError(400, 'INVALID', 'Выберите зал из списка.', { field: 'hallId' });
    return hall;
  }

  function listSessions({ day, hallId } = {}) {
    let rows;
    if (day) {
      const from = fromWall(day, '00:00', config.timeZone);
      const to = fromWall(addDays(day, 1), '00:00', config.timeZone);
      rows = sql.sessionsBetween.all(from.getTime() / 1000, to.getTime() / 1000);
    } else {
      rows = sql.sessions.all();
    }
    return rows.map(toSession).filter((session) => !hallId || session.hallId === hallId);
  }

  function createSession({ filmTitle, startsAt, durationMinutes, hallId }) {
    return change(() => {
      const hall = requireHall(hallId);
      checkSchedule({ start: startsAt, durationMinutes, hall });
      const id = newId('S');
      sql.addSession.run(id, filmTitle, toZonedIso(startsAt, config.timeZone), durationMinutes, hall.id, textKey(filmTitle));
      return publicSession(id);
    });
  }

  function updateSession(id, patch) {
    return change(() => {
      const current = requireSession(id);
      const next = {
        filmTitle: patch.filmTitle ?? current.filmTitle,
        start: patch.startsAt ?? current.start,
        durationMinutes: patch.durationMinutes ?? current.durationMinutes,
      };
      const hall = requireHall(patch.hallId ?? current.hallId);
      if (current.bookedTickets > hall.capacity) {
        throw new ApiError(409, 'NOT_ENOUGH_SEATS',
          `${hall.name} вмещает ${hall.capacity}, а на сеанс уже забронировано ${tickets(current.bookedTickets)}. Выберите зал больше.`,
          { field: 'hallId' });
      }
      checkSchedule({ start: next.start, durationMinutes: next.durationMinutes, hall, exceptId: id });
      sql.updateSession.run(next.filmTitle, toZonedIso(next.start, config.timeZone), next.durationMinutes,
        hall.id, textKey(next.filmTitle), id);
      return publicSession(id);
    });
  }

  /** Удаление вместе с бронями требует, чтобы кассир подтвердил их точное число */
  function deleteSession(id, confirmedBookings = 0) {
    return change(() => {
      const session = requireSession(id);
      if (session.bookingCount !== confirmedBookings) {
        const n = session.bookingCount;
        throw new ApiError(409, 'CONFIRM_BOOKINGS', n
          ? `На сеансе ${bookingsCount(n)}. ${plural(n, 'Она удалится', 'Они удалятся', 'Они удалятся')} вместе с сеансом.`
          : 'Броней на сеансе больше нет. Проверьте и повторите удаление.',
        { details: { bookingCount: n, bookedTickets: session.bookedTickets } });
      }
      sql.deleteSessionBookings.run(id);
      sql.deleteSession.run(id);
      return { deletedBookings: session.bookingCount };
    });
  }

  function listFilms() {
    const films = new Map();
    for (const row of sql.films.all()) {
      if (!films.has(row.film_key)) {
        films.set(row.film_key, {
          title: row.film_title, durationMinutes: row.duration_minutes, images: filmImages(row.film_key),
        });
      }
    }
    return [...films.values()].sort((a, b) => a.title.localeCompare(b.title, 'ru'));
  }

  // --- Брони ---

  function limitError(message) {
    return new ApiError(409, 'TICKET_LIMIT', message, { field: 'tickets' });
  }

  function seatsError(session, needed, purpose) {
    const left = session.freeSeats;
    return new ApiError(409, 'NOT_ENOUGH_SEATS',
      left > 0
        ? `На сеанс в ${at(session.start)} осталось ${seats(left)}. ${purpose} нужно ${needed}.`
        : `На сеанс в ${at(session.start)} мест не осталось. ${purpose} нужно ${needed}.`,
      { field: 'tickets', details: { freeSeats: left, needed } });
  }

  function mergeRequired(target, added, total) {
    return new ApiError(409, 'MERGE_REQUIRED',
      `На этом сеансе уже есть бронь: ${target.full_name}, ${tickets(target.tickets)}. `
      + `Если продолжить, брони объединятся и станет ${tickets(total)}.`,
      { details: { bookingId: target.id, tickets: target.tickets, added, total } });
  }

  function listBookings(sessionId) {
    requireSession(sessionId);
    return sql.bookings.all(sessionId).map(toBooking)
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'ru'));
  }

  /** Повторная бронь того же человека прибавляет билеты к его записи, ID записи остаётся прежним */
  function addBooking(sessionId, { fullName, tickets: count }) {
    return change(() => {
      const session = requireSession(sessionId);
      const existing = sql.bookingByName.get(sessionId, textKey(fullName));
      const had = existing?.tickets ?? 0;
      const total = had + count;
      if (total > N) {
        if (!had) throw limitError(`В одни руки можно не больше ${N} билетов.`);
        const left = N - had;
        throw limitError(left > 0
          ? `Уже ${plural(had, 'забронирован', 'забронировано', 'забронировано')} ${tickets(had)}. Можно добавить ещё ${left}.`
          : `Уже забронировано ${tickets(had)}. Это максимум в одни руки.`);
      }
      if (count > session.freeSeats) throw seatsError(session, count, 'Для брони');
      if (existing) {
        sql.setTickets.run(total, existing.id);
      } else {
        sql.addBooking.run(newId('B'), sessionId, cleanText(fullName), count, textKey(fullName));
      }
      const saved = sql.bookingByName.get(sessionId, textKey(fullName));
      return { booking: toBooking(saved), merged: Boolean(existing), previousTickets: had, session: publicSession(sessionId) };
    });
  }

  /** Обычное редактирование заменяет количество. Смена ФИО на уже записанное объединяет брони */
  function updateBooking(id, { fullName, tickets: count, confirmMerge = false }) {
    return change(() => {
      const booking = requireBooking(id);
      const session = requireSession(booking.session_id);
      const name = fullName ?? booking.full_name;
      const next = count ?? booking.tickets;
      const same = sql.bookingByName.get(session.id, textKey(name));
      const target = same && same.id !== id ? same : null;
      const total = next + (target?.tickets ?? 0);
      if (total > N) {
        throw limitError(target
          ? `У ${target.full_name} на этом сеансе уже ${tickets(target.tickets)}. Вместе получится ${total}, а в одни руки можно не больше ${N}.`
          : `В одни руки можно не больше ${N} билетов.`);
      }
      // Билеты самой изменяемой брони считаем свободными, иначе они учлись бы дважды.
      const available = session.freeSeats + booking.tickets;
      if (next > available) throw seatsError({ ...session, freeSeats: available }, next, 'Для этой брони');
      if (target) {
        if (!confirmMerge) throw mergeRequired(target, next, total);
        sql.deleteBooking.run(id);
        sql.setTickets.run(total, target.id);
      } else {
        sql.updateBooking.run(name, next, textKey(name), id);
      }
      return {
        booking: toBooking(sql.booking.get(target?.id ?? id)), merged: Boolean(target), session: publicSession(session.id),
      };
    });
  }

  function transferOptions(id) {
    const booking = requireBooking(id);
    const session = requireSession(booking.session_id);
    return sql.sameFilm.all(session.filmKey, session.id).map((row) => {
      const existing = sql.bookingByName.get(row.id, booking.full_name_key);
      return { session: toSession(row), existingTickets: existing?.tickets ?? 0 };
    });
  }

  function transferBooking(id, { sessionId, confirmMerge = false }) {
    return change(() => {
      const booking = requireBooking(id);
      const from = requireSession(booking.session_id);
      const to = requireSession(sessionId);
      if (to.id === from.id) {
        throw new ApiError(409, 'SAME_SESSION', 'Бронь уже на этом сеансе. Выберите другой.', { field: 'sessionId' });
      }
      if (to.filmKey !== from.filmKey) {
        throw new ApiError(409, 'DIFFERENT_FILM',
          `Перенести можно только на другой сеанс фильма «${from.filmTitle}».`, { field: 'sessionId' });
      }
      const target = sql.bookingByName.get(to.id, booking.full_name_key);
      const total = booking.tickets + (target?.tickets ?? 0);
      if (total > N) {
        throw limitError(`На сеансе в ${at(to.start)} у этого человека уже ${tickets(target.tickets)}. `
          + `Вместе получится ${total}, а в одни руки можно не больше ${N}.`);
      }
      if (booking.tickets > to.freeSeats) throw seatsError(to, booking.tickets, 'Для переноса');
      if (target) {
        if (!confirmMerge) throw mergeRequired(target, booking.tickets, total);
        sql.deleteBooking.run(id);
        sql.setTickets.run(total, target.id);
      } else {
        sql.moveBooking.run(to.id, id);
      }
      return {
        booking: toBooking(sql.booking.get(target?.id ?? id)),
        merged: Boolean(target),
        from: publicSession(from.id),
        to: publicSession(to.id),
      };
    });
  }

  function deleteBooking(id) {
    return change(() => {
      const booking = requireBooking(id);
      sql.deleteBooking.run(id);
      return { session: publicSession(booking.session_id) };
    });
  }

  return {
    listHalls: () => sql.halls.all().map((hall) => ({ ...hall })),
    getSession: (id) => publicSession(requireSession(id).id),
    listSessions, createSession, updateSession, deleteSession, listFilms,
    listBookings, addBooking, updateBooking, deleteBooking, transferOptions, transferBooking,
  };
}
