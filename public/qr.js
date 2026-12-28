// QR-код без сторонних библиотек: байтовый режим, коррекция M (код читается, даже если испорчено до 15%).
// Версии от 1 до 10, это до 213 знаков: для ссылки на меню хватает с запасом.

// Для каждой версии: байтов коррекции в блоке и блоки данных [сколько блоков, байтов в каждом].
const BLOCKS = [null, [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]], [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]]];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];

// ---------- коды Рида и Соломона в поле GF(256) ----------

const EXP = [], LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x > 255) x ^= 0x11d; }
const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

function generator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = [...poly, 0];
    poly.forEach((c, k) => { next[k + 1] ^= mul(c, EXP[i]); });
    poly = next;
  }
  return poly.slice(1);
}
function remainder(data, gen) {
  const rest = Array(gen.length).fill(0);
  for (const byte of data) {
    const lead = byte ^ rest.shift();
    rest.push(0);
    gen.forEach((g, i) => { rest[i] ^= mul(g, lead); });
  }
  return rest;
}

// ---------- данные ----------

function codewords(bytes) {
  const size = (v) => BLOCKS[v].slice(1).reduce((s, [n, len]) => s + n * len, 0);
  const version = BLOCKS.findIndex((b, v) => b && bytes.length <= size(v) - (v < 10 ? 2 : 3));
  if (version < 0) throw new Error('Слишком длинная ссылка для QR-кода');
  let bits = '0100' + bytes.length.toString(2).padStart(version < 10 ? 8 : 16, '0') + Array.from(bytes, (b) => b.toString(2).padStart(8, '0')).join('') + '0000';
  bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, '0');
  const data = bits.match(/.{8}/g).map((b) => parseInt(b, 2));
  for (let pad = 0xec; data.length < size(version); pad ^= 0xec ^ 0x11) data.push(pad);

  const [ecc, ...groups] = BLOCKS[version];
  const gen = generator(ecc);
  const blocks = [];
  let at = 0;
  for (const [n, len] of groups) for (let i = 0; i < n; i++, at += len) blocks.push(data.slice(at, at + len));
  const checks = blocks.map((b) => remainder(b, gen));
  const weave = (list) => Array.from({ length: Math.max(...list.map((b) => b.length)) }, (_, i) => list.map((b) => b[i]).filter((v) => v !== undefined)).flat();
  return { version, stream: [...weave(blocks), ...weave(checks)] };
}

// ---------- рисунок ----------

/** Дописывает к числу контрольные биты по многочлену poly. */
function withCheck(value, poly, length) {
  let rest = value << length;
  for (let i = 31 - Math.clz32(rest); i >= length; i = 31 - Math.clz32(rest)) rest ^= poly << (i - length);
  return (value << length) | rest;
}

function draw(version, stream, mask) {
  const n = version * 4 + 17;
  const grid = Array.from({ length: n }, () => Array(n).fill(null)); // null: место под данные
  const set = (x, y, dark) => { if (x >= 0 && y >= 0 && x < n && y < n) grid[y][x] = !!dark; };
  const ring = (cx, cy, r, dark) => { for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) set(cx + dx, cy + dy, dark(Math.max(Math.abs(dx), Math.abs(dy)))); };

  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) ring(cx, cy, 4, (d) => d !== 2 && d !== 4);
  const spots = ALIGN[version];
  const end = spots.at(-1);
  for (const cx of spots) for (const cy of spots) if (!((cx === 6 && cy === 6) || (cx === 6 && cy === end) || (cx === end && cy === 6))) ring(cx, cy, 2, (d) => d !== 1);

  const format = withCheck(mask, 0x537, 10) ^ 0x5412; // биты уровня M равны 00, поэтому остаётся только маска
  const bit = (i) => (format >> i) & 1;
  for (let i = 0; i < 6; i++) set(8, i, bit(i));
  set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
  set(8, n - 8, true);
  if (version >= 7) {
    const info = withCheck(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) { const a = n - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, (info >> i) & 1); set(b, a, (info >> i) & 1); }
  }

  let k = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      for (const x of [right, right - 1]) {
        const y = (right + 1) & 2 ? step : n - 1 - step;
        if (grid[y][x] !== null) continue;
        const dark = k < stream.length * 8 && (stream[k >> 3] >> (7 - (k & 7))) & 1;
        k++;
        grid[y][x] = !!dark !== (MASKS[mask](x, y) === 0);
      }
    }
  }
  return grid;
}

/** Чем меньше, тем легче код читать камерой: длинные полосы и пятна одного цвета мешают. */
function penalty(grid) {
  const n = grid.length;
  let score = 0;
  for (const rows of [grid, grid.map((_, x) => grid.map((row) => row[x]))]) {
    for (const row of rows) {
      const line = row.map((c) => (c ? 1 : 0)).join('');
      for (const run of line.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
      score += 40 * (line.match(/(?=10111010000|00001011101)/g) ?? []).length;
    }
  }
  for (let y = 1; y < n; y++) for (let x = 1; x < n; x++) if (grid[y][x] === grid[y - 1][x] && grid[y][x] === grid[y][x - 1] && grid[y][x] === grid[y - 1][x - 1]) score += 3;
  const dark = grid.flat().filter(Boolean).length / (n * n);
  return score + Math.floor(Math.abs(dark - 0.5) * 20) * 10;
}

/** Клетки кода по строкам: true значит чёрная. Маску выбираем сами, указывать её нужно только в тестах. */
export function qr(text, mask) {
  const { version, stream } = codewords(new TextEncoder().encode(text));
  if (mask !== undefined) return draw(version, stream, mask);
  return MASKS.map((_, i) => draw(version, stream, i)).map((grid) => ({ grid, score: penalty(grid) })).reduce((a, b) => (b.score < a.score ? b : a)).grid;
}

/** Картинка с белым полем в 4 клетки: без него камеры читают код хуже. */
export function qrSvg(text) {
  const grid = qr(text);
  const size = grid.length + 8;
  const path = grid.map((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : '')).join('')).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" aria-hidden="true"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}"/></svg>`;
}
