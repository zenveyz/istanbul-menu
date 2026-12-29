// Собирает демо для GitHub Pages: node demo/build.js [папка]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SETTINGS } from './backend.js';
import { headHtml, lookHtml, DEFAULT_COLOR } from '../public/look.js';

const SITE = 'https://zenveyz.github.io/istanbul-menu/'; // нужен для картинки в превью ссылки
const SERVER_ONLY = ['message.html', 'login.html', 'login.js', 'owner.html', 'owner.js', 'owner.css', 'qr.js'];
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export function build(out) {
  fs.cpSync(path.join(ROOT, 'public'), out, { recursive: true, filter: (from) => !SERVER_ONLY.includes(path.basename(from)) });
  // public/look.js ещё раз: store.js подключает его по такому пути, как в проекте.
  for (const file of ['lib/store.js', 'lib/booking.js', 'public/look.js', 'seed/menu.json', 'demo/backend.js', 'demo/sample.js', 'demo/demo.js']) fs.cpSync(path.join(ROOT, file), path.join(out, file));
  const place = { restaurant: 'Ваш ресторан', look: { color: DEFAULT_COLOR, logo: '', cover: '', ...SETTINGS } };
  const heads = { 'index.html': ['<!--head-->', headHtml({ ...place, site: SITE, title: 'Меню турецкого ресторана' })], 'admin.html': ['<!--look-->', lookHtml(place)] };
  for (const [page, [mark, head]] of Object.entries(heads)) {
    const file = path.join(out, page);
    const html = fs.readFileSync(file, 'utf8');
    if (!html.includes(mark) || !html.includes('<script type="module"')) throw new Error(`${page}: не нашёл, куда подключить демо`);
    const next = html.replace(mark, () => head).replace('<script type="module"', '<script type="module" src="demo/demo.js"></script>\n$&');
    fs.writeFileSync(file, next);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) build(path.resolve(process.argv[2] ?? '_site'));
