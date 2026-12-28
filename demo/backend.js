// Демо без сервера: правила те же, что в lib/store.js, но данные лежат в памяти браузера.
import { Store, HttpError, METHODS, guestView, adminView } from '../lib/store.js';

export const ORDERS_KEY = 'demo-orders';

const toBase64 = (bytes) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));

const browserDisk = (storage) => ({
  load: (name) => JSON.parse(storage.getItem(`demo-${name}`)),
  save(name, data) {
    try { storage.setItem(`demo-${name}`, JSON.stringify(data)); } catch { throw new HttpError(507, 'В памяти браузера не осталось места. Попробуй без нового фото'); }
  },
  savePhoto: (name, bytes) => `data:image/${name.split('.').pop().replace('jpg', 'jpeg')};base64,${toBase64(bytes)}`,
});

const routes = [
  ['GET', /^menu$/, (s) => ({ restaurant: s.config.restaurantName, paymentMode: 'test', methods: METHODS, ...s.publicMenu() })],
  ['POST', /^orders$/, (s, body) => guestView(s.createOrder(body))],
  ['GET', /^orders\/([^/]+)$/, (s, _, id) => guestView(s.getOrder(id))],
  ['POST', /^orders\/([^/]+)\/pay$/, (s, _, id) => guestView(s.markPaid(id).order)],
  ['GET', /^admin\/orders$/, (s) => ({ restaurant: s.config.restaurantName, orders: s.adminOrders().map(adminView) })],
  ['POST', /^admin\/status\/([^/]+)$/, (s, body, id) => adminView(s.setStatus(id, body.status))],
  ['PUT', /^admin\/settings$/, (s, body) => ({ restaurantName: s.setRestaurantName(body.restaurantName) })],
  ['POST', /^admin\/dishes$/, (s, body) => s.saveDish(null, body)],
  ['PUT', /^admin\/dishes\/([^/]+)$/, (s, body, id) => s.saveDish(id, body)],
  ['DELETE', /^admin\/dishes\/([^/]+)$/, (s, _, id) => { s.deleteDish(id); return { ok: true }; }],
  ['PUT', /^admin\/photos\/([^/]+)$/, (s, bytes, id) => ({ photo: s.setPhoto(id, bytes) })],
];

/** seed: пример меню. Если он изменился с прошлого визита, показываем новый, а не сохранённый старый. */
export function createBackend(storage, seed) {
  const menu = { ...seed, dishes: seed.dishes.map((d) => ({ ...d, photo: d.photo.replace(/^\//, '') })) };
  const version = JSON.stringify(menu);
  if (storage.getItem('demo-seed') !== version) {
    storage.removeItem('demo-menu');
    storage.setItem('demo-seed', version);
  }
  const disk = browserDisk(storage);
  return (method, url, body) => {
    try {
      const path = url.replace(/^\/api\//, '');
      for (const [m, pattern, run] of routes) {
        const found = m === method && pattern.exec(path);
        // Данные читаем заново на каждый запрос: их могла изменить соседняя вкладка.
        if (found) return { status: 200, body: run(new Store(disk, () => structuredClone(menu)), body, found[1]) };
      }
      throw new HttpError(404, 'Не найдено');
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      return { status: e.status, body: { error: e.message, ...e.extra } };
    }
  };
}
