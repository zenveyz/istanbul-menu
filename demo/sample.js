// Примерные заказы за прошлые дни, чтобы дашборд было на что посмотреть. Помечены полем sample.
import { finalPrice } from '../lib/store.js';

const HOURS = { 9: 3, 10: 4, 11: 4, 12: 7, 13: 9, 14: 6, 15: 4, 16: 4, 17: 5, 18: 7, 19: 9, 20: 8, 21: 5, 22: 2 };

/** Одинаковый seed даёт одинаковые заказы. perDay: сколько заказов в обычный день. */
export function sampleOrders(dishes, { days, perDay, tables = 10, seed = 7 }) {
  let state = seed;
  const random = () => { state = (state * 1664525 + 1013904223) % 4294967296; return state / 4294967296; };
  const pick = (weights) => { let r = random() * weights.reduce((s, w) => s + w, 0); return weights.findIndex((w) => (r -= w) < 0); };
  const popular = dishes.map((d, i) => (d.badge === 'hit' ? 5 : 1.2 + ((i * 7) % 5) * 0.6));
  const hours = Object.keys(HOURS).map(Number);
  const now = Date.now();
  const list = [];
  for (let back = days - 1; back >= 0; back--) {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - back);
    const weekend = [0, 5, 6].includes(date.getDay()) ? 1.35 : 0.9;
    const growth = 0.72 + 0.45 * (1 - back / days);
    const count = Math.max(1, Math.round(perDay * weekend * growth * (0.8 + random() * 0.4)));
    for (let k = 0; k < count; k++) {
      const placedAt = date.getTime() + (hours[pick(Object.values(HOURS))] * 60 + Math.floor(random() * 60)) * 60_000;
      const chosen = new Set(Array.from({ length: 1 + pick([4, 5, 3, 1]) }, () => pick(popular)));
      const items = [...chosen].map((i) => ({ dishId: dishes[i].id, name: dishes[i].name, qty: random() < 0.3 ? 2 : 1, price: finalPrice(dishes[i]), fullPrice: dishes[i].price }));
      const cancelled = random() < 0.03;
      const cooking = placedAt + (1 + random() * 3) * 60_000;
      const ready = cooking + (7 + random() * 11 + (back / days) * 3) * 60_000;
      const done = ready + (1 + random() * 4) * 60_000;
      if (done + 15 * 60_000 > now) continue;
      const total = items.reduce((s, i) => s + i.price * i.qty, 0);
      list.push({
        id: '', number: 0, table: 1 + Math.floor(random() * tables), items, total, saved: items.reduce((s, i) => s + (i.fullPrice - i.price) * i.qty, 0),
        method: 'place', comment: '', test: false, status: cancelled ? 'cancelled' : 'done', createdAt: placedAt, placedAt,
        paidAt: cancelled ? null : done + 10 * 60_000, doneAt: cancelled ? cooking : done,
        ready: [], times: cancelled ? { cancelled: cooking } : { cooking, ready, done }, sample: true,
      });
    }
  }
  return list.sort((a, b) => a.placedAt - b.placedAt).map((o, i) => ({ ...o, id: `sample-${i + 1}`, number: i + 1 }));
}
