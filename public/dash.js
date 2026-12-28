// Дашборд админки: главные цифры, сумма по дням, доли категорий, популярные блюда и время заказов.
import { $, esc, num, sum, icon } from './ui.js';
import { ramp } from './look.js';

const PERIODS = { day: 'День', week: 'Неделя', month: 'Месяц', year: 'Год' };
// Текущий период ещё идёт, поэтому сравнение тоже до этого же часа или дня.
const VERSUS = {
  day: ['со вчерашним днём до этого же часа', 'с предыдущим днём'], week: ['с прошлой неделей до этого же дня', 'с предыдущей неделей'],
  month: ['с прошлым месяцем до этого же дня', 'с предыдущим месяцем'], year: ['с прошлым годом до этого же дня', 'с предыдущим годом'],
};

const dayName = (time, month = 'long') => new Date(time).toLocaleDateString('ru-RU', { day: 'numeric', month }).replace('.', '');
/** 22–28 декабря или 29 ноября – 5 декабря. */
function range(a, b) {
  const [from, to] = [new Date(a), new Date(b)];
  return from.getMonth() === to.getMonth() ? `${from.getDate()}–${dayName(b)}` : `${dayName(a)} – ${dayName(b)}`;
}
const waitText = (min) => (min < 60 ? `${min} мин` : `${Math.floor(min / 60)} ч ${min % 60} мин`);
const percent = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);
const plural = (n, one, few, many) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? one : a > 1 && a < 5 && (b < 12 || b > 14) ? few : many; };
const ordersText = (n) => `${num(n)} ${plural(n, 'заказ', 'заказа', 'заказов')}`;
/** Коротко, для осей и центра диаграммы: 850 тыс., 1,2 млн. */
const short = (n) => (n >= 1e6 ? `${String(Math.round(n / 1e5) / 10).replace('.', ',')} млн` : n >= 1000 ? `${num(Math.round(n / 1000))} тыс.` : num(n));

/** Изменение к прошлому периоду. lowerIsBetter: для времени готовки меньше значит лучше. */
function delta(now, before, { unit = '%', lowerIsBetter = false } = {}) {
  if (before === null || before === undefined || now === null || (unit === '%' && !before)) return '';
  const diff = unit === '%' ? Math.round((now / before - 1) * 1000) / 10 : now - before;
  if (!diff) return '<span class="delta">как и раньше</span>';
  const good = diff > 0 !== lowerIsBetter;
  return `<span class="delta ${good ? 'good' : 'bad'}">${icon(diff > 0 ? 'up' : 'down')}${diff > 0 ? '+' : '−'}${String(Math.abs(diff)).replace('.', ',')}${unit === '%' ? '%' : ` ${unit}`}</span>`;
}

const tile = (pic, label, value, change) => `<section class="tile">${icon(pic)}<h3>${label}</h3><strong>${value}</strong>${change}</section>`;

function greeting() {
  const h = new Date().getHours();
  return h >= 5 && h < 12 ? 'Доброе утро' : h >= 12 && h < 17 ? 'Добрый день' : 'Добрый вечер';
}

const capital = (word) => word[0].toUpperCase() + word.slice(1);
const inRu = (time, options) => new Date(time).toLocaleDateString('ru-RU', options);

function titleOf({ period, back, from, to }) {
  if (period === 'day') return back > 1 ? `${dayName(from)}, ${inRu(from, { weekday: 'long' })}` : `${back ? 'Вчера' : 'Сегодня'}, ${dayName(from)}`;
  if (period === 'week') return range(from, to - 1);
  if (period === 'month') return `${capital(inRu(from, { month: 'long' }))} ${new Date(from).getFullYear()}`;
  return `${new Date(from).getFullYear()} год`;
}

/** Точки графика с подписями. Будущее не рисуем, но место под него на оси оставляем. */
function pointsOf({ period, points }) {
  const names = {
    day: (t) => { const h = new Date(t).getHours(); return [`${h}:00–${h + 1}:00`, `${h}:00`]; },
    week: (t) => [`${capital(inRu(t, { weekday: 'long' }))}, ${dayName(t)}`, `${inRu(t, { weekday: 'short' })} ${new Date(t).getDate()}`],
    month: (t) => [dayName(t), String(new Date(t).getDate())],
    year: (t) => [capital(inRu(t, { month: 'long' })), inRu(t, { month: 'short' }).replace('.', '')],
  };
  let list = points.map((p) => { const [name, axis] = names[period](p.at); return { ...p, name, axis, future: p.at > Date.now() }; });
  if (period === 'day') { // ночью ресторан закрыт, пустые часы по краям не показываем
    const busy = list.map((p, i) => (p.orders ? i : -1)).filter((i) => i >= 0);
    list = list.slice(Math.min(9, busy[0] ?? 9), Math.max(22, busy.at(-1) ?? 22) + 1);
  }
  return list;
}

const bars = (rows) => `<ul class="parts">${rows.map(({ name, note, share, value }) => `<li><span>${name}${note ? `<small>${note}</small>` : ''}</span><i><i style="width:${share}%"></i></i><b>${value}</b></li>`).join('')}</ul>`;
const NOTHING = '<p class="none">Заказов за это время не было.</p>';

export function dashHtml(s, look) {
  const { now, before } = s;
  const colors = ramp(look.color);
  // Больше пяти долей в круге не прочитать, мелкие собираем вместе.
  const parts = s.categories.length > 5 ? [...s.categories.slice(0, 4), { name: 'Остальные', total: s.categories.slice(4).reduce((a, c) => a + c.total, 0) }] : s.categories;
  const busiest = s.hours.indexOf(Math.max(...s.hours));
  const hoursOf = (a, b) => s.hours.filter((_, h) => (a < b ? h >= a && h < b : h >= a || h < b)).reduce((x, n) => x + n, 0);
  const times = [['Утро', 5, 12], ['День', 12, 17], ['Вечер', 17, 22], ['Ночь', 22, 5]].map(([name, a, b]) => { const p = percent(hoursOf(a, b), now.orders); return { name, note: `${a}:00–${b}:00`, share: p, value: `${p}%` }; });
  const unit = { day: 'часам', week: 'дням', month: 'дням', year: 'месяцам' }[s.period];
  const rows = pointsOf(s);
  const more = [
    ['Самый загруженный час', now.orders ? `${busiest}:00–${busiest + 1}:00` : 'Нет данных', now.orders ? ordersText(s.hours[busiest]) : ''],
    ['Порций в одном заказе', String(s.perOrder).replace('.', ','), ''],
    ['Скидки гостям', sum(s.saved), ''],
    ['Ещё не оплачено', s.unpaid.orders ? sum(s.unpaid.total) : 'Всё оплачено', s.unpaid.orders ? ordersText(s.unpaid.orders) : ''],
    ['Отменено', s.cancelled.orders ? sum(s.cancelled.total) : 'Ничего', s.cancelled.orders ? ordersText(s.cancelled.orders) : ''],
  ];
  const topTable = s.tables[0]?.total ?? 0;
  return `<div class="dash-head"><h2>${greeting()}</h2><div class="segments" role="group" aria-label="Период">${Object.entries(PERIODS).map(([id, name]) => `<button type="button" data-act="period" data-period="${id}" aria-pressed="${id === s.period}">${name}</button>`).join('')}</div>
<div class="dates"><button type="button" data-act="earlier" aria-label="Раньше"${s.earlier ? '' : ' disabled'}>${icon('back')}</button><b aria-live="polite">${titleOf(s)}</b><button type="button" data-act="later" aria-label="Позже"${s.back ? '' : ' disabled'}>${icon('fwd')}</button></div>
<p>${before ? `Сравниваем ${VERSUS[s.period][s.back ? 1 : 0]}.` : 'Сравнение появится, когда накопятся заказы за прошлый период.'}</p></div>
${s.sample ? '<p class="sample">Здесь есть примерные заказы, они добавлены для просмотра.</p>' : ''}
<div class="tiles">${tile('wallet', 'Сумма заказов', sum(now.total), delta(now.total, before?.total))}${tile('receipt', 'Заказы', num(now.orders), delta(now.orders, before?.orders))}${tile('bars', 'Средний чек', sum(now.average), delta(now.average, before?.average))}${tile('clock', 'Готовим обычно', now.minutes === null ? 'Нет данных' : waitText(now.minutes), delta(now.minutes, before?.minutes, { unit: 'мин', lowerIsBetter: true }))}</div>
<div class="panels"><section class="panel"><h3>Сумма по ${unit}</h3><div class="trend" id="trend" tabindex="0" role="img" aria-label="График суммы заказов, ${titleOf(s)}. Все значения есть в таблице ниже."></div>
<details class="days"><summary>Показать таблицей</summary><table><thead><tr><th>Когда</th><th>Заказы</th><th>Сумма</th></tr></thead><tbody>${rows.filter((p) => !p.future).reverse().map((p) => `<tr><td>${p.name}</td><td>${num(p.orders)}</td><td>${sum(p.total)}</td></tr>`).join('')}</tbody></table></details></section>
<section class="panel"><h3>По категориям</h3>${parts.length ? `<div class="share">${donut(parts, now.total, colors)}<ul>${parts.map((c, i) => `<li data-part="${i}"><i style="background:${colors[i]}"></i><span>${esc(c.name)}<small>${sum(c.total)}</small></span><b>${percent(c.total, now.total)}%</b></li>`).join('')}</ul></div>` : NOTHING}</section>
<section class="panel"><h3>Популярные блюда</h3>${s.dishes.length ? `<ul class="best">${s.dishes.map((d) => `<li><img src="${esc(d.photo || 'img/plate.svg')}" alt="" loading="lazy"><span>${esc(d.name)}<small>${sum(d.total)}</small></span><b>${num(d.qty)}\u00a0шт.${delta(d.qty, d.before)}</b></li>`).join('')}</ul>` : NOTHING}</section>
<section class="panel"><h3>Ещё цифры</h3><dl class="more">${more.map(([name, value, note]) => `<div><dt>${name}</dt><dd>${value}${note ? `<small>${note}</small>` : ''}</dd></div>`).join('')}</dl></section></div>
<div class="panels three"><section class="panel"><h3>Когда заказывают</h3>${now.orders ? bars(times) : NOTHING}</section>
<section class="panel"><h3>Столы по сумме</h3>${s.tables.length ? bars(s.tables.map((t) => ({ name: `Стол ${t.table}`, note: ordersText(t.orders), share: percent(t.total, topTable), value: short(t.total) }))) : NOTHING}</section>
<section class="panel"><h3>Реже всего берут</h3>${now.orders >= 10 && s.rare.length ? `<ul class="best">${s.rare.map((d) => `<li><img src="${esc(d.photo || 'img/plate.svg')}" alt="" loading="lazy"><span>${esc(d.name)}</span><b>${num(d.qty)}\u00a0шт.</b></li>`).join('')}</ul><p class="hint">Попробуй обновить фото, дать скидку или убрать блюдо из меню.</p>` : '<p class="none">Появится, когда будет хотя бы 10 заказов.</p>'}</section></div>`;
}

// ---------- круговая диаграмма ----------

function donut(parts, whole, colors) {
  const R = 62, ring = 2 * Math.PI * R;
  const gap = parts.filter((p) => p.total).length > 1 ? 2 : 0; // просвет между долями вместо обводки
  let from = 0;
  const arcs = parts.map((p, i) => {
    const length = (p.total / whole) * ring;
    const arc = `<circle data-part="${i}" cx="80" cy="80" r="${R}" stroke="${colors[i]}" stroke-dasharray="${Math.max(0.5, length - gap).toFixed(2)} ${ring.toFixed(2)}" stroke-dashoffset="${(-from).toFixed(2)}"/>`;
    from += length;
    return arc;
  }).join('');
  return `<div class="donut" data-total="${esc(short(whole))}"><svg viewBox="0 0 160 160" aria-hidden="true"><g transform="rotate(-90 80 80)">${arcs}</g></svg><p><b>${short(whole)}</b><span>сум</span></p></div>`;
}

// ---------- график по дням ----------

/** Круглый шаг оси, чтобы делений было около четырёх. */
function ticks(max) {
  const raw = (max || 1000) / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * power).find((x) => x >= raw);
  return Array.from({ length: Math.ceil((max || 1000) / step) + 1 }, (_, i) => i * step);
}

/** Плавная линия, которая не выходит за сами значения: иначе между днями появились бы ложные пики. */
function smooth(p) {
  const n = p.length;
  const slope = p.slice(1).map((b, i) => (b.y - p[i].y) / (b.x - p[i].x));
  const t = p.map((_, i) => (i === 0 ? slope[0] : i === n - 1 ? slope[n - 2] : slope[i - 1] * slope[i] <= 0 ? 0 : (2 * slope[i - 1] * slope[i]) / (slope[i - 1] + slope[i])));
  return p.slice(1).reduce((d, b, i) => {
    const a = p[i], h = (b.x - a.x) / 3;
    return `${d}C${(a.x + h).toFixed(1)} ${(a.y + t[i] * h).toFixed(1)} ${(b.x - h).toFixed(1)} ${(b.y - t[i + 1] * h).toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  }, `M${p[0].x.toFixed(1)} ${p[0].y.toFixed(1)}`);
}

function drawTrend(box, all) {
  const live = all.filter((p) => !p.future);
  const W = box.clientWidth, phone = W < 520, H = phone ? 270 : 326, left = phone ? 56 : 62, right = 14, top = 88, bottom = 30; // сверху место для подсказки
  const scale = ticks(Math.max(0, ...live.map((p) => p.total)));
  const x = (i) => left + (i * (W - left - right)) / (all.length - 1);
  const y = (v) => H - bottom - (v / scale.at(-1)) * (H - top - bottom);
  const points = live.map((p, i) => ({ x: x(i), y: y(p.total) }));
  const line = points.length > 1 ? smooth(points) : '';
  const each = Math.ceil(all.length / Math.max(2, Math.floor((W - left) / 46)));
  box.innerHTML = `<svg width="${W}" height="${H}" aria-hidden="true"><defs><linearGradient id="wash" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--main)" stop-opacity=".2"/><stop offset="1" stop-color="var(--main)" stop-opacity=".02"/></linearGradient></defs>
${scale.map((v) => `<path class="grid" d="M${left} ${y(v)}H${W - right}"/><text x="${left - 8}" y="${y(v) + 4}" text-anchor="end">${short(v)}</text>`).join('')}
${all.map((p, i) => (i % each === 0 ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${p.axis}</text>` : '')).join('')}
${line ? `<path d="${line}V${y(0)}H${left}Z" fill="url(#wash)"/><path class="line" d="${line}"/>` : ''}
<path class="cross"/><circle class="dot" r="5"/></svg><div class="tip"><span></span><b></b><span></span></div>`;

  const tip = $('.tip', box);
  const best = live.reduce((m, p, i) => (p.total > live[m].total ? i : m), 0);
  let shown = best;
  const show = (i, note = '') => {
    shown = i;
    const [name, value, orders] = tip.children;
    name.textContent = note ? `${note}: ${live[i].name}` : live[i].name;
    value.textContent = sum(live[i].total);
    orders.textContent = ordersText(live[i].orders);
    $('.cross', box).setAttribute('d', `M${points[i].x} ${points[i].y}V${y(0)}`);
    $('.dot', box).setAttribute('cx', points[i].x);
    $('.dot', box).setAttribute('cy', points[i].y);
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.min(W - half - 2, Math.max(half + 2, points[i].x))}px`;
    tip.style.top = `${Math.max(0, points[i].y - tip.offsetHeight - 14)}px`;
  };
  if (!live[best]?.total) { for (const el of [tip, $('.dot', box)]) el.style.display = 'none'; return; }
  const rest = () => show(best, 'Больше всего');
  rest();
  const nearest = (e) => Math.max(0, Math.min(live.length - 1, Math.round(((e.clientX - box.getBoundingClientRect().left - left) / (W - left - right)) * (all.length - 1))));
  box.onpointermove = box.onpointerdown = (e) => show(nearest(e));
  box.onpointerleave = rest;
  box.onblur = rest;
  box.onkeydown = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    show(Math.max(0, Math.min(live.length - 1, shown + step)));
  };
}

let watcher = null;

/** Оживляет уже вставленный дашборд. */
export function wakeDash(root, s) {
  const box = $('#trend', root);
  let width = 0;
  watcher?.disconnect();
  const draw = () => { if (box.clientWidth && box.clientWidth !== width) { width = box.clientWidth; drawTrend(box, pointsOf(s)); } };
  draw();
  watcher = new ResizeObserver(draw);
  watcher.observe(box);

  // Наведение на долю или строку показывает её сумму в центре.
  const share = $('.share', root);
  if (!share) return;
  const center = $('.donut p b', share);
  const pick = (e) => {
    const id = e.type === 'pointerleave' ? undefined : e.target.closest('[data-part]')?.dataset.part;
    share.toggleAttribute('data-picked', id !== undefined);
    for (const el of share.querySelectorAll('[data-part]')) el.classList.toggle('on', el.dataset.part === id);
    center.textContent = id === undefined ? $('.donut', share).dataset.total : short(s.categories.length > 5 && id === '4' ? s.categories.slice(4).reduce((a, c) => a + c.total, 0) : s.categories[id].total);
  };
  share.addEventListener('pointerover', pick);
  share.addEventListener('pointerleave', pick);
}
