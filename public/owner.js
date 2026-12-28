import { $, esc, sum, icon, api, toast } from './ui.js';
import { qrSvg } from './qr.js';

const LETTERS = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h' };
const slugOf = (name) => [...name.toLowerCase()].map((c) => LETTERS[c] ?? c).join('').replace(/[‘’ʻʼ'`]/g, '').replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');

let places = [];
let backup = null; // дата последней копии данных
let site = location.origin; // адрес, который попадёт в ссылки и QR-коды
let open = false; // сервер запущен без паролей
let qrFor = null; // ресторан, для которого открыты QR-коды
let qrTables = false; // один код на ресторан или свой у каждого стола

const find = (slug) => places.find((p) => p.slug === slug);
const menuUrl = (p, table) => `${site}/r/${p.slug}/${table ? `?table=${table}` : ''}`;
const adminUrl = () => `${site}/admin`; // вход один для всех
const niceDate = (iso) => new Date(`${iso}T12:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

/** Общая обработка ошибок: истёк вход, значит отправляем на страницу входа. */
function fail(e) {
  if (e.status === 401) location.replace('admin'); else toast(e.message);
}

// ---------- список ----------

const stats = ({ orders, total, waiting }) => (orders || waiting ? `Сегодня заказов: ${orders}, на ${sum(total)}${waiting ? `. <b>Новых: ${waiting}</b>` : ''}` : 'Сегодня заказов ещё не было');

function card(p) {
  const url = menuUrl(p);
  return `<article class="place${p.active ? '' : ' shut'}"><header><h2>${esc(p.name)}</h2><span class="state">${p.active ? 'Работает' : 'Отключён'}</span></header>
<div class="intro"><a class="code" href="r/${p.slug}/" target="_blank" aria-label="Открыть меню: ${esc(p.name)}">${qrSvg(url)}</a><div><p class="where">QR-код меню<br><a href="r/${p.slug}/" target="_blank">${esc(url.replace(/^https?:\/\//, ''))}</a></p>
<p class="stats" data-stats="${p.slug}">${stats(p.today)}</p></div></div>
<div class="acts"><a class="btn" href="r/${p.slug}/" target="_blank">Меню</a><a class="btn" href="r/${p.slug}/admin">Админка</a></div>
<div class="fields"><label class="f">Оплачено до<input type="date" data-field="paidUntil" data-slug="${p.slug}" value="${p.paidUntil}"></label>
<label class="f">Столов<input type="number" inputmode="numeric" min="1" max="300" data-field="tables" data-slug="${p.slug}" value="${p.tables}"></label></div>
<p class="late"${p.expired ? '' : ' hidden'}>Срок оплаты прошёл</p>
<div class="acts"><button type="button" class="btn ghost" data-act="qr" data-slug="${p.slug}">Печать QR</button><button type="button" class="btn ghost" data-act="toggle" data-slug="${p.slug}">${p.active ? 'Отключить' : 'Включить'}</button></div>
<footer><span>Логин: ${esc(p.login)}</span><button type="button" class="link" data-act="password" data-slug="${p.slug}">Новый пароль</button></footer></article>`;
}

function render() {
  if (qrFor) return renderQr();
  document.title = 'Мои рестораны';
  $('#app').innerHTML = `<header class="top"><div class="top-in"><h1>Мои рестораны</h1><div class="tools">${open ? '<span>Без пароля, только на этом компьютере</span>' : '<button type="button" data-act="logout">Выйти</button>'}</div></div></header>
<main class="page"><div class="menu-head"><p class="hint">${backup ? `Последняя копия данных: ${niceDate(backup)}` : 'Копий данных пока нет'}</p><button type="button" class="btn" data-act="new">${icon('plus')}Добавить ресторан</button></div>
${places.length ? `<div class="places">${places.map(card).join('')}</div>` : '<div class="blank"><h2>Ресторанов пока нет</h2><p>Добавь первый: он сразу получит свою ссылку, вход и пустое меню.</p></div>'}</main>`;
}

async function load() {
  const data = await api('GET', 'api/owner/restaurants');
  places = data.restaurants;
  backup = data.backup;
  site = data.site || location.origin;
  open = data.open;
}

async function change(slug, fields, message) {
  try {
    Object.assign(find(slug), await api('PUT', `api/owner/restaurants/${slug}`, fields));
    toast(message);
    return true;
  } catch (e) { fail(e); return false; }
}

/** Дата и число столов: карточку не перерисовываем, чтобы не сбить того, кто печатает. */
async function changeField(input) {
  const { field, slug } = input.dataset;
  const { value } = input;
  if (field === 'paidUntil' && value && value < '2000') return; // год ещё не дописан
  const p = find(slug);
  const saved = field === 'tables' ? await change(slug, { tables: Number(value) }, `Столов: ${value}`) : await change(slug, { paidUntil: value }, value ? `Оплачено до ${niceDate(value)}` : 'Дата оплаты убрана');
  if (!saved) input.value = p[field];
  else if (qrFor) $('.cards').innerHTML = qrCards(p);
  else input.closest('.place').querySelector('.late').hidden = !p.expired;
}

async function toggle(b) {
  const p = find(b.dataset.slug);
  if (p.active && !b.dataset.sure) { // гости сразу перестанут видеть меню, поэтому спрашиваем второй раз
    b.dataset.sure = '1';
    b.textContent = 'Точно отключить?';
    return;
  }
  if (await change(p.slug, { active: !p.active }, p.active ? `${p.name}: меню закрыто для гостей` : `${p.name}: меню снова открыто`)) render();
}

// ---------- новый ресторан ----------

function openNew() {
  $('#editor').innerHTML = `<form id="new-place" novalidate><header><h2 id="editor-title">Новый ресторан</h2><button type="button" class="edit" data-act="close" aria-label="Закрыть">${icon('close')}</button></header>
<label class="f">Название<input name="name" maxlength="60" autocomplete="off"></label>
<label class="f">Ссылка<span class="slug"><span>${esc(site.replace(/^https?:\/\//, ''))}/r/</span><input name="slug" maxlength="40" autocomplete="off" autocapitalize="none" spellcheck="false"></span></label>
<p class="hint">Ссылка попадёт в QR-коды, потом её не поменять.</p>
<label class="f">Логин для админки<input name="login" maxlength="60" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Как в ссылке"></label>
<div class="pair"><label class="f">Оплачено до<input name="paidUntil" type="date"></label><label class="f">Столов<input name="tables" type="number" inputmode="numeric" min="1" max="300" value="10"></label></div>
<p class="error" id="form-error" role="alert" hidden></p>
<footer><button class="btn">Добавить</button></footer></form>`;
  $('#editor').showModal();
}

async function createPlace(form) {
  const f = Object.fromEntries(new FormData(form));
  const button = $('footer .btn', form);
  button.disabled = true;
  try {
    const made = await api('POST', 'api/owner/restaurants', { ...f, tables: Number(f.tables) });
    places.push(made.restaurant);
    render();
    showAccess(made, 'Ресторан добавлен');
  } catch (e) {
    button.disabled = false;
    if (e.status === 401) return fail(e);
    const box = $('#form-error');
    box.hidden = false;
    box.textContent = e.message;
  }
}

async function resetPassword(b) {
  if (!b.dataset.sure) {
    b.dataset.sure = '1';
    b.textContent = 'Старый перестанет работать. Сменить?';
    return;
  }
  try { showAccess(await api('POST', `api/owner/restaurants/${b.dataset.slug}/password`, {}), 'Новый пароль'); render(); } catch (e) { fail(e); }
}

/** Пароль виден один раз: на сервере остаётся только его отпечаток. */
function showAccess({ restaurant: p, password }, title) {
  $('#editor').innerHTML = `<div class="access"><header><h2 id="editor-title">${title}</h2><button type="button" class="edit" data-act="close" aria-label="Закрыть">${icon('close')}</button></header>
<p>${esc(p.name)}. Отправь это владельцу ресторана. Пароль показан один раз, потом его можно только сменить.</p>
<dl><dt>Меню</dt><dd>${esc(menuUrl(p))}</dd><dt>Админка</dt><dd>${esc(adminUrl())}</dd><dt>Логин</dt><dd>${esc(p.login)}</dd><dt>Пароль</dt><dd class="secret">${esc(password)}</dd></dl>
<button type="button" class="btn" data-act="copy">Скопировать всё</button></div>`;
  $('[data-act="copy"]').onclick = async () => {
    const text = `Меню: ${menuUrl(p)}\nАдминка: ${adminUrl()}\nЛогин: ${p.login}\nПароль: ${password}`;
    try { await navigator.clipboard.writeText(text); toast('Скопировано'); } catch { toast('Не получилось скопировать, выдели текст вручную'); }
  };
  if (!$('#editor').open) $('#editor').showModal();
}

// ---------- QR-коды ----------

const HINT = '<p>Наведи камеру, откроется меню<br><span lang="uz">Menyuni ochish uchun skanerlang</span><br><span lang="en">Scan to open the menu</span></p>';
const qrCards = (p) => (!qrTables ? `<section class="card poster"><h2>${esc(p.name)}</h2>${qrSvg(menuUrl(p))}<h3>Меню</h3>${HINT}</section>` : Array.from({ length: p.tables }, (_, i) => `<section class="card"><h2>${esc(p.name)}</h2>${qrSvg(menuUrl(p, i + 1))}<h3>Стол ${i + 1}</h3>${HINT}</section>`).join(''));

function renderQr() {
  const p = find(qrFor);
  const { hostname } = new URL(site);
  const local = /^(localhost|127\.|\[::1\])/.test(hostname);
  const wifi = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(hostname);
  document.title = `QR-коды: ${p.name}`;
  $('#app').innerHTML = `<div class="qr-bar"><button type="button" class="round" data-act="back" aria-label="К списку">${icon('back')}</button><h1>${esc(p.name)}</h1>
${qrTables ? `<label class="f">Столов<input type="number" inputmode="numeric" min="1" max="300" data-field="tables" data-slug="${p.slug}" value="${p.tables}"></label>` : ''}<button type="button" class="btn" data-act="print">Напечатать</button></div>
<div class="qr-kind"><div role="group" aria-label="Какие коды"><button type="button" data-act="qr-one" aria-pressed="${!qrTables}">Один на ресторан</button><button type="button" data-act="qr-tables" aria-pressed="${qrTables}">Свой у каждого стола</button></div><p class="hint">${qrTables ? 'Номер стола подставится сам.' : 'Номер стола гость впишет перед отправкой заказа.'}</p></div>
${local ? `<p class="qr-note">Эти коды ведут на ${esc(site)}, на телефонах гостей такой адрес не откроется. Печатай их, когда меню переедет на свой домен.</p>` : wifi ? '<p class="qr-note">Эти коды работают для проверки: телефон должен быть в той же сети Wi-Fi. Печатай их, когда меню переедет на свой домен.</p>' : ''}
<main class="cards">${qrCards(p)}</main>`;
  scrollTo(0, 0);
}

// ---------- события ----------

const actions = {
  new: openNew,
  close: () => $('#editor').close(),
  toggle,
  password: resetPassword,
  qr: (b) => { qrFor = b.dataset.slug; render(); },
  back: () => { qrFor = null; render(); },
  'qr-one': () => { qrTables = false; render(); },
  'qr-tables': () => { qrTables = true; render(); },
  print: () => print(),
  logout: async () => { try { await api('POST', 'api/logout', {}); location.href = 'admin'; } catch (e) { fail(e); } },
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b && !b.disabled) actions[b.dataset.act]?.(b);
});
document.addEventListener('input', (e) => {
  const { form, name, value } = e.target;
  if (form?.id !== 'new-place') return;
  if (name === 'slug') form.dataset.own = '1';
  if (name === 'name' && !form.dataset.own) form.elements.slug.value = slugOf(value);
});
document.addEventListener('change', (e) => {
  if (e.target.dataset.field) changeField(e.target);
});
document.addEventListener('submit', async (e) => {
  e.preventDefault();
  createPlace(e.target);
});

async function start() {
  try {
    await load();
    render();
  } catch (e) {
    if (e.status === 401) return fail(e);
    $('#app').innerHTML = `<main class="page"><p class="none">${esc(e.message)}</p></main>`;
  }
}
start();

// Сводка обновляется сама, остальное на странице не трогаем: там могут печатать.
setInterval(async () => {
  if (document.hidden || !$('[data-stats]')) return;
  try {
    const { restaurants } = await api('GET', 'api/owner/restaurants');
    for (const { slug, today } of restaurants) {
      const box = $(`[data-stats="${slug}"]`);
      if (box) { box.innerHTML = stats(today); find(slug).today = today; }
    }
  } catch { /* нет связи: обновим в следующий раз */ }
}, 10_000);
