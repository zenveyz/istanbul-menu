// Запись на столик в меню гостя. Вид зависит от стиля ресторана: колёсики, план зала или обычная форма.
import { $, esc, icon, api } from './ui.js';

const LOCALES = { ru: 'ru-RU', uz: 'uz-UZ', en: 'en-GB' };
const ROW = 52; // высота строки в колёсике, такая же в skins.css
const dateOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const nextDay = (date) => { const d = new Date(`${date}T12:00`); d.setDate(d.getDate() + 1); return dateOf(d); };
const digits = (v) => v.replace(/\D/g, '').length;

/** a: страница меню. Возвращает действия для кнопок и запись гостя, если она уже есть. */
export function createBook(a) {
  const box = $('#book');
  let info = null; // дни, время и занятые столы с сервера
  let pick = {};
  let who = { name: a.store.get('book-name', ''), phone: a.store.get('book-phone', '') };
  let mine = null;
  let problem = '';
  let busy = false;

  const text = () => a.t.book;
  const kind = () => ({ pome: 'wheels', bazaar: 'plan' })[a.menu.look.style] ?? 'form';
  const today = () => info?.today ?? dateOf(new Date());
  function dayName(date) {
    if (date === today()) return text().today;
    if (date === nextDay(today())) return text().tomorrow;
    return new Intl.DateTimeFormat(LOCALES[a.lang], { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${date}T12:00`)).replace(/\.$/, '');
  }

  const day = () => info.days.find((d) => d.date === pick.date);
  const slot = () => day()?.times.find((x) => x.time === pick.time);
  const most = () => Math.max(...info.hall);
  /** Есть ли в это время стол, за который все поместятся. */
  const hasTable = (s) => info.hall.some((seats, i) => seats >= pick.guests && !s.busy.includes(i + 1));
  const ready = () => who.name.trim() && digits(who.phone) >= 9 && digits(who.phone) <= 15;

  /** После смены дня или числа гостей выбранное время могло пропасть. */
  function settle() {
    if (!day()) pick.date = info.days[0].date;
    if (!slot()) pick.time = (day().times.find((x) => x.time >= '19:00' && hasTable(x)) ?? day().times.find(hasTable) ?? day().times[0]).time;
    if (pick.table && (slot().busy.includes(pick.table) || info.hall[pick.table - 1] < pick.guests)) pick.table = null;
  }

  // ---------- части окна ----------

  const stepper = () => `<div class="bk-guests"><span aria-live="polite">${text().guests(pick.guests)}</span><div><button type="button" data-act="bk-less" aria-label="${a.t.fewer}"${pick.guests > 1 ? '' : ' disabled'}>${icon('minus')}</button><button type="button" data-act="bk-more" aria-label="${a.t.more}"${pick.guests < (pick.table && kind() === 'plan' ? info.hall[pick.table - 1] : most()) ? '' : ' disabled'}>${icon('plus')}</button></div></div>`;
  const days = () => `<div class="bk-days" role="group" aria-label="${text().day}">${info.days.map((d) => `<button type="button" data-act="bk-day" data-date="${d.date}" aria-pressed="${d.date === pick.date}">${esc(dayName(d.date))}</button>`).join('')}</div>`;
  const times = () => `<div class="bk-times" role="group" aria-label="${text().time}">${day().times.map((x) => `<button type="button" data-act="bk-time" data-time="${x.time}" aria-pressed="${x.time === pick.time}"${kind() === 'plan' || hasTable(x) ? '' : ` disabled title="${text().busy}"`}>${x.time}</button>`).join('')}</div>`;

  /** Столы по порядку от окна к входу: в ряд встают, пока хватает места. */
  function plan() {
    const rows = [];
    let room = 0;
    info.hall.forEach((seats, i) => {
      const size = seats <= 2 ? 1 : seats <= 4 ? 1.15 : seats <= 6 ? 1.3 : 2.4;
      if (!rows.length || room + size > 3.7) { rows.push([]); room = 0; }
      room += size;
      rows.at(-1).push({ seats, size, n: i + 1, busy: slot().busy.includes(i + 1) });
    });
    return `<div class="hall"><span class="hall-side">${text().windows}</span>${rows.map((r) => `<div class="hall-row">${r.map((x) => `<button type="button" data-act="bk-table" data-table="${x.n}" class="${x.seats > 4 && x.seats <= 6 ? 'circle' : ''}" style="flex-grow:${x.size}" aria-label="${text().table(x.n, x.seats)}${x.busy ? `, ${text().busy}` : ''}" aria-pressed="${x.n === pick.table}"${x.busy ? ' disabled' : ''}>${x.busy ? text().busy : text().seats(x.seats)}</button>`).join('')}</div>`).join('')}<span class="hall-side">${text().door}</span></div>`;
  }

  const wheelLists = () => [
    [text().day, info.days.map((d) => ({ value: d.date, name: dayName(d.date) }))],
    [text().time, day().times.map((x) => ({ value: x.time, name: x.time, off: !hasTable(x) }))],
    [text().people, Array.from({ length: most() }, (_, i) => ({ value: i + 1, name: text().guests(i + 1) }))],
  ];
  const wheelValue = (i) => [pick.date, pick.time, pick.guests][i];
  const wheel = ([label, items], i) => `<div class="wheel" data-wheel="${i}" role="group" aria-label="${label}"><i></i>${items.map((x) => `<button type="button" data-act="bk-wheel" data-wheel-index="${i}" data-value="${x.value}"${x.off ? ' class="off"' : ''}>${esc(x.name)}</button>`).join('')}<i></i></div>`;

  function markWheel(el) {
    const list = [...el.querySelectorAll('button')];
    const now = list.findIndex((b) => b.dataset.value === String(wheelValue(Number(el.dataset.wheel))));
    list.forEach((b, k) => { b.dataset.far = Math.min(2, Math.abs(k - now)); b.setAttribute('aria-pressed', k === now); });
    return now;
  }
  function setWheels() {
    const lists = wheelLists();
    $('.wheels', box).innerHTML = `<b aria-hidden="true"></b>${lists.map(wheel).join('')}`;
    box.querySelectorAll('.wheel').forEach((el) => {
      const i = Number(el.dataset.wheel);
      el.scrollTop = markWheel(el) * ROW;
      el.addEventListener('scroll', () => {
        const items = lists[i][1];
        const { value } = items[Math.max(0, Math.min(items.length - 1, Math.round(el.scrollTop / ROW)))];
        if (value === wheelValue(i)) return;
        turn(i, value);
      }, { passive: true });
    });
  }
  /** Колёсико остановилось на другом значении. Если изменился день или число гостей, обновляем и время. */
  function turn(i, value) {
    const before = pick.time;
    pick[['date', 'time', 'guests'][i]] = value;
    settle();
    markWheel($(`[data-wheel="${i}"]`, box));
    if (i !== 1) {
      const el = $('[data-wheel="1"]', box);
      const list = day().times;
      const same = list.length === el.querySelectorAll('button').length;
      if (!same || before !== pick.time) return refreshTimes();
      el.querySelectorAll('button').forEach((b, k) => b.classList.toggle('off', !hasTable(list[k])));
    }
    paintTop();
    paintFoot();
  }
  function refreshTimes() {
    const tops = [...box.querySelectorAll('.wheel')].map((el) => el.scrollTop);
    setWheels();
    for (const i of [0, 2]) $(`[data-wheel="${i}"]`, box).scrollTop = tops[i];
    paintTop();
    paintFoot();
  }

  // ---------- окно ----------

  const when = (b) => `${dayName(b.date)}, ${b.time}`;
  const big = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  function paintTop() {
    const title = kind() === 'plan' ? text().pick : big(when(pick));
    $('.bk-top', box).innerHTML = kind() === 'wheels'
      ? `<div class="ticket"><h2 id="book-title">${esc(title)}</h2><p><span>${text().guests(pick.guests)}</span><span>${text().notYet}</span></p></div>`
      : `<h2 id="book-title">${esc(title)}</h2>`;
  }
  function paintPick() {
    if (kind() === 'wheels') return setWheels();
    const el = $('.bk-pick', box);
    const lefts = ['.bk-days', '.bk-times'].map((s) => $(s, el)?.scrollLeft);
    const focused = el.contains(document.activeElement) ? { ...document.activeElement.dataset } : null;
    el.innerHTML = kind() === 'plan' ? `${plan()}<div class="bk-note">${pick.table ? stepper() : `<p>${slot().busy.length >= info.hall.length ? text().full : text().pickHint}</p>`}</div>${days()}${times()}` : `${stepper()}${days()}${times()}`;
    ['.bk-days', '.bk-times'].forEach((s, i) => {
      const row = $(s, el);
      const b = $('[aria-pressed="true"]', row);
      const left = b.offsetLeft - row.offsetLeft;
      if (lefts[i] !== undefined) row.scrollLeft = lefts[i];
      // Выбранное время ушло за край, например после смены дня: возвращаем его на середину.
      if (lefts[i] === undefined || left < row.scrollLeft || left + b.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = left - (row.clientWidth - b.offsetWidth) / 2;
    });
    if (focused) [...el.querySelectorAll('button')].find((b) => Object.keys(focused).every((k) => b.dataset[k] === focused[k]))?.focus({ preventScroll: true });
  }
  function paintFoot() {
    const what = kind() === 'plan' && !pick.table ? text().pick : !hasTable(slot()) ? text().full : ready() ? text().send : text().need;
    $('.bk-foot', box).innerHTML = `${problem ? `<p class="error" role="alert">${esc(problem)}</p>` : ''}<button type="button" class="btn" data-act="bk-send"${busy || !hasTable(slot()) ? ' disabled' : ''}>${what}</button>`;
  }

  function paintForm() {
    box.dataset.kind = kind();
    const { cover } = a.menu.look;
    box.innerHTML = `<div class="bk-head">${kind() === 'form' && cover ? `<img src="${esc(cover)}" alt="">` : ''}<p>${text().title}</p><button type="button" class="round" data-act="close" aria-label="${a.t.close}">${icon('close')}</button></div>
<div class="bk-body"><div class="bk-top"></div><div class="bk-pick">${kind() === 'wheels' ? '<div class="wheels"></div>' : ''}</div>
<div class="bk-who"><label><span>${text().name}</span><input id="bk-name" maxlength="40" autocomplete="given-name" value="${esc(who.name)}"></label><label><span>${text().phone}</span><input id="bk-phone" type="tel" inputmode="tel" autocomplete="tel" maxlength="24" placeholder="+998" value="${esc(who.phone)}"></label></div></div>
<div class="bk-foot"></div>`;
    paintTop();
    a.openSheet(box); // колёсики можно повернуть, только когда окно уже на экране
    paintPick();
    paintFoot();
  }

  function paintMine() {
    const off = mine.status === 'cancelled';
    box.dataset.kind = 'done';
    const title = off ? text().cancelled : mine.status === 'new' ? text().done : text().confirmed;
    box.innerHTML = `<div class="bk-head"><p>${text().title}</p><button type="button" class="round" data-act="close" aria-label="${a.t.close}">${icon('close')}</button></div>
<div class="bk-body"><div class="ticket${off ? ' off' : ''}"><h3>${esc(big(when(mine)))}</h3><p><span>${text().guests(mine.guests)}, ${a.t.table(mine.table).toLowerCase()}</span><span>${esc(mine.name)}</span></p></div>
<div class="bk-done"><h2 id="book-title">${title}</h2><p>${off ? text().cancelledText : mine.status === 'new' ? text().doneText : ''}</p></div></div>
<div class="bk-foot">${off ? `<button type="button" class="btn" data-act="bk-again">${text().again}</button>` : `<button type="button" class="btn" data-act="close">${text().toMenu}</button><button type="button" class="link" data-act="bk-cancel">${text().cancel}</button>`}</div>`;
    a.openSheet(box);
    if (off) forget(); // про отмену гость уже узнал
  }

  // ---------- сервер ----------

  function remember(booking) {
    mine = booking;
    a.store.set('booking', booking.id);
    a.changed();
  }
  function forget() {
    mine = null;
    a.store.set('booking', null);
    a.changed();
  }

  async function open() {
    if (mine) {
      mine = await api('GET', `api/bookings/${mine.id}`).catch(() => mine); // ресторан мог подтвердить или отменить
      return paintMine();
    }
    try {
      info = await api('GET', 'api/booking');
    } catch (e) { return a.toast(a.say(e)); }
    if (!info.days.length) return a.toast(text().full);
    pick = { date: info.days[0].date, time: null, guests: Math.min(2, most()), table: null };
    problem = '';
    settle();
    paintForm();
  }

  async function send() {
    if (kind() === 'plan' && !pick.table) return void $('.hall button:not(:disabled)', box)?.focus();
    if (!ready()) return void $(who.name.trim() ? '#bk-phone' : '#bk-name').focus();
    busy = true;
    problem = '';
    paintFoot();
    try {
      const booking = await api('POST', 'api/bookings', { date: pick.date, time: pick.time, guests: pick.guests, name: who.name.trim(), phone: who.phone.trim(), ...(pick.table ? { table: pick.table } : {}) });
      a.store.set('book-name', who.name.trim());
      a.store.set('book-phone', who.phone.trim());
      busy = false;
      remember(booking);
      if (box.open) paintMine();
    } catch (e) {
      busy = false;
      problem = a.say(e);
      if (['taken', 'late'].includes(e.code)) {
        info = await api('GET', 'api/booking').catch(() => info);
        settle();
        if (box.open) { paintTop(); paintPick(); }
      }
      if (box.open) paintFoot();
    }
  }

  async function cancel(button) {
    if (!button.dataset.sure) {
      button.dataset.sure = '1';
      button.textContent = text().sure;
      return;
    }
    button.disabled = true;
    try {
      mine = await api('POST', `api/bookings/${mine.id}/cancel`, {});
      paintMine();
    } catch (e) { button.disabled = false; a.toast(a.say(e)); }
  }

  const change = (next) => { Object.assign(pick, next); problem = ''; settle(); paintTop(); paintPick(); paintFoot(); };
  box.addEventListener('input', (e) => {
    if (e.target.id === 'bk-name') who.name = e.target.value;
    if (e.target.id === 'bk-phone') who.phone = e.target.value;
    problem = '';
    paintFoot();
  });

  return {
    get mine() { return mine; },
    /** После загрузки меню вспоминаем запись, если она ещё впереди. */
    async restore() {
      const id = a.store.get('booking', null);
      if (!id || !a.menu.booking) return;
      const booking = await api('GET', `api/bookings/${id}`).catch((e) => (e.status === 404 ? null : undefined));
      if (booking === undefined) return; // нет связи: попробуем в следующий раз
      if (!booking || booking.date < dateOf(new Date())) return forget();
      remember(booking);
    },
    actions: {
      book: open,
      'bk-day': (b) => change({ date: b.dataset.date }),
      'bk-time': (b) => change({ time: b.dataset.time }),
      'bk-less': () => change({ guests: pick.guests - 1 }),
      'bk-more': () => change({ guests: pick.guests + 1 }),
      'bk-table': (b) => { const table = Number(b.dataset.table); change({ table, guests: Math.min(pick.guests, info.hall[table - 1]) }); },
      'bk-wheel': (b) => { const el = b.closest('.wheel'); el.scrollTo({ top: [...el.querySelectorAll('button')].indexOf(b) * ROW, behavior: 'smooth' }); },
      'bk-send': send,
      'bk-cancel': cancel,
      'bk-again': open,
    },
  };
}
