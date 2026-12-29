// Общие мелочи для меню и админки.
export const $ = (sel, root = document) => root.querySelector(sel);
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const nf = new Intl.NumberFormat('ru-RU', { useGrouping: 'always' });
export const num = (n) => nf.format(n);
export const sum = (n, currency = 'сум') => `${num(n)}\u00a0${currency}`;

const ICONS = {
  plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', close: 'M6 6l12 12M18 6L6 18', back: 'M15 5l-7 7 7 7', fwd: 'M9 5l7 7-7 7', burger: 'M4 7h16M4 12h16M4 17h16',
  check: 'M5 12.5l4.5 4.5L19 7.5', sound: 'M4 10v4h4l5 4V6L8 10zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11',
  mute: 'M4 10v4h4l5 4V6L8 10zM17 10l4 4M21 10l-4 4', edit: 'M4 20l1-4L16 5l3 3L8 19z',
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', book: 'M5 4h14v16H5zM9 4v16M12.5 9h3.5M12.5 13h3.5',
  brush: 'M12 4a8 8 0 1 0 0 16c2 0 1.6-1.8 1-3s.2-3 2-3h2.500c1.700 0 2.500-1.200 2.500-2.500A8 8 0 0 0 12 4zM8 12v.01M10 8.500v.01M14.500 8.500v.01',
  wallet: 'M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4zM4 7V5h12v2M16 13.500v.01', bars: 'M5 20v-7M10 20V9M15 20v-5M20 20V5', clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2',
  calendar: 'M5 6h14v14H5zM5 10h14M9 3.500V8M15 3.500V8', up: 'M12 19V6M6.500 11.500L12 6l5.500 5.500', down: 'M12 5v13M6.500 12.500L12 18l5.500-5.500', next: 'M5 12h14M13 6l6 6-6 6',
  table: 'M4 9h16M6 9v10M18 9v10M9 5h6M12 5v4',
  exit: 'M13 4H5v16h8M10 12h10M16.500 8.500L20 12l-3.500 3.500', grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  basket: 'M3.5 10h17l-1.8 9.5H5.3zM8 10l3-6M16 10l-3-6',
};
export const icon = (name) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;

let uid = 0;
export function moon(phase, size) {
  const id = `m${++uid}`;
  return `<svg class="moon-ph" data-phase="${phase}" width="${size}" height="${size}" viewBox="-1.5 -1.5 103 103" aria-hidden="true">
<mask id="${id}"><rect width="100" height="100" fill="#fff"/><circle class="shade" cx="50" cy="50" r="50.5" fill="#000"/></mask>
<circle cx="50" cy="50" r="49.5" fill="none" stroke="currentColor" stroke-opacity=".45" stroke-width="${size > 60 ? 1 : 3}"/>
<circle cx="50" cy="50" r="50" fill="currentColor" mask="url(#${id})"/></svg>`;
}

const TULIP = ['M104 350C88 250 104 190 100 130', 'M100 130C78 100 80 50 100 10C120 50 122 100 100 130Z', 'M100 130C62 124 48 78 58 22C66 52 76 66 85 74', 'M100 130C138 124 152 78 142 22C134 52 124 66 115 74', 'M101 300C60 280 34 230 40 160C58 210 84 240 98 262', 'M101 322C140 306 168 262 166 206C146 250 122 274 98 290'];
export const tulip = (cls = '') => `<svg class="tulip ${cls}" viewBox="26 4 148 350" aria-hidden="true">${TULIP.map((d) => `<path d="${d}" pathLength="1"/>`).join('')}<path class="drop" d="M100 116C93 102 94 86 100 74C106 86 107 102 100 116Z"/></svg>`;

export async function api(method, url, body) {
  let res;
  const raw = body instanceof Blob;
  try {
    res = await fetch(url, { method, headers: body === undefined || raw ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
  } catch {
    throw Object.assign(new Error('Нет связи. Проверь интернет и попробуй ещё раз'), { status: 0, code: 'offline' });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Что-то пошло не так, попробуй ещё раз'), { status: res.status, menuChanged: data.menuChanged, code: data.code, dishId: data.dishId });
  return data;
}

/** Перерисовывает страницу после сохранения, но не мешает печатать: недописанное поле остаётся на месте, фокус возвращается. */
export function repaint(paint) {
  const field = document.activeElement?.closest('#page input, #page textarea, #page select, #page button');
  if (!field) return paint();
  if (field.matches('textarea, input:not([type="checkbox"], [type="file"], [type="color"])') && field.value !== field.defaultValue) {
    field.addEventListener('blur', () => { if (field.value === field.defaultValue) repaint(paint); }, { once: true });
    return; // допишет, поле сохранится, и тогда страница обновится
  }
  const key = [...field.attributes].filter((a) => a.name.startsWith('data-') || a.name === 'name').map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('');
  paint();
  if (!key) return;
  const next = $(`#page ${key}`);
  next?.focus();
  if (next?.type === 'number') next.select();
}

let toastTimer;
let toastBox; // держим сам элемент: окно, в котором он лежал, могли перерисовать
/** Короткое сообщение внизу. Над открытым окном его видно, только если оно лежит внутри этого окна. */
export function toast(message, action) {
  const box = (toastBox ??= $('#toast'));
  ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append(box);
  box.innerHTML = `<span>${esc(message)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
  if (action) $('button', box).onclick = () => { box.classList.remove('show'); action.run(); };
  void box.offsetWidth; // чтобы анимация началась. requestAnimationFrame тут нельзя: в фоновой вкладке он опоздает
  box.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('show'), action ? 6000 : 3500);
}
export const hideToast = () => toastBox?.classList.remove('show');
