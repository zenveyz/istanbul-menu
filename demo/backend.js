// Демо без сервера: правила те же, что в lib/store.js, но данные лежат в памяти браузера.
import { sampleOrders } from './sample.js';
import { Store, HttpError, METHODS, guestView, adminView, guestBooking, adminBooking } from '../lib/store.js';

export const ORDERS_KEY = 'demo-orders';
export const SETTINGS = { ornament: 'istanbul', description: 'Кебабы, пиде, десерты и чай. Выбери блюда по фото, собери заказ и смотри, как он готовится.' };

const toBase64 = (bytes) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));

const browserDisk = (storage) => ({
  load: (name) => JSON.parse(storage.getItem(`demo-${name}`)),
  save(name, data) {
    try { storage.setItem(`demo-${name}`, JSON.stringify(data)); } catch { throw new HttpError(507, 'В памяти браузера не осталось места. Попробуй без нового фото'); }
  },
  savePhoto: (name, bytes) => `data:image/${name.split('.').pop().replace('jpg', 'jpeg')};base64,${toBase64(bytes)}`,
});

const routes = [
  ['GET', /^menu$/, (s) => s.guestMenu()],
  ['POST', /^orders$/, (s, body) => guestView(s.createOrder(body))],
  ['GET', /^orders\/([^/]+)$/, (s, _, id) => guestView(s.getOrder(id))],
  ['POST', /^orders\/([^/]+)\/pay$/, (s, _, id) => guestView(s.markPaid(id).order)],
  ['GET', /^booking$/, (s) => s.bookingDays()],
  ['POST', /^bookings$/, (s, body) => guestBooking(s.book(body))],
  ['GET', /^bookings\/([^/]+)$/, (s, _, id) => guestBooking(s.getBooking(id))],
  ['POST', /^bookings\/([^/]+)\/cancel$/, (s, _, id) => guestBooking(s.cancelBooking(id))],
  ['GET', /^admin\/bookings$/, (s) => ({ bookings: s.adminBookings().map(adminBooking) })],
  ['POST', /^admin\/booking\/([^/]+)$/, (s, body, id) => adminBooking(s.setBooking(id, body.status))],
  ['GET', /^admin\/orders$/, (s) => ({ restaurant: s.config.restaurantName, look: s.look(), booking: s.booking().booking, orders: s.adminOrders().map(adminView) })],
  ['GET', /^admin\/stats\?period=(\w+)&back=(\d+)$/, (s, _, period, back) => s.stats(period, Number(back))],
  ['POST', /^admin\/status\/([^/]+)$/, (s, body, id) => adminView(s.setStatus(id, body.status))],
  ['POST', /^admin\/paid\/([^/]+)$/, (s, body, id) => adminView(s.setPaid(id, body.paid))],
  ['POST', /^admin\/item\/([^/]+)$/, (s, body, id) => adminView(s.setItem(id, body.dishId, body.ready))],
  ['GET', /^admin\/menu$/, (s) => s.publicMenu()],
  ['GET', /^admin\/settings$/, (s) => s.settings()],
  ['PUT', /^admin\/settings$/, (s, body) => s.saveSettings(body)],
  ['PUT', /^admin\/images\/([^/]+)$/, (s, bytes, kind) => s.setImage(kind, bytes)],
  ['DELETE', /^admin\/images\/([^/]+)$/, (s, _, kind) => s.setImage(kind, null)],
  ['POST', /^admin\/password$/, () => { throw new HttpError(400, 'В демо входа нет, поэтому и пароля тоже'); }],
  ['POST', /^admin\/dishes$/, (s, body) => s.saveDish(null, body)],
  ['PUT', /^admin\/dishes\/([^/]+)$/, (s, body, id) => s.saveDish(id, body)],
  ['DELETE', /^admin\/dishes\/([^/]+)$/, (s, _, id) => { s.deleteDish(id); return { ok: true }; }],
  ['PUT', /^admin\/photos\/([^/]+)$/, (s, bytes, id) => ({ photo: s.setPhoto(id, bytes) })],
];

/** Прошлые заказы для дашборда. Заказы самого гостя остаются, только номера у них идут следом. */
function addHistory(storage, seed) {
  const own = (JSON.parse(storage.getItem(ORDERS_KEY))?.list ?? []).filter((o) => !o.sample);
  const list = sampleOrders(seed.dishes, { days: 60, perDay: 9 });
  for (const o of own) list.push({ ...o, number: o.number && list.length + 1 });
  try { storage.setItem(ORDERS_KEY, JSON.stringify({ nextNumber: list.length + 1, list })); } catch { /* не хватило места: дашборд начнётся с нуля */ }
}

/** history: добавить примерные заказы за прошлые дни. seed: пример меню. Если он изменился с прошлого визита, показываем новый, а не сохранённый старый. */
export function createBackend(storage, seed, { history = false } = {}) {
  const version = JSON.stringify([seed, SETTINGS]);
  if (storage.getItem('demo-seed') !== version) {
    storage.removeItem('demo-menu');
    storage.removeItem('demo-config');
    if (history) addHistory(storage, seed);
    storage.setItem('demo-seed', version);
  }
  const disk = browserDisk(storage);
  return (method, url, body) => {
    try {
      const path = url.replace(/^api\//, '');
      for (const [m, pattern, run] of routes) {
        const found = m === method && pattern.exec(path);
        // Данные читаем заново на каждый запрос: их могла изменить соседняя вкладка.
        if (found) return { status: 200, body: run(new Store(disk, { menu: () => structuredClone(seed), settings: SETTINGS, methods: Object.keys(METHODS) }), body, ...found.slice(1)) };
      }
      throw new HttpError(404, 'Не найдено');
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      return { status: e.status, body: { error: e.message, ...e.extra } };
    }
  };
}
