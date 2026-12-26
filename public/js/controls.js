// Поля форм: счётчик билетов, время и строка с подсказками.
import { h, icon } from './dom.js';
import { textKey } from '/shared/text.js';

/**
 * Выделяет значение при входе в поле. Отсрочка на кадр нужна, чтобы щелчок мыши не снял выделение.
 * select() в Chrome возвращает фокус в поле, поэтому сначала проверяем, что из него ещё не вышли.
 */
export const selectOnFocus = (input) => input.addEventListener('focus', () => requestAnimationFrame(() => {
  if (document.activeElement === input) input.select();
}));

let nextId = 0;
export const uid = (prefix) => `${prefix}-${(nextId += 1)}`;

/** Подпись, поле и место для ошибки под ним */
export function field(label, control, { className = '', input = control } = {}) {
  input.id ||= uid('field');
  return h('div', { class: `field ${className}` }, h('label', { for: input.id }, label), control);
}

/** Счётчик с кнопками и ручным вводом. value() возвращает число или NaN, если введено не число */
export function counter({ max, value = 1, label = 'Количество билетов' }) {
  const input = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '5', value: String(value) });
  const read = () => {
    const text = input.value.trim().replace(',', '.');
    return text === '' ? NaN : Number(text);
  };
  const minus = h('button', { type: 'button', 'aria-label': 'Меньше билетов', onclick: () => step(-1) }, icon('minus'));
  const plus = h('button', { type: 'button', 'aria-label': 'Больше билетов', onclick: () => step(1) }, icon('plus'));
  const refresh = () => {
    const n = read();
    minus.disabled = n <= 1;
    plus.disabled = n >= max;
  };
  function step(delta) {
    const n = Math.trunc(read());
    set(Math.min(max, Math.max(1, Number.isNaN(n) ? 1 : n + delta)));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function set(n) { input.value = String(n); refresh(); }
  input.addEventListener('input', refresh);
  selectOnFocus(input);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      step(event.key === 'ArrowUp' ? 1 : -1);
    }
  });
  refresh();
  return { element: h('div', { class: 'count', role: 'group', 'aria-label': label }, minus, input, plus), input, value: read, set };
}

/** Время в 24-часовом виде. Двоеточие появляется само: 2015 → 20:15 */
export function timeInput(value = '') {
  const input = h('input', {
    type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: 'ЧЧ:ММ', maxlength: '5', value,
  });
  input.addEventListener('input', (event) => {
    if (event.inputType?.startsWith('delete')) return;
    const digits = input.value.replace(/\D/g, '').slice(0, 4);
    if (digits.length >= 2 && !/^\d:/.test(input.value)) input.value = `${digits.slice(0, 2)}:${digits.slice(2)}`;
  });
  input.addEventListener('blur', () => {
    const match = /^(\d{1,2}):?(\d{2})$/.exec(input.value.trim());
    if (match) input.value = `${match[1].padStart(2, '0')}:${match[2]}`;
  });
  selectOnFocus(input);
  return input;
}

/**
 * Строка ввода с подсказками. Новое значение можно ввести свободно.
 * @param options функция без аргументов, возвращает [{ value, hint, data }]
 */
export function combobox(input, { options, onpick, emptyShowsAll = false }) {
  const list = h('ul', { class: 'suggest', role: 'listbox', id: uid('list'), hidden: true });
  let items = [];
  let active = -1;
  Object.entries({
    role: 'combobox', autocomplete: 'off', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': list.id,
  }).forEach(([key, value]) => input.setAttribute(key, value));

  function close() {
    list.hidden = true;
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
  function open() {
    const query = textKey(input.value);
    items = !query && !emptyShowsAll ? [] : options().filter(({ value }) => {
      const key = textKey(value);
      return key.includes(query) && key !== query;
    }).slice(0, 5);
    if (!items.length) return close();
    active = -1;
    list.replaceChildren(...items.map((item, i) => h('li', {
      role: 'option', id: `${list.id}-${i}`, 'aria-selected': 'false',
      // mousedown раньше blur: иначе список закроется до выбора
      onmousedown: (event) => event.preventDefault(),
      onclick: () => pick(i),
    }, h('span', {}, item.value), item.hint && h('small', {}, item.hint))));
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    return undefined;
  }
  function pick(i) {
    const item = items[i];
    input.value = item.value;
    close();
    onpick?.(item);
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  input.addEventListener('input', open);
  input.addEventListener('focus', () => { if (emptyShowsAll && !input.value) open(); });
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (event) => {
    if (list.hidden) {
      if (event.key === 'ArrowDown') { open(); event.preventDefault(); }
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      active = (active + (event.key === 'ArrowDown' ? 1 : items.length)) % items.length;
      if (event.key === 'ArrowUp' && active < 0) active = items.length - 1;
      [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
      input.setAttribute('aria-activedescendant', `${list.id}-${active}`);
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      pick(active);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  return h('div', { class: 'combo' }, input, list);
}
