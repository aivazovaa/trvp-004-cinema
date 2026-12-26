// Небольшие помощники для DOM. Текст всегда вставляется как текст, а не как разметка.
const ICONS = {
  ticket: '<path d="M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4zM15 5v2m0 4v2m0 4v2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  date: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  edit: '<path d="M13.5 6.5l4 4M4 20l5-1 11-11a2.8 2.8 0 0 0-4-4L5 15z"/>',
  trash: '<path d="M3.5 6h17M9 6V3h6v3m-9 0 1 14h10l1-14m-8 4v6m4-6v6"/>',
  transfer: '<path d="M4 8h16l-4-4m4 12H4l4 4"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  warning: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5m0 3v.01"/>',
};

export function icon(name) {
  const holder = document.createElement('template');
  holder.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  return holder.content.firstChild;
}

export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (key === 'style') for (const [name, v] of Object.entries(value)) element.style.setProperty(name, v);
    else if (key in element && typeof value !== 'string') element[key] = value;
    else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false));
  return element;
}

/** Кнопка с одной иконкой: подпись получает скринридер, она же всплывает подсказкой */
export const iconButton = (name, label, onclick, props = {}) =>
  h('button', { type: 'button', 'aria-label': label, 'data-tip': label.split(':')[0], onclick, ...props }, icon(name));

/** Кадр фильма или типографическая обложка, если снимка нет */
export function still(session, kind) {
  const { images, filmTitle } = session;
  if (images) {
    return h('img', {
      class: 'still', src: images[kind], alt: '', style: { 'object-position': `50% ${images[`${kind}Position`]}%` },
    });
  }
  const words = filmTitle.split(' ').filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2);
  return h('span', { class: 'still still-type', 'aria-hidden': 'true' }, h('span', {}, letters.toLocaleUpperCase('ru')));
}

export function notice(message, tone = 'error') {
  return h('p', { class: `notice ${tone}`, role: tone === 'error' ? 'alert' : 'status' }, icon('warning'), h('span', {}, message));
}

// Одна подсказка на страницу: она не обрезается прокручиваемыми списками.
export function setupTooltips() {
  const tip = h('div', { class: 'tip', role: 'presentation' });
  let owner = null;
  const hide = () => { owner = null; tip.remove(); };
  const show = (event) => {
    const target = event.target.closest?.('[data-tip]');
    if (target === owner) return;
    hide();
    if (!target) return;
    owner = target;
    tip.textContent = target.dataset.tip;
    (target.closest('dialog') ?? document.body).append(tip);
    const box = target.getBoundingClientRect();
    const left = Math.min(Math.max(8, box.left + box.width / 2 - tip.offsetWidth / 2), innerWidth - tip.offsetWidth - 8);
    const above = box.top - tip.offsetHeight - 8;
    tip.style.left = `${left}px`;
    tip.style.top = `${above > 4 ? above : box.bottom + 8}px`;
  };
  document.addEventListener('mouseover', show);
  document.addEventListener('focusin', (event) => { if (event.target.matches(':focus-visible')) show(event); });
  for (const type of ['focusout', 'click', 'scroll']) document.addEventListener(type, hide, true);
}

let toastTimer;
export function toast(message) {
  const box = document.getElementById('toast');
  box.textContent = message;
  box.classList.add('shown');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('shown'), 3200);
}
