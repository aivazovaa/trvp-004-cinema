import { api } from './api.js';
import { combobox, counter, field } from './controls.js';
import { bookingDialog, deleteBookingDialog, deleteSessionDialog, sessionDialog, transferDialog } from './dialogs.js';
import { h, icon, iconButton, notice, setupTooltips, still, toast } from './dom.js';
import { bookingsCount, cleanText, dayLong, duration, plural, seats, textKey, tickets } from '/shared/text.js';
import { addDays, dayKey, fromWall, timeText } from '/shared/time.js';

const $ = (id) => document.getElementById(id);
const WEEKDAYS = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

const params = new URLSearchParams(location.search);
const state = {
  config: null,
  halls: [],
  day: params.get('date'),
  hallId: params.get('hall') ?? '',
  selectedId: params.get('session'),
  sessions: [],
  bookings: [],
};

const today = () => dayKey(new Date(), state.config.timeZone);
const time = (iso) => timeText(new Date(iso), state.config.timeZone);
const visibleSessions = () => state.sessions.filter((s) => !state.hallId || s.hallId === state.hallId);
const selected = () => state.sessions.find((s) => s.id === state.selectedId);

/** Адрес запоминает только, что открыто на экране. Сами данные хранит сервер */
function rememberView() {
  const query = new URLSearchParams();
  if (state.day !== today()) query.set('date', state.day);
  if (state.hallId) query.set('hall', state.hallId);
  if (state.selectedId) query.set('session', state.selectedId);
  history.replaceState(null, '', query.size ? `?${query}` : '/');
}

// Что сейчас нарисовано в блоке. Если данные те же, элементы не пересоздаются:
// иначе щелчок, начатый на старой кнопке, терялся бы при обновлении экрана.
const drawn = new WeakMap();
const alreadyDrawn = (node, data) => {
  const key = JSON.stringify(data);
  if (drawn.get(node) === key) return true;
  drawn.set(node, key);
  return false;
};
/** Заменяет содержимое блока заглушкой или ошибкой */
function placeholder(node, ...children) {
  drawn.delete(node);
  node.replaceChildren(...children);
}

// --- Шапка, даты, фильтр ---

function renderTools() {
  const { pauseMinutes, maxTicketsPerPerson } = state.config;
  $('tools').replaceChildren(
    h('span', {}, icon('clock'), `Пауза ${pauseMinutes} мин`),
    h('span', {}, icon('ticket'), `До ${maxTicketsPerPerson} ${plural(maxTicketsPerPerson, 'билета', 'билетов', 'билетов')} в одни руки`),
    h('button', { type: 'button', id: 'new-session', onclick: openNewSession }, icon('plus'), 'Новый сеанс'),
  );
}

function dayLabel(day) {
  const [y, m, d] = day.split('-').map(Number);
  if (day === today()) return `Сегодня, ${d}`;
  if (day === addDays(today(), 1)) return `Завтра, ${d}`;
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${d} ${MONTHS[m - 1]}`;
}

function renderDays() {
  const days = Array.from({ length: 5 }, (_, i) => addDays(today(), i));
  // Дата из календаря занимает последнее место, «Сегодня» всегда остаётся под рукой.
  if (!days.includes(state.day)) days[4] = state.day;
  const picker = h('input', {
    type: 'date', class: 'picker', value: state.day, tabindex: '-1', 'aria-hidden': 'true',
    onchange: (event) => { if (event.target.value) openDay(event.target.value); },
  });
  $('days').replaceChildren(
    ...days.map((day) => h('button', {
      type: 'button', class: 'day', 'aria-pressed': String(day === state.day), onclick: () => openDay(day),
    }, dayLabel(day))),
    h('div', { class: 'calendar' }, picker, iconButton('date', 'Выбрать дату', () => picker.showPicker())),
  );
}

function renderHallFilter() {
  const select = h('select', {
    class: 'filter', 'aria-label': 'Зал',
    onchange: (event) => {
      state.hallId = event.target.value;
      const shown = visibleSessions();
      if (!shown.some((s) => s.id === state.selectedId)) selectSession(defaultSession(shown)?.id ?? null);
      renderSessions();
      rememberView();
    },
  }, h('option', { value: '' }, 'Все залы'), state.halls.map((hall) => h('option', { value: hall.id }, hall.name)));
  select.value = state.hallId;
  $('hall-filter').replaceChildren(select);
}

// --- Список сеансов ---

function renderSessions() {
  const list = $('sessions');
  const { scrollTop } = list;
  const focusedId = document.activeElement?.closest?.('.session')?.dataset.id;
  const shown = visibleSessions();
  if (alreadyDrawn(list, [state.day, state.hallId, shown])) { markSelected(); return; }
  if (!shown.length) {
    const hall = state.halls.find((item) => item.id === state.hallId);
    list.replaceChildren(h('div', { class: 'empty' },
      h('strong', {}, hall ? `${dayLong(state.day)} в ${hall.name.replace('Зал', 'зале')} сеансов нет` : `${dayLong(state.day)} сеансов нет`),
      h('p', {}, 'Создайте первый показ или выберите другую дату.'),
      h('button', { type: 'button', onclick: openNewSession }, icon('plus'), 'Новый сеанс')));
    return;
  }
  list.replaceChildren(...shown.map((s) => h('button', {
    type: 'button', class: 'session', 'data-id': s.id, 'aria-pressed': String(s.id === state.selectedId),
    onclick: () => selectSession(s.id),
  },
  h('span', { class: 's-time' }, time(s.startsAt), h('span', { class: 'sub' }, `до ${time(s.endsAt)}`)),
  still(s, 'still'),
  h('span', { class: 's-film' }, h('span', { class: 'title' }, s.filmTitle), h('span', { class: 'sub' }, `${s.hallName}  ·  ${duration(s.durationMinutes)}`)),
  h('span', { class: `seats ${s.freeSeats < 3 ? 'low' : ''}` }, String(s.freeSeats), h('small', {}, ` из ${s.capacity}`)))));
  list.scrollTop = scrollTop;
  if (focusedId) list.querySelector(`[data-id="${focusedId}"]`)?.focus({ preventScroll: true });
}

function revealSelected() {
  $('sessions').querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
}

/** Ближайший показ, который ещё не кончился, иначе первый в списке */
function defaultSession(list) {
  return list.find((s) => new Date(s.endsAt) > new Date()) ?? list[0];
}

function markSelected() {
  for (const row of $('sessions').querySelectorAll('.session')) {
    row.setAttribute('aria-pressed', String(row.dataset.id === state.selectedId));
  }
}

function selectSession(id) {
  state.selectedId = id;
  markSelected();
  rememberView();
  return loadBookings();
}

let sessionsRequest = 0;
async function loadSessions({ quiet = false } = {}) {
  const request = (sessionsRequest += 1);
  const list = $('sessions');
  if (!quiet) {
    placeholder(list, ...Array.from({ length: 5 }, () => h('div', { class: 'session skeleton', 'aria-hidden': 'true' },
      h('i'), h('i'), h('i'), h('i'))));
    list.setAttribute('aria-busy', 'true');
  }
  try {
    const sessions = await api.sessions(state.day);
    if (request !== sessionsRequest) return;
    state.sessions = sessions;
    const shown = visibleSessions();
    if (!shown.some((s) => s.id === state.selectedId)) state.selectedId = defaultSession(shown)?.id ?? null;
    renderSessions();
    revealSelected();
    rememberView();
    await loadBookings({ quiet });
  } catch (error) {
    if (request !== sessionsRequest) return;
    state.sessions = [];
    panel.sessionId = null;
    placeholder(list, failure('Не удалось загрузить сеансы', error, () => loadSessions()));
    $('panel').replaceChildren(h('div', { class: 'empty' }, h('strong', {}, 'Сеанс не выбран')));
  } finally {
    list.removeAttribute('aria-busy');
  }
}

const failure = (title, error, retry) => h('div', { class: 'empty', role: 'alert' },
  h('strong', {}, title), h('p', {}, error.message), h('button', { type: 'button', onclick: retry }, 'Повторить'));

function openDay(day) {
  state.day = day;
  state.selectedId = null;
  renderDays();
  return loadSessions();
}

// --- Правая панель ---

const panel = { sessionId: null, shot: null, counts: null, list: null, recheckForm: null };

function buildPanel(session) {
  const name = h('input', { type: 'text', placeholder: 'Фамилия, имя, отчество', maxlength: String(state.config.maxTextLength) });
  const count = counter({ max: state.config.maxTicketsPerPerson });
  const message = h('div', { class: 'form-message' });
  const nameBox = combobox(name, {
    options: () => state.bookings.map((b) => ({ value: b.fullName, hint: `уже ${tickets(b.tickets)}` })),
  });
  const submit = h('button', { type: 'submit', class: 'cta' }, 'Забронировать');
  const showHint = () => {
    const existing = state.bookings.find((b) => b.fullName && textKey(b.fullName) === textKey(name.value));
    message.replaceChildren(...(existing
      ? [h('p', { class: 'hint' }, `Уже ${tickets(existing.tickets)} на этот сеанс. Новые билеты прибавятся к ним.`)] : []));
  };
  for (const input of [name, count.input]) {
    input.addEventListener('input', () => { input.removeAttribute('aria-invalid'); showHint(); });
    input.addEventListener('change', showHint);
  }
  const refuse = (input, text) => {
    input.setAttribute('aria-invalid', 'true');
    message.replaceChildren(notice(text));
    input.focus();
  };
  const form = h('form', {
    class: 'fields', novalidate: true,
    onsubmit: async (event) => {
      event.preventDefault();
      if (submit.hasAttribute('aria-busy')) return;
      if (!cleanText(name.value)) { refuse(name, 'Укажите ФИО.'); return; }
      const n = count.value();
      if (!Number.isInteger(n) || n < 1) { refuse(count.input, 'Количество билетов должно быть целым числом от 1.'); return; }
      submit.setAttribute('aria-busy', 'true');
      try {
        const { booking, merged, previousTickets } = await api.addBooking(session.id, { fullName: name.value, tickets: n });
        name.value = '';
        count.set(1);
        message.replaceChildren();
        await refresh(booking.id);
        toast(merged
          ? `${booking.fullName}: было ${previousTickets}, стало ${tickets(booking.tickets)}`
          : `${booking.fullName}: ${tickets(booking.tickets)}`);
      } catch (error) {
        refuse(error.field === 'fullName' ? name : count.input, error.message);
        if (error.code === 'NOT_FOUND') loadSessions({ quiet: true });
      } finally {
        submit.removeAttribute('aria-busy');
      }
    },
  },
  field('ФИО', nameBox, { input: name }),
  field('Билеты', count.element, { input: count.input }),
  submit);
  Object.assign(panel, {
    sessionId: session.id,
    // Брони изменились: прежний отказ мог устареть, вместо него показываем текущее состояние.
    recheckForm() { count.input.removeAttribute('aria-invalid'); showHint(); },
    shot: h('div', { class: 'shot' }), counts: h('span', { class: 'counts' }), list: h('div', { class: 'people-list' }),
  });
  $('panel').replaceChildren(panel.shot, h('div', { class: 'panel-body' },
    h('h2', {}, 'Новая бронь'), form, message,
    h('div', { class: 'list-head' }, h('h2', {}, 'Брони'), panel.counts),
    h('div', { class: 'people mini', 'aria-hidden': 'true' }, h('span', {}, 'ФИО'), h('span', {}, 'Билеты'), h('span', {}, 'Действия')),
    panel.list));
}

function renderShot(session) {
  if (alreadyDrawn(panel.shot, session)) return;
  panel.shot.replaceChildren(
    still(session, 'cover'),
    h('div', { class: 'over' },
      h('p', { class: 'topline' }, `${session.hallName}  ·  ${dayLong(dayKey(new Date(session.startsAt), state.config.timeZone))}`),
      h('h2', { title: session.filmTitle }, session.filmTitle),
      h('p', { class: 'meta' }, `${time(session.startsAt)} – ${time(session.endsAt)}`, h('i', {}, '·'),
        h('span', { id: 'free-seats' }, `${seats(session.freeSeats)} свободно`))),
    h('div', { class: 'controls' },
      iconButton('edit', 'Изменить сеанс', () => openEditSession(session)),
      iconButton('trash', 'Удалить сеанс', () => openDeleteSession(session))),
  );
}

function renderBookings(changedId) {
  if (alreadyDrawn(panel.list, state.bookings) && !changedId) return;
  const total = state.bookings.reduce((sum, b) => sum + b.tickets, 0);
  panel.counts.textContent = state.bookings.length ? `${bookingsCount(state.bookings.length)}  ·  ${tickets(total)}` : '';
  if (!state.bookings.length) {
    panel.list.replaceChildren(h('p', { class: 'empty-inline' }, 'Броней пока нет. Первая появится здесь.'));
    return;
  }
  panel.list.replaceChildren(...state.bookings.map((b) => h('div', {
    class: `people ${b.id === changedId ? 'changed' : ''}`, 'data-id': b.id,
  },
  h('span', { class: 'person', title: b.fullName }, b.fullName),
  h('span', { class: 'number' }, String(b.tickets)),
  h('div', { class: 'row-actions' },
    iconButton('edit', `Изменить бронь: ${b.fullName}`, () => openEditBooking(b)),
    iconButton('transfer', `Перенести на другой сеанс: ${b.fullName}`, () => openTransfer(b)),
    iconButton('trash', `Удалить бронь: ${b.fullName}`, () => openDeleteBooking(b))))));
  panel.list.querySelector('.changed')?.scrollIntoView({ block: 'nearest' });
}

let bookingsRequest = 0;
async function loadBookings({ quiet = false, changedId } = {}) {
  const request = (bookingsRequest += 1);
  const session = selected();
  if (!session) {
    panel.sessionId = null;
    $('panel').replaceChildren(h('div', { class: 'empty' },
      h('strong', {}, 'Сеанс не выбран'), h('p', {}, 'Выберите показ в расписании, чтобы оформить бронь.')));
    return;
  }
  const same = panel.sessionId === session.id;
  if (!same) buildPanel(session);
  renderShot(session);
  if (!(quiet && same)) {
    panel.counts.textContent = '';
    placeholder(panel.list, ...Array.from({ length: 3 }, () => h('div', { class: 'people skeleton', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'))));
  }
  try {
    const bookings = await api.bookings(session.id);
    if (request !== bookingsRequest) return;
    state.bookings = bookings;
    renderBookings(changedId);
    panel.recheckForm();
  } catch (error) {
    if (request !== bookingsRequest) return;
    state.bookings = [];
    placeholder(panel.list, failure('Не удалось загрузить брони', error, () => loadBookings()));
  }
}

/** Перечитывает сеансы и брони с сервера: счётчики всегда берутся из базы */
async function refresh(changedId) {
  const request = (sessionsRequest += 1);
  try {
    const sessions = await api.sessions(state.day);
    if (request !== sessionsRequest) return;
    state.sessions = sessions;
    if (!visibleSessions().some((s) => s.id === state.selectedId)) state.selectedId = defaultSession(visibleSessions())?.id ?? null;
    renderSessions();
    rememberView();
    await loadBookings({ quiet: true, changedId });
  } catch (error) {
    toast(error.message);
  }
}

// --- Действия ---

async function withData(action) {
  try {
    await action();
  } catch (error) {
    toast(error.message);
    await refresh();
  }
}

async function showSession(session) {
  state.day = dayKey(new Date(session.startsAt), state.config.timeZone);
  if (state.hallId && state.hallId !== session.hallId) state.hallId = '';
  state.selectedId = session.id;
  renderDays();
  renderHallFilter();
  await loadSessions({ quiet: true });
}

const openNewSession = () => withData(async () => {
  const films = await api.films();
  const session = await sessionDialog({ session: null, day: state.day, hallId: state.hallId || undefined, halls: state.halls, films, config: state.config });
  if (!session) return;
  await showSession(session);
  toast(`Сеанс создан: ${time(session.startsAt)}, ${session.hallName}`);
});

const openEditSession = ({ id }) => withData(async () => {
  const [films, session] = await Promise.all([api.films(), api.session(id)]);
  const saved = await sessionDialog({ session, halls: state.halls, films, config: state.config });
  if (!saved) return;
  await showSession(saved);
  toast(`Сеанс сохранён: ${time(saved.startsAt)}, ${saved.hallName}`);
});

const openDeleteSession = ({ id }) => withData(async () => {
  const session = await api.session(id);
  const done = await deleteSessionDialog(session, state.config);
  if (!done) { await refresh(); return; }
  state.selectedId = null;
  await refresh();
  toast(done.deletedBookings ? `Сеанс удалён вместе с бронями: ${done.deletedBookings}` : 'Сеанс удалён');
});

const openEditBooking = (booking) => withData(async () => {
  const result = await bookingDialog({ booking, config: state.config });
  if (!result) return;
  await refresh(result.booking.id);
  toast(`${result.merged ? 'Брони объединены. ' : ''}${result.booking.fullName}: ${tickets(result.booking.tickets)}`);
});

const openTransfer = (booking) => withData(async () => {
  const session = selected();
  const options = await api.transferOptions(booking.id);
  const result = await transferDialog({ booking, session, options, config: state.config });
  if (!result) return;
  await refresh();
  toast(`${result.merged ? 'Перенесено и объединено' : 'Бронь перенесена'}: ${time(result.from.startsAt)} → ${time(result.to.startsAt)}, ${tickets(result.booking.tickets)}`);
});

const openDeleteBooking = (booking) => withData(async () => {
  if (!await deleteBookingDialog(booking)) return;
  await refresh();
  toast(`Бронь удалена: ${booking.fullName}`);
});

// --- Запуск ---

async function start() {
  try {
    [state.config, state.halls] = await Promise.all([api.config(), api.halls()]);
  } catch (error) {
    $('sessions').replaceChildren(failure('Касса не загрузилась', error, start));
    return;
  }
  if (!fromWall(state.day, '00:00', state.config.timeZone)) state.day = today();
  if (!state.halls.some((hall) => hall.id === state.hallId)) state.hallId = '';
  renderTools();
  renderDays();
  renderHallFilter();
  await loadSessions();
}

setupTooltips();
start();
