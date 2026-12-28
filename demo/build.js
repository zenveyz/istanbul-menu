// Собирает демо для GitHub Pages: node demo/build.js [папка]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export function build(out) {
  fs.cpSync(path.join(ROOT, 'public'), out, { recursive: true });
  for (const file of ['lib/store.js', 'seed/menu.json', 'demo/backend.js', 'demo/demo.js']) fs.cpSync(path.join(ROOT, file), path.join(out, file));
  for (const page of ['index.html', 'admin.html']) {
    const file = path.join(out, page);
    const html = fs.readFileSync(file, 'utf8');
    const next = html.replace('<script type="module"', '<script type="module" src="demo/demo.js"></script>\n$&');
    if (next === html) throw new Error(`${page}: не нашёл, куда подключить демо`);
    fs.writeFileSync(file, next);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) build(path.resolve(process.argv[2] ?? '_site'));
