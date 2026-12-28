// Общие мелочи для меню и админки.
export const $ = (sel, root = document) => root.querySelector(sel);
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const nf = new Intl.NumberFormat('ru-RU', { useGrouping: 'always' });
export const num = (n) => nf.format(n);
export const sum = (n) => `${num(n)}\u00a0сум`;

const ICONS = {
  plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', close: 'M6 6l12 12M18 6L6 18', back: 'M15 5l-7 7 7 7',
  check: 'M5 12.5l4.5 4.5L19 7.5', sound: 'M4 10v4h4l5 4V6L8 10zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11',
  mute: 'M4 10v4h4l5 4V6L8 10zM17 10l4 4M21 10l-4 4', edit: 'M4 20l1-4L16 5l3 3L8 19z',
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
    throw Object.assign(new Error('Нет связи. Проверь интернет и попробуй ещё раз'), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Что-то пошло не так, попробуй ещё раз'), { status: res.status, menuChanged: data.menuChanged });
  return data;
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
