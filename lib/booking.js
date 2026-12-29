// Запись на столик: какие дни и часы открыты и какие столы в это время уже заняты.
export const BOOKING_STATUSES = ['new', 'confirmed', 'came', 'cancelled'];
export const HALL = [2, 2, 4, 4, 6, 4, 2, 8]; // сколько мест за каждым столом, пока ресторан не указал своё
export const KEEP_DAYS = 60; // дольше имена и телефоны гостей не храним
const AHEAD = 14; // на сколько дней вперёд можно записаться
const STAY = 120; // на сколько минут держим стол за гостем
const STEP = 30;

const pad = (n) => String(n).padStart(2, '0');
export const minutes = (time) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };
export const isTime = (v) => typeof v === 'string' && /^([01]\d|2[0-3]):(00|30)$/.test(v);
export const dateOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** День через n дней от сегодня, может быть и в прошлом. */
export const dayFrom = (n, now = new Date()) => dateOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));

/** Дни вперёд, в каждом время и занятые столы. Время, которое уже прошло, не показываем. */
export function openDays(list, { openFrom, openTo }, now = new Date()) {
  const live = list.filter((b) => b.status !== 'cancelled');
  const passed = now.getHours() * 60 + now.getMinutes();
  return Array.from({ length: AHEAD }, (_, i) => {
    const date = dayFrom(i, now);
    const taken = live.filter((b) => b.date === date);
    const times = [];
    for (let at = minutes(openFrom); at <= minutes(openTo); at += STEP) {
      if (i || at > passed) times.push({ time: `${pad(Math.floor(at / 60))}:${pad(at % 60)}`, busy: taken.filter((b) => Math.abs(minutes(b.time) - at) < STAY).map((b) => b.table) });
    }
    return { date, times };
  }).filter((d) => d.times.length);
}

/** Самый маленький свободный стол, за который все поместятся. */
export const bestTable = (hall, guests, busy) => hall.map((seats, i) => ({ seats, table: i + 1 })).filter((t) => t.seats >= guests && !busy.includes(t.table)).sort((a, b) => a.seats - b.seats)[0]?.table ?? null;
