// Общий вход: логин подсказывает серверу, чья это админка.
import { $, esc, api, moon } from './ui.js';
import { iconUrl } from './look.js';

const from = new URLSearchParams(location.search).get('from') ?? ''; // из админки какого ресторана сюда попали

function enter(to) {
  location.replace(to === '/owner' && /^[a-z0-9-]+$/.test(from) ? `/r/${from}/admin` : to);
}

/** Сервер запущен без паролей: вместо входа выбор ресторана. */
function showChoice(places) {
  document.title = 'Выбери ресторан';
  const picture = (p) => { const url = iconUrl(p.name, p.look); return url === p.look.logo ? `r/${p.slug}/${url}` : url; };
  $('#app').innerHTML = `<main class="login"><div class="choose"><h1>Выбери ресторан</h1>
${places.map((p) => `<section><div><img src="${esc(picture(p))}" alt=""><h2>${esc(p.name)}</h2></div><a class="btn" href="r/${p.slug}/">Меню</a><a class="btn ghost" href="r/${p.slug}/admin">Админка</a></section>`).join('') || '<p>Ресторанов пока нет.</p>'}
<p><a href="owner">Все рестораны: добавить, QR-коды, оплата</a></p></div></main>`;
}

const field = (label, name, attrs) => `<label>${label}<input name="${name}" ${attrs} required></label>`;
const problem = (error) => (error ? `<p class="error" role="alert">${esc(error)}</p>` : '');
const NAME = 'autocomplete="username" autocapitalize="none" spellcheck="false"';

function showLogin(error = '', login = '') {
  $('#app').innerHTML = `<main class="login"><form id="login">${moon('new', 72)}<h1>Вход</h1><p>Для владельца и сотрудников ресторана</p>
${field('Логин', 'login', `${NAME} value="${esc(login)}"`)}${field('Пароль', 'password', 'type="password" autocomplete="current-password"')}
${problem(error)}<button class="btn">Войти</button></form></main>`;
  $(`#login [name="${login ? 'password' : 'login'}"]`).focus();
}

/** Первый вход владельца. Код подставляется из ссылки, которую напечатал сервер. */
function showSetup(error = '', { login = 'admin', code = location.hash.slice(1) } = {}) {
  $('#app').innerHTML = `<main class="login"><form id="setup"><h1>Придумай свой вход</h1><p>С ним ты увидишь все рестораны. Пароль не короче 8 знаков.</p>
${code ? `<input type="hidden" name="code" value="${esc(code)}">` : field('Код из окна запуска сервера', 'code', 'autocomplete="off"')}
${field('Логин', 'login', `${NAME} maxlength="60" value="${esc(login)}"`)}${field('Пароль', 'password', 'type="password" minlength="8" maxlength="100" autocomplete="new-password"')}${field('Пароль ещё раз', 'again', 'type="password" autocomplete="new-password"')}
${problem(error)}<button class="btn">Создать</button></form></main>`;
  $(`#setup [name="${code ? 'password' : 'code'}"]`).focus();
}

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const { login, password, again, code } = Object.fromEntries(new FormData(e.target));
  const setup = e.target.id === 'setup';
  if (setup && password !== again) return showSetup('Пароли не совпали', { login, code });
  $('button', e.target).disabled = true;
  try {
    enter((await api('POST', `api/${e.target.id}`, setup ? { login, password, code } : { login, password })).to);
  } catch (err) {
    if (setup) showSetup(err.message, { login, code: err.status === 403 ? '' : code }); else showLogin(err.message, login);
  }
});

try {
  const { setup, to, places } = await api('GET', 'api/login');
  if (places) showChoice(places); else if (to) enter(to); else if (setup) showSetup(); else showLogin();
} catch (e) { showLogin(e.message); }
