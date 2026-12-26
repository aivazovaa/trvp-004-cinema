// Диалоги: сеанс, правка брони, перенос, подтверждение удаления.
import { api } from './api.js';
import { combobox, counter, field, selectOnFocus, timeInput, uid } from './controls.js';
import { h, iconButton, notice, still } from './dom.js';
import { bookingsCount, cleanText, dayLong, duration, seats, tickets } from '/shared/text.js';
import { dayKey, fromWall, timeText } from '/shared/time.js';

/** Показывает диалог. content получает функции для ошибки, отправки и закрытия */
function openDialog({ title, className = '', build }) {
  return new Promise((resolve) => {
    const titleId = uid('dialog');
    const message = h('div', { class: 'dialog-message' });
    let result = null;
    let busy = false;
    const dialog = h('dialog', { class: `dialog ${className}`, 'aria-labelledby': titleId });
    const close = (value = null) => { result = value; dialog.close(); };
    const tell = (...nodes) => message.replaceChildren(...nodes.filter(Boolean));
    const context = { close, tell, message, dialog };
    const view = build(context);
    const submit = async (event) => {
      event.preventDefault();
      if (busy) return;
      busy = true;
      view.submitButton.setAttribute('aria-busy', 'true');
      try {
        const value = await view.onsubmit();
        if (value !== undefined) close(value);
      } catch (error) {
        if (view.onerror?.(error) !== true) tell(notice(error.message));
        view.fields?.[error.field]?.setAttribute('aria-invalid', 'true');
        view.fields?.[error.field]?.focus();
      } finally {
        busy = false;
        view.submitButton.removeAttribute('aria-busy');
      }
    };
    dialog.append(h('form', { novalidate: true, method: 'dialog', onsubmit: submit },
      h('div', { class: 'dialog-head' }, h('h2', { id: titleId }, title), iconButton('close', 'Закрыть', () => close())),
      view.body,
      message,
      h('div', { class: 'dialog-actions' },
        h('button', { type: 'button', onclick: () => close() }, 'Отмена'), view.submitButton)));
    dialog.addEventListener('input', (event) => event.target.removeAttribute('aria-invalid'));
    dialog.addEventListener('close', () => { dialog.remove(); resolve(result); });
    document.body.append(dialog);
    dialog.showModal();
    view.opened?.();
  });
}

const primary = (label) => h('button', { type: 'submit', class: 'cta' }, label);
const readonlyId = (id) => h('div', { class: 'readonly' }, h('span', {}, 'ID'), h('output', {}, id));

class FormError extends Error {
  constructor(name, message) { super(message); this.field = name; }
}

function readTickets(count) {
  const n = count.value();
  if (!Number.isInteger(n) || n < 1) {
    throw new FormError('tickets', 'Количество билетов должно быть целым числом от 1.');
  }
  return n;
}

/** Создание и изменение сеанса. session = null создаёт новый */
export function sessionDialog({ session, day, hallId, halls, films, config }) {
  const { timeZone, pauseMinutes, maxTextLength } = config;
  const start = session && new Date(session.startsAt);
  return openDialog({
    title: session ? 'Изменить сеанс' : 'Новый сеанс',
    className: 'dialog-session',
    build: ({ tell }) => {
      const title = h('input', { type: 'text', maxlength: String(maxTextLength), placeholder: 'Название фильма', value: session?.filmTitle ?? '' });
      const date = h('input', { type: 'date', value: start ? dayKey(start, timeZone) : day });
      const time = timeInput(start ? timeText(start, timeZone) : '');
      const total = session?.durationMinutes ?? 120;
      const part = (value, label) => h('input', {
        type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '2', value: String(value), 'aria-label': label,
      });
      const hours = part(Math.floor(total / 60), 'Длительность, часы');
      const mins = part(String(total % 60).padStart(2, '0'), 'Длительность, минуты');
      selectOnFocus(hours);
      selectOnFocus(mins);
      const hall = h('select', {}, halls.map((item) => h('option', { value: item.id }, `${item.name}, ${seats(item.capacity)}`)));
      hall.value = session?.hallId ?? hallId ?? halls[0].id;
      const ends = h('p', { class: 'hint' });
      const setDuration = (value) => { hours.value = String(Math.floor(value / 60)); mins.value = String(value % 60).padStart(2, '0'); };
      const readDuration = () => (/^\d{1,2}$/.test(hours.value.trim() || '0') && /^\d{1,2}$/.test(mins.value.trim() || '0') && Number(mins.value) < 60
        ? Number(hours.value) * 60 + Number(mins.value) : NaN);
      const showEnd = () => {
        const from = fromWall(date.value, time.value, timeZone);
        const length = readDuration();
        ends.textContent = from && length > 0
          ? `Конец в ${timeText(new Date(from.getTime() + length * 60000), timeZone)}, следующий показ в этом зале с ${timeText(new Date(from.getTime() + (length + pauseMinutes) * 60000), timeZone)}`
          : `Пауза между показами в одном зале ${pauseMinutes} мин`;
      };
      for (const input of [date, time, hours, mins]) for (const type of ['input', 'change', 'blur']) input.addEventListener(type, showEnd);
      showEnd();

      const film = combobox(title, {
        emptyShowsAll: true,
        options: () => films.map((item) => ({ value: item.title, hint: duration(item.durationMinutes), data: item })),
        onpick: ({ data }) => { setDuration(data.durationMinutes); showEnd(); },
      });
      const submitButton = primary(session ? 'Сохранить' : 'Создать сеанс');
      return {
        submitButton,
        fields: { filmTitle: title, startsAt: time, durationMinutes: hours, hallId: hall },
        body: h('div', { class: 'form' },
          session && readonlyId(session.id),
          field('Фильм', film, { input: title }),
          h('div', { class: 'row row-time' },
            field('Дата', date),
            field('Начало', time),
            field('Длительность', h('div', { class: 'duration' }, hours, h('span', {}, 'ч'), mins, h('span', {}, 'мин')), { input: hours })),
          ends,
          field('Зал', hall)),
        opened: () => (session ? time : title).focus(),
        async onsubmit() {
          tell();
          if (!cleanText(title.value)) throw new FormError('filmTitle', 'Укажите название фильма.');
          const startsAt = fromWall(date.value, time.value, timeZone);
          if (!startsAt) throw new FormError('startsAt', 'Укажите дату и время начала, например 18:30.');
          const durationMinutes = readDuration();
          if (!(durationMinutes > 0)) throw new FormError('durationMinutes', 'Укажите длительность: часы и минуты до 59.');
          const data = { filmTitle: title.value, startsAt: startsAt.toISOString(), durationMinutes, hallId: hall.value };
          return session ? api.updateSession(session.id, data) : api.createSession(data);
        },
        onerror(error) {
          if (error.code !== 'SCHEDULE_CONFLICT') return false;
          const suggest = error.details.allowedStarts.map((iso) => {
            const allowed = new Date(iso);
            const otherDay = dayKey(allowed, timeZone) !== date.value;
            const label = timeText(allowed, timeZone);
            return h('button', {
              type: 'button',
              onclick: () => { date.value = dayKey(allowed, timeZone); time.value = label; time.removeAttribute('aria-invalid'); showEnd(); tell(); submitButton.focus(); },
            }, `Поставить ${otherDay ? `${dayLong(dayKey(allowed, timeZone))}, ` : ''}${label}`);
          });
          tell(notice(error.message), h('div', { class: 'suggested' }, suggest));
          return true;
        },
      };
    },
  });
}

/** Если сервер предупредил об объединении, повторная отправка его подтверждает */
function mergeFlow({ tell, submitButton, label }) {
  let confirmed = false;
  return {
    get confirmed() { return confirmed; },
    reset() { confirmed = false; submitButton.textContent = label; },
    onerror(error) {
      if (error.code !== 'MERGE_REQUIRED') return false;
      confirmed = true;
      submitButton.textContent = 'Объединить';
      tell(notice(error.message, 'warn'));
      return true;
    },
  };
}

export function bookingDialog({ booking, config }) {
  return openDialog({
    title: 'Изменить бронь',
    build: ({ tell }) => {
      const name = h('input', { type: 'text', autocomplete: 'off', maxlength: String(config.maxTextLength), value: booking.fullName });
      const count = counter({ max: config.maxTicketsPerPerson, value: booking.tickets });
      const submitButton = primary('Сохранить');
      const merge = mergeFlow({ tell, submitButton, label: 'Сохранить' });
      const changed = () => { merge.reset(); tell(); };
      name.addEventListener('input', changed);
      count.input.addEventListener('input', changed);
      return {
        submitButton,
        fields: { fullName: name, tickets: count.input },
        body: h('div', { class: 'form' }, readonlyId(booking.id),
          h('div', { class: 'row row-booking' }, field('ФИО', name), field('Билеты', count.element, { input: count.input }))),
        opened: () => count.input.focus(),
        onsubmit() {
          if (!cleanText(name.value)) throw new FormError('fullName', 'Укажите ФИО.');
          return api.updateBooking(booking.id, { fullName: name.value, tickets: readTickets(count), confirmMerge: merge.confirmed });
        },
        onerror: merge.onerror,
      };
    },
  });
}

export function transferDialog({ booking, session, options, config }) {
  const { timeZone } = config;
  const fromDay = dayKey(new Date(session.startsAt), timeZone);
  return openDialog({
    title: 'Перенести бронь',
    className: 'dialog-transfer',
    build: ({ tell }) => {
      const submitButton = primary('Перенести');
      const merge = mergeFlow({ tell, submitButton, label: 'Перенести' });
      const group = uid('target');
      let selected = null;
      submitButton.disabled = true;
      const choose = (option) => {
        selected = option;
        merge.reset();
        submitButton.disabled = false;
        const { freeSeats, startsAt } = option.session;
        const time = timeText(new Date(startsAt), timeZone);
        if (freeSeats < booking.tickets) {
          tell(notice(`На сеанс в ${time} ${freeSeats ? `осталось ${seats(freeSeats)}` : 'мест не осталось'}. Для переноса нужно ${booking.tickets}.`, 'warn'));
        } else if (option.existingTickets) {
          tell(notice(`У этого человека там уже ${tickets(option.existingTickets)}. Брони объединятся.`, 'warn'));
        } else {
          tell();
        }
      };
      const rows = options.map((option) => {
        const target = option.session;
        const start = new Date(target.startsAt);
        const day = dayKey(start, timeZone);
        const few = target.freeSeats < booking.tickets;
        return h('label', { class: `option ${few ? 'few' : ''}` },
          h('input', { type: 'radio', name: group, value: target.id, onchange: () => choose(option) }),
          h('span', { class: 'option-time' }, timeText(start, timeZone)),
          h('span', { class: 'option-place' }, target.hallName, day !== fromDay && h('small', {}, dayLong(day))),
          h('span', { class: `seats ${few ? 'low' : ''}` }, String(target.freeSeats), h('small', {}, ` из ${target.capacity}`)));
      });
      return {
        submitButton,
        body: h('div', { class: 'form' },
          h('div', { class: 'transfer-from' }, still(session, 'still'), h('div', {},
            h('strong', {}, session.filmTitle),
            h('p', {}, `${booking.fullName}, ${tickets(booking.tickets)}`),
            h('p', {}, `Сейчас: ${timeText(new Date(session.startsAt), timeZone)}, ${session.hallName}`))),
          options.length
            ? h('fieldset', { class: 'options' }, h('legend', {}, 'Другие сеансы этого фильма'), rows)
            : h('p', { class: 'empty-inline' }, 'Других сеансов этого фильма нет. Создайте сеанс, чтобы перенести бронь.')),
        onsubmit: () => api.transfer(booking.id, { sessionId: selected.session.id, confirmMerge: merge.confirmed }),
        onerror(error) {
          if (merge.onerror(error)) return true;
          tell(notice(`Перенос отклонён. ${error.message}`));
          return true;
        },
      };
    },
  });
}

export function confirmDialog({ title, text, action, run, onerror }) {
  return openDialog({
    title,
    className: 'dialog-confirm',
    build: ({ tell }) => {
      const submitButton = primary(action);
      const body = h('p', { class: 'confirm-text' }, text);
      return {
        submitButton,
        body,
        onsubmit: run,
        onerror: (error) => onerror?.(error, { tell, body, submitButton }) ?? false,
      };
    },
  });
}

export function deleteSessionDialog(session, config) {
  let count = session.bookingCount;
  const time = timeText(new Date(session.startsAt), config.timeZone);
  const describe = (n, booked) => (n
    ? `«${session.filmTitle}», ${time}, ${session.hallName}. Вместе с сеансом удалится ${bookingsCount(n)} на ${tickets(booked)}.`.replace(/удалится (?=\d*[02-9] |1\d )/, 'удалятся ')
    : `«${session.filmTitle}», ${time}, ${session.hallName}. Броней на сеансе нет.`);
  const label = (n) => (n ? `Удалить сеанс и ${bookingsCount(n)}` : 'Удалить сеанс');
  return confirmDialog({
    title: 'Удалить сеанс?',
    text: describe(count, session.bookedTickets),
    action: label(count),
    run: () => api.deleteSession(session.id, count),
    onerror(error, { tell, body, submitButton }) {
      if (error.code !== 'CONFIRM_BOOKINGS') return false;
      // Пока окно было открыто, броней стало другое число. Показываем новое и просим подтвердить ещё раз.
      count = error.details.bookingCount;
      body.textContent = describe(count, error.details.bookedTickets);
      submitButton.textContent = label(count);
      tell(notice('Список броней изменился. Проверьте число и подтвердите ещё раз.', 'warn'));
      return true;
    },
  });
}

export const deleteBookingDialog = (booking) => confirmDialog({
  title: 'Удалить бронь?',
  text: `${booking.fullName}, ${tickets(booking.tickets)}. Места снова станут свободными.`,
  action: 'Удалить бронь',
  run: () => api.deleteBooking(booking.id),
});
