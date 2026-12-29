// Данные одного ресторана: меню, заказы и настройки. Где они хранятся, решает disk:
// на сервере это файлы (lib/files.js), в демо память браузера (demo/backend.js).

import { DEFAULT_COLOR, ORNAMENTS, STYLES } from '../public/look.js';
import { BOOKING_STATUSES, HALL, KEEP_DAYS, bestTable, dayFrom, isTime, minutes, openDays } from './booking.js';

// На сервере работает только оплата на месте. Остальные способы показывает демо: деньги там не списываются.
// Payme и Click подключаются отдельно для каждого ресторана, когда у него будет договор и ключи.
export const METHODS = { place: 'Оплата на месте', payme: 'Payme', click: 'Click', apple: 'Apple Pay', card: 'Карта' };
export const STATUSES = ['new', 'cooking', 'ready', 'done', 'cancelled'];
const CLOSED = ['done', 'cancelled'];
export const BADGES = ['hit', 'spicy', 'meatless'];
export const TRANSLATIONS = ['uz', 'en']; // основной язык меню русский, остальные переводы к нему
const DAY = 24 * 60 * 60 * 1000;

/** extra.code: по нему страница гостя показывает ошибку на его языке. */
export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Цена со скидкой, округлённая до 100 сум. */
export function finalPrice(dish) {
  if (!dish.discount) return dish.price;
  return Math.round((dish.price * (100 - dish.discount)) / 10000) * 100;
}

export const guestView = (o) => ({ id: o.id, number: o.number, table: o.table, items: o.items, total: o.total, saved: o.saved, status: o.status, method: METHODS[o.method], test: o.test, paid: !!o.paidAt });
export const adminView = (o) => ({ ...guestView(o), comment: o.comment ?? '', byHand: o.method === 'place', ready: o.ready ?? [], times: o.times ?? {}, placedAt: o.placedAt ?? o.paidAt, paidAt: o.paidAt, doneAt: o.doneAt });

export const guestBooking = ({ id, date, time, guests, table, name, status }) => ({ id, date, time, guests, table, name, status });
export const adminBooking = (b) => ({ ...guestBooking(b), phone: b.phone, createdAt: b.createdAt, byGuest: !!b.byGuest, sample: !!b.sample });

/** Начало дня, недели, месяца или года. back: на сколько периодов назад, -1 значит следующий. */
const PERIODS = {
  day: (d, back) => d.setDate(d.getDate() - back),
  week: (d, back) => d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7 * back),
  month: (d, back) => d.setMonth(d.getMonth() - back, 1),
  year: (d, back) => d.setFullYear(d.getFullYear() - back, 0, 1),
};
const periodStart = (period, back) => { const d = new Date(); d.setHours(0, 0, 0, 0); PERIODS[period](d, back); return d.getTime(); };

const randomId = (bytes) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

export function text(value, label, max, required = false) {
  const s = String(value ?? '').trim();
  if (required && !s) throw new HttpError(400, `Заполни поле «${label}»`);
  if (s.length > max) throw new HttpError(400, `Поле «${label}» длиннее ${max} символов`);
  return s;
}

export class Store {
  /** menu и settings: с чего начинает новый ресторан. methods: какие способы оплаты включены. */
  constructor(disk, { menu, settings = {}, methods = ['place'] }) {
    this.disk = disk;
    this.methods = methods;
    this.config = this.#load('config', () => ({ restaurantName: 'Ваш ресторан', ...settings }));
    this.menu = this.#load('menu', menu);
    this.orders = this.#load('orders', () => ({ nextNumber: 1, list: [] }));
    this.bookings = disk.load('bookings') ?? { list: [] }; // файл появится с первой записью
  }

  #load(name, initial) {
    const saved = this.disk.load(name);
    if (saved) return saved;
    this[name] = initial();
    this.#save(name);
    return this[name];
  }

  #save(name) { this.disk.save(name, this[name]); }

  // ---------- вид ----------

  look() {
    const { style = '', color = DEFAULT_COLOR, ornament = '', logo = '', cover = '', description = '' } = this.config;
    return { style, color, ornament, logo, cover, description };
  }

  /** Запись на столик. hall: сколько мест за каждым столом, по порядку от окна к входу. */
  booking() {
    const { booking = false, openFrom = '12:00', openTo = '22:00', hall = HALL } = this.config;
    return { booking, openFrom, openTo, hall };
  }

  settings() { return { restaurantName: this.config.restaurantName, ...this.look(), ...this.booking() }; }

  /** Меняет только то, что прислали. */
  saveSettings(input) {
    const next = {};
    if (input.restaurantName !== undefined) next.restaurantName = text(input.restaurantName, 'Название ресторана', 60, true);
    if (input.description !== undefined) next.description = text(input.description, 'Описание', 200);
    if (input.color !== undefined) {
      if (!/^#[0-9a-f]{6}$/i.test(input.color)) throw new HttpError(400, 'Выбери цвет ещё раз');
      next.color = input.color.toLowerCase();
    }
    if (input.ornament !== undefined) {
      if (!Object.hasOwn(ORNAMENTS, input.ornament)) throw new HttpError(400, 'Такого рисунка нет');
      next.ornament = input.ornament;
    }
    if (input.style !== undefined) {
      if (!Object.hasOwn(STYLES, input.style)) throw new HttpError(400, 'Такого стиля нет');
      next.style = input.style;
      if (input.style && input.color === undefined) next.color = STYLES[input.style].color;
    }
    if (input.booking !== undefined) next.booking = input.booking === true;
    for (const key of ['openFrom', 'openTo']) {
      if (input[key] === undefined) continue;
      if (!isTime(input[key])) throw new HttpError(400, 'Время записи должно быть ровно в :00 или :30');
      next[key] = input[key];
    }
    const { openFrom, openTo } = { ...this.booking(), ...next };
    if (minutes(openFrom) >= minutes(openTo)) throw new HttpError(400, 'Последняя запись должна быть позже первой');
    if (input.hall !== undefined) {
      if (!Array.isArray(input.hall) || !input.hall.length || input.hall.length > 40 || !input.hall.every((n) => isInt(n, 1, 20))) throw new HttpError(400, 'Напиши числа мест через запятую: от 1 до 20 за столом, не больше 40 столов');
      next.hall = input.hall;
    }
    Object.assign(this.config, next);
    this.#save('config');
    return this.settings();
  }

  /** kind: logo или cover. Без bytes убирает картинку. */
  setImage(kind, bytes) {
    if (!['logo', 'cover'].includes(kind)) throw new HttpError(404, 'Не найдено');
    this.config[kind] = bytes ? this.#savePicture(bytes) : '';
    this.#save('config');
    return this.settings();
  }

  #savePicture(bytes) {
    const ext = imageType(bytes);
    if (!ext) throw new HttpError(400, 'Нужна картинка в формате JPG, PNG или WebP');
    return this.disk.savePhoto(`${randomId(10)}.${ext}`, bytes);
  }

  // ---------- меню ----------

  /** Всё, что нужно странице гостя. */
  guestMenu() {
    return { restaurant: this.config.restaurantName, look: this.look(), booking: this.booking().booking, methods: Object.fromEntries(this.methods.map((m) => [m, METHODS[m]])), ...this.publicMenu() };
  }

  publicMenu() {
    const dishes = this.menu.dishes.map((d) => ({ ...d, finalPrice: finalPrice(d) }));
    const categories = this.menu.categories.filter((c) => dishes.some((d) => d.category === c));
    return { categories, categoryNames: this.menu.categoryNames ?? {}, dishes };
  }

  saveDish(id, input) {
    const existing = id ? this.menu.dishes.find((d) => d.id === id) : null;
    if (id && !existing) throw new HttpError(404, 'Такого блюда нет');
    const price = Number(input.price);
    const discount = Number(input.discount || 0);
    if (!isInt(price, 100, 100_000_000)) throw new HttpError(400, 'Цена должна быть целым числом от 100 сум');
    if (!isInt(discount, 0, 90)) throw new HttpError(400, 'Скидка должна быть от 0 до 90%');
    const badge = input.badge || '';
    if (badge && !BADGES.includes(badge)) throw new HttpError(400, 'Такой метки нет');
    const words = (list) => (Array.isArray(list) ? list : []).map((x) => text(x, 'Состав', 40)).filter(Boolean).slice(0, 20);
    const dish = {
      id: existing?.id ?? randomId(6),
      category: text(input.category, 'Категория', 40, true),
      name: text(input.name, 'Название', 60, true),
      weight: text(input.weight, 'Порция', 20),
      price,
      discount,
      available: input.available !== false,
      badge,
      photo: existing?.photo ?? '',
      full: input.full === true, // фото без тарелки: в тёмном и белом стиле оно занимает весь экран
      description: text(input.description, 'Описание', 600),
      ingredients: words(input.ingredients),
      tr: Object.fromEntries(TRANSLATIONS.map((lang) => {
        const t = input.tr?.[lang] ?? {};
        return [lang, { name: text(t.name, 'Название', 60), description: text(t.description, 'Описание', 600), ingredients: words(t.ingredients) }];
      })),
    };
    const categoryName = input.categoryName && Object.fromEntries(TRANSLATIONS.map((lang) => [lang, text(input.categoryName[lang], 'Категория', 40)]));
    if (existing) Object.assign(existing, dish);
    else this.menu.dishes.push(dish);
    if (!this.menu.categories.includes(dish.category)) this.menu.categories.push(dish.category);
    if (categoryName) this.menu.categoryNames = { ...this.menu.categoryNames, [dish.category]: categoryName };
    this.#save('menu');
    return { ...dish, finalPrice: finalPrice(dish) };
  }

  deleteDish(id) {
    const i = this.menu.dishes.findIndex((d) => d.id === id);
    if (i < 0) throw new HttpError(404, 'Такого блюда нет');
    this.menu.dishes.splice(i, 1);
    this.#save('menu');
  }

  setPhoto(id, bytes) {
    const dish = this.menu.dishes.find((d) => d.id === id);
    if (!dish) throw new HttpError(404, 'Такого блюда нет');
    dish.photo = this.#savePicture(bytes);
    this.#save('menu');
    return dish.photo;
  }

  // ---------- заказы ----------

  /** Цены и названия берём только из меню на сервере, присланным суммам не верим. Заказ с оплатой на месте сразу уходит на кухню. */
  createOrder({ table, items, method, expectedTotal, comment }) {
    if (!isInt(table, 1, 999)) throw new HttpError(400, 'Укажи номер стола', { code: 'table' });
    const wish = text(comment, 'Комментарий', 200).replace(/\s+/g, ' ');
    if (!this.methods.includes(method)) throw new HttpError(400, 'Выбери способ оплаты');
    if (!Array.isArray(items) || !items.length || items.length > 60) throw new HttpError(400, 'Заказ пустой');
    const wanted = new Map();
    for (const it of items) {
      if (!it || typeof it.id !== 'string' || !isInt(it.qty, 1, 50)) throw new HttpError(400, 'Проверь количество блюд');
      wanted.set(it.id, (wanted.get(it.id) ?? 0) + it.qty);
    }
    const lines = [...wanted].map(([id, qty]) => {
      const d = this.menu.dishes.find((x) => x.id === id);
      if (!d || !d.available) throw new HttpError(409, `${d ? `Закончилось: ${d.name}` : 'Одного из блюд больше нет в меню'}. Убрали из заказа, проверь сумму`, { menuChanged: true, code: 'gone', dishId: id });
      return { dishId: id, name: d.name, qty, price: finalPrice(d), fullPrice: d.price };
    });
    const total = lines.reduce((s, l) => s + l.price * l.qty, 0);
    const full = lines.reduce((s, l) => s + l.fullPrice * l.qty, 0);
    if (expectedTotal !== total) throw new HttpError(409, 'Цены в меню обновились, проверь заказ', { menuChanged: true, code: 'prices' });
    const now = Date.now();
    this.orders.list = this.orders.list.filter((o) => o.status !== 'awaiting_payment' || now - o.createdAt < DAY);
    const order = {
      id: randomId(16),
      number: null, table, items: lines, total, saved: full - total, method, comment: wish,
      test: method !== 'place', status: 'awaiting_payment', createdAt: now, placedAt: null, paidAt: null, doneAt: null,
      ready: [], times: {}, // какие блюда уже зачеркнули и когда сменился этап
    };
    if (method === 'place') this.#place(order);
    this.orders.list.push(order);
    this.#save('orders');
    return order;
  }

  /** Заказ получает номер и появляется на кухне. */
  #place(order) {
    order.number = this.orders.nextNumber++;
    order.status = 'new';
    order.placedAt = Date.now();
  }

  getOrder(id) {
    const order = this.orders.list.find((o) => o.id === id);
    if (!order) throw new HttpError(404, 'Заказ не найден');
    return order;
  }

  /** Подтверждение от платёжной системы. Повторное ничего не меняет: их шлют по нескольку раз. */
  markPaid(id) {
    const order = this.getOrder(id);
    if (order.status !== 'awaiting_payment') return { order, changed: false };
    this.#place(order);
    order.paidAt = order.placedAt;
    this.#save('orders');
    return { order, changed: true };
  }

  /** Официант отмечает, что получил деньги, или снимает отметку, если ошибся. */
  setPaid(id, paid) {
    const order = this.getOrder(id);
    if (order.method !== 'place') throw new HttpError(409, 'Этот заказ оплачен через платёжную систему');
    order.paidAt = paid === true ? Date.now() : null;
    this.#save('orders');
    return order;
  }

  /** Кухня или официант зачёркивает блюдо, которое уже готово или отнесли. */
  setItem(id, dishId, ready) {
    const order = this.getOrder(id);
    if (!order.items.some((i) => i.dishId === dishId)) throw new HttpError(404, 'Такого блюда нет в заказе');
    order.ready = (order.ready ?? []).filter((x) => x !== dishId);
    if (ready === true) order.ready.push(dishId);
    this.#save('orders');
    return order;
  }

  setStatus(id, status) {
    const order = this.getOrder(id);
    if (!STATUSES.includes(status)) throw new HttpError(400, 'Неизвестный статус');
    if (order.status === 'awaiting_payment') throw new HttpError(409, 'Заказ ещё не оплачен');
    // Время прошлых этапов храним, а у тех, что ещё впереди, стираем: заказ могли вернуть назад.
    const step = STATUSES.indexOf(status);
    const times = Object.fromEntries(Object.entries(order.times ?? {}).filter(([s]) => STATUSES.indexOf(s) <= step));
    if (status !== 'new') times[status] ??= Date.now();
    Object.assign(order, { status, times, doneAt: CLOSED.includes(status) ? Date.now() : null });
    this.#save('orders');
    return order;
  }

  // ---------- запись на столик ----------

  /** Что видит гость: дни, время и занятые столы. Чужих имён и телефонов здесь нет. */
  bookingDays() {
    const { booking, hall, ...hours } = this.booking();
    if (!booking) throw new HttpError(403, 'Запись на столик сейчас закрыта', { code: 'bookOff' });
    return { today: dayFrom(0), hall, days: openDays(this.bookings.list, hours) };
  }

  /** table: столик с плана зала. Без него подбираем сами. */
  book(input) {
    const { hall, days } = this.bookingDays();
    const name = text(input.name, 'Имя', 40, true);
    const phone = text(input.phone, 'Телефон', 24, true);
    if (!/^[+\d\s()-]+$/.test(phone) || !isInt(phone.replace(/\D/g, '').length, 9, 15)) throw new HttpError(400, 'Проверь номер телефона', { code: 'phone' });
    if (!isInt(input.guests, 1, Math.max(...hall))) throw new HttpError(400, 'Проверь, сколько вас будет');
    const slot = days.find((d) => d.date === input.date)?.times.find((t) => t.time === input.time);
    if (!slot) throw new HttpError(409, 'На это время уже не записаться, выбери другое', { code: 'late' });
    const table = input.table ?? bestTable(hall, input.guests, slot.busy);
    if (!isInt(table, 1, hall.length) || hall[table - 1] < input.guests || slot.busy.includes(table)) throw new HttpError(409, 'Этот столик только что заняли, выбери другой или другое время', { code: 'taken' });
    const booking = { id: randomId(16), name, phone, date: input.date, time: input.time, guests: input.guests, table, status: 'new', createdAt: Date.now() };
    const oldest = dayFrom(-KEEP_DAYS);
    this.bookings.list = this.bookings.list.filter((b) => b.date >= oldest);
    this.bookings.list.push(booking);
    this.#save('bookings');
    return booking;
  }

  getBooking(id) {
    const booking = this.bookings.list.find((b) => b.id === id);
    if (!booking) throw new HttpError(404, 'Запись не найдена');
    return booking;
  }

  /** Гость передумал: стол снова свободен. */
  cancelBooking(id) {
    const booking = this.getBooking(id);
    if (booking.status === 'came') throw new HttpError(409, 'Эту запись уже не отменить');
    if (booking.status !== 'cancelled') Object.assign(booking, { status: 'cancelled', byGuest: true });
    this.#save('bookings');
    return booking;
  }

  setBooking(id, status) {
    const booking = this.getBooking(id);
    if (!BOOKING_STATUSES.includes(status)) throw new HttpError(400, 'Неизвестный статус');
    const again = booking.status === 'cancelled' && status !== 'cancelled';
    if (again && this.bookings.list.some((b) => b !== booking && b.status !== 'cancelled' && b.date === booking.date && b.table === booking.table && Math.abs(minutes(b.time) - minutes(booking.time)) < 120)) throw new HttpError(409, 'Этот столик уже отдали другим гостям');
    Object.assign(booking, { status, byGuest: false });
    this.#save('bookings');
    return booking;
  }

  /** Записи со вчерашнего дня и дальше, по порядку. */
  adminBookings() {
    const from = dayFrom(-1);
    return this.bookings.list.filter((b) => b.date >= from).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  }

  /** Сводка для панели: сколько заказов сегодня, на какую сумму и сколько ждут ответа. */
  today() {
    const list = this.orders.list.filter((o) => !['awaiting_payment', 'cancelled'].includes(o.status));
    const fresh = list.filter((o) => (o.placedAt ?? o.paidAt) >= new Date().setHours(0, 0, 0, 0));
    return { orders: fresh.length, total: fresh.reduce((s, o) => s + o.total, 0), waiting: list.filter((o) => o.status === 'new').length };
  }

  /** Дашборд за день, неделю, месяц или год. back: 0 значит текущий период, 1 прошлый и так далее. */
  stats(period, back = 0) {
    if (!Object.hasOwn(PERIODS, period) || !isInt(back, 0, 1000)) throw new HttpError(400, 'Выбери период');
    const now = Date.now();
    const [from, to, pastFrom] = [back, back - 1, back + 1].map((n) => periodStart(period, n));
    // Текущий период ещё не кончился, поэтому и прошлый берём до этого же дня и часа.
    const pastTo = Math.min(from, pastFrom + (Math.min(now, to) - from));
    const at = (o) => o.placedAt ?? o.paidAt;
    const within = (list, a, b) => list.filter((o) => at(o) >= a && at(o) < b);
    const placed = this.orders.list.filter((o) => o.status !== 'awaiting_payment');
    const real = placed.filter((o) => o.status !== 'cancelled');
    const first = placed.reduce((min, o) => Math.min(min, at(o)), Infinity);
    const list = within(real, from, to);
    // Сравниваем, только если ресторан уже работал весь прошлый период: иначе рост будет ненастоящим.
    const past = first < pastFrom + DAY ? within(real, pastFrom, pastTo) : null;
    const totalOf = (orders) => orders.reduce((s, o) => s + o.total, 0);

    const summary = (orders) => {
      const total = totalOf(orders);
      const waits = orders.filter((o) => o.times?.ready).map((o) => (o.times.ready - at(o)) / 60_000).sort((a, b) => a - b);
      // Середина, а не среднее: один забытый на ночь заказ не испортит цифру.
      return { orders: orders.length, total, average: orders.length ? Math.round(total / orders.length / 100) * 100 : 0, minutes: waits.length ? Math.round(waits[Math.floor(waits.length / 2)]) : null };
    };

    // Точки графика: часы, дни или месяцы.
    const points = [];
    for (const d = new Date(from); d.getTime() < to;) {
      points.push({ at: d.getTime(), total: 0, orders: 0 });
      if (period === 'day') d.setHours(d.getHours() + 1); else if (period === 'year') d.setMonth(d.getMonth() + 1); else d.setDate(d.getDate() + 1);
    }
    const hours = Array(24).fill(0);
    const tables = new Map();
    for (const o of list) {
      const point = points.findLast((p) => p.at <= at(o));
      point.total += o.total;
      point.orders++;
      hours[new Date(at(o)).getHours()]++;
      const t = tables.get(o.table) ?? tables.set(o.table, { table: o.table, orders: 0, total: 0 }).get(o.table);
      t.orders++;
      t.total += o.total;
    }

    const sold = (orders) => {
      const map = new Map();
      for (const i of orders.flatMap((o) => o.items)) {
        const d = map.get(i.dishId) ?? map.set(i.dishId, { id: i.dishId, name: i.name, qty: 0, total: 0 }).get(i.dishId);
        d.qty += i.qty;
        d.total += i.qty * i.price;
      }
      return map;
    };
    const dishes = sold(list);
    const pastDishes = past && sold(past);
    const categories = new Map();
    for (const d of dishes.values()) {
      const inMenu = this.menu.dishes.find((x) => x.id === d.id);
      const name = inMenu?.category ?? 'Убрано из меню';
      categories.set(name, (categories.get(name) ?? 0) + d.total);
      Object.assign(d, { name: inMenu?.name ?? d.name, photo: inMenu?.photo ?? '', before: pastDishes ? pastDishes.get(d.id)?.qty ?? 0 : null });
    }
    const cancelled = within(placed, from, to).filter((o) => o.status === 'cancelled');
    const unpaid = list.filter((o) => !o.paidAt);
    const portions = list.flatMap((o) => o.items).reduce((s, i) => s + i.qty, 0);
    return {
      period, back, from, to, earlier: first < from, points, hours, now: summary(list), before: past && summary(past),
      saved: list.reduce((s, o) => s + (o.saved ?? 0), 0),
      perOrder: list.length ? Math.round((portions / list.length) * 10) / 10 : 0,
      cancelled: { orders: cancelled.length, total: totalOf(cancelled) },
      unpaid: { orders: unpaid.length, total: totalOf(unpaid) },
      tables: [...tables.values()].sort((a, b) => b.total - a.total).slice(0, 5),
      dishes: [...dishes.values()].sort((a, b) => b.qty - a.qty).slice(0, 5),
      rare: this.menu.dishes.filter((d) => d.available).map((d) => ({ id: d.id, name: d.name, photo: d.photo, qty: dishes.get(d.id)?.qty ?? 0 })).sort((a, b) => a.qty - b.qty).slice(0, 4),
      categories: [...categories].map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total),
      sample: list.some((o) => o.sample),
    };
  }

  /** Все открытые заказы, а также отданные и отменённые за последние сутки. */
  adminOrders() {
    const since = Date.now() - DAY;
    return this.orders.list.filter((o) => o.status !== 'awaiting_payment' && (!CLOSED.includes(o.status) || o.doneAt > since));
  }
}

function imageType(b) {
  const at = (i, ...want) => want.every((x, k) => b[i + k] === x);
  if (b.length < 12) return null;
  if (at(0, 0xff, 0xd8, 0xff)) return 'jpg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'webp'; // RIFF….WEBP
  return null;
}
