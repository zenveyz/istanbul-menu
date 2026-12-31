// Подключается только в сборке для GitHub Pages, раньше menu.js и admin.js.
// Подменяет запросы к серверу: заказы и правки меню остаются в этом браузере.
import { createBackend, ORDERS_KEY } from './backend.js';

const realFetch = window.fetch.bind(window);
const isAdmin = !!document.querySelector('#app');

function openStorage() {
  try {
    localStorage.setItem('demo-check', '1');
    localStorage.removeItem('demo-check');
    return localStorage;
  } catch { // браузер запретил хранение: данные проживут до закрытия страницы
    const map = new Map();
    return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) };
  }
}

let ready = null;
const backend = () => (ready ??= realFetch('seed/menu.json').then((r) => r.json()).then((seed) => createBackend(openStorage(), seed, { history: true })).catch((e) => { ready = null; throw e; }));

window.fetch = async (url, init = {}) => {
  if (url === '../../api/logout') { // входа по паролю в демо нет, поэтому «Выйти» ведёт в меню
    location.href = 'index.html?table=7';
    return new Promise(() => {});
  }
  if (!String(url).startsWith('api/')) return realFetch(url, init);
  const call = await backend();
  const body = init.body instanceof Blob ? new Uint8Array(await init.body.arrayBuffer()) : init.body && JSON.parse(init.body);
  const res = call(init.method ?? 'GET', url, body);
  return Response.json(res.body, { status: res.status });
};

// Вместо потока с сервера следим за памятью браузера: так видны заказы из соседней вкладки.
window.EventSource = class {
  static CLOSED = 2;
  readyState = 1;
  constructor(url) {
    const ids = new URL(url, location.href).searchParams.get('ids')?.split(',');
    this.listener = async (e) => {
      if (e.key !== ORDERS_KEY) return;
      const call = await backend();
      const orders = ids ? ids.map((id) => call('GET', `api/orders/${id}`)).filter((r) => r.status === 200).map((r) => r.body) : call('GET', 'api/admin/orders').body.orders;
      for (const order of orders) this.onmessage?.({ data: JSON.stringify(order) });
    };
    addEventListener('storage', this.listener);
    setTimeout(() => this.onopen?.());
  }
  close() { this.readyState = 2; removeEventListener('storage', this.listener); }
};

const note = document.createElement('p');
note.style.cssText = 'margin: 40px auto 24px; padding: 0 24px; max-width: 480px; text-align: center; font-size: 15px; color: var(--mute)';
const NOTES = {
  ru: ['Демо. Деньги не списываются, заказ не попадёт в ресторан.', 'Открыть админку'],
  uz: ['Demo. Pul yechilmaydi, buyurtma restoranga bormaydi.', 'Admin sahifasini ochish'],
  en: ['Demo. No money is charged and the order does not reach a restaurant.', 'Open the admin page'],
};
// Ссылка на общую площадь стоит только в демо: у настоящего ресторана её не будет.
const SQUARE = { ru: 'На площадь Siena', uz: 'Siena maydoniga', en: 'Back to Siena' };
const back = Object.assign(document.createElement('a'), { href: 'https://siena.uz/' });
back.style.cssText = 'display: inline-flex; align-items: center; gap: 4px; min-height: 44px; margin: env(safe-area-inset-top) 0 -14px max(18px, calc(50% - 502px)); padding-right: 12px; font-size: 15px; font-weight: 500; color: var(--mute)';
back.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg><span></span>';
if (!isAdmin) document.querySelector('#head').before(back);
function paintNote() {
  back.lastChild.textContent = SQUARE[document.documentElement.lang] ?? SQUARE.ru;
  if (isAdmin) return void (note.innerHTML = 'Демо. Здесь видны только заказы, сделанные в этом же браузере. <a href="index.html?table=7" target="_blank">Открыть меню</a>');
  const [text, link] = NOTES[document.documentElement.lang] ?? NOTES.ru;
  note.innerHTML = `${text} <a href="admin.html" target="_blank" style="color: inherit">${link}</a>`;
}
paintNote();
new MutationObserver(paintNote).observe(document.documentElement, { attributeFilter: ['lang'] }); // гость сменил язык
document.querySelector(isAdmin ? '#app' : '#list').after(note);
