import { REQUEST_LIMITS } from './rules';

/*
 * Снимки экрана к запросу и сообщению (доработки 28.11.2026, блок 2, пункт 4; блок 7, пункт 3):
 * PNG или JPG по содержимому, до 5 МБ, без скрытых данных картинки. Скрытые данные (место съёмки,
 * камера, программа, время, подписи) убираются своим кодом: у JPEG — служебные блоки APP1–APP15
 * (кроме цветового профиля ICC в APP2 и блока Adobe в APP14, без них цвета искажаются), комментарии
 * и всё после конца картинки; у PNG остаются только блоки самой картинки и её цвета (белый список:
 * подписи, EXIF, время, данные о происхождении и блоки редакторов уходят). Разбор не сошёлся — картинка
 * не принимается.
 */

export type ShotMime = 'image/png' | 'image/jpeg';
export type ShotProblem = 'shot_too_large' | 'shot_type' | 'shot_broken';

export const SHOT_MAX_BYTES = REQUEST_LIMITS.shotMb * 1048576;

/**
 * Сколько минут после запроса или сообщения к нему ещё можно приложить снимки: экран отправляет их
 * сразу вслед за запросом или сообщением (прототип — одной отправкой).
 */
export const REQUEST_SHOT_MINUTES = 10;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Тип снимка по первым байтам, а не по имени файла и заголовку запроса. */
export function shotMime(bytes: Uint8Array): ShotMime | null {
  if (bytes.length > 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return 'image/png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg';
  return null;
}

/** Блоки PNG, которые остаются: сама картинка, палитра, прозрачность, цвет и плотность точек. */
const PNG_KEEP = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'iCCP',
  'sBIT',
  'pHYs',
  'bKGD',
]);

function pngClean(bytes: Uint8Array): Uint8Array | null {
  const out: Uint8Array[] = [bytes.subarray(0, 8)];
  let at = 8;
  let ended = false;
  let first = true;
  while (at < bytes.length) {
    if (at + 12 > bytes.length) return null;
    const len =
      ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
    const end = at + 12 + len;
    if (len > 0x7fffffff || end > bytes.length) return null;
    const type = String.fromCharCode(
      bytes[at + 4]!,
      bytes[at + 5]!,
      bytes[at + 6]!,
      bytes[at + 7]!,
    );
    if (!/^[A-Za-z]{4}$/.test(type)) return null;
    if (first && type !== 'IHDR') return null;
    first = false;
    if (PNG_KEEP.has(type)) out.push(bytes.subarray(at, end));
    at = end;
    if (type === 'IEND') {
      ended = true;
      break;
    }
  }
  if (!ended) return null;
  return concat(out);
}

/** Блоки JPEG, которые остаются: APP0 (JFIF), APP2 только с ICC_PROFILE, APP14 (Adobe). */
function jpegKeep(marker: number, body: Uint8Array): boolean {
  if (marker === 0xfe) return false; // COM — комментарий
  if (marker < 0xe0 || marker > 0xef) return true;
  if (marker === 0xe0) return true;
  if (marker === 0xe2) return startsWith(body, 'ICC_PROFILE\0');
  if (marker === 0xee) return startsWith(body, 'Adobe');
  return false;
}

function jpegClean(bytes: Uint8Array): Uint8Array | null {
  const out: Uint8Array[] = [bytes.subarray(0, 2)];
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    // Заполняющие 0xFF перед маркером допустимы.
    while (at < bytes.length && bytes[at] === 0xff) at++;
    if (at >= bytes.length) return null;
    const marker = bytes[at]!;
    const start = at - 1;
    at++;
    if (marker === 0xd9) {
      out.push(bytes.subarray(start, at));
      return concat(out);
    }
    // Маркеры без длины (RSTn, TEM) вне данных картинки не встречаются — такой файл не разбираем.
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01 || marker === 0x00) return null;
    if (at + 2 > bytes.length) return null;
    const len = (bytes[at]! << 8) | bytes[at + 1]!;
    if (len < 2 || at + len > bytes.length) return null;
    const segEnd = at + len;
    if (marker === 0xda) {
      // Начало данных картинки: дальше идут сжатые данные (0xFF в них — только с 0x00 или RSTn) и
      // маркеры следующих проходов; первый EOI — конец картинки, всё после него отрезается.
      const eoi = firstEoi(bytes, segEnd);
      if (eoi < 0) return null;
      out.push(bytes.subarray(start, eoi + 2));
      return concat(out);
    }
    if (jpegKeep(marker, bytes.subarray(at + 2, segEnd))) out.push(bytes.subarray(start, segEnd));
    at = segEnd;
  }
  return null;
}

/** Первый маркер конца картинки (FFD9) после `from`; −1 — нет. */
function firstEoi(bytes: Uint8Array, from: number): number {
  for (let i = from; i + 1 < bytes.length; i++) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) return i;
  }
  return -1;
}

function startsWith(body: Uint8Array, text: string): boolean {
  if (body.length < text.length) return false;
  for (let i = 0; i < text.length; i++) if (body[i] !== text.charCodeAt(i)) return false;
  return true;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Снимок для хранения: тип по содержимому и картинка без скрытых данных — или что не так. */
export function shotClean(
  bytes: Uint8Array,
): { ok: true; mime: ShotMime; bytes: Uint8Array } | { ok: false; problem: ShotProblem } {
  if (bytes.length > SHOT_MAX_BYTES) return { ok: false, problem: 'shot_too_large' };
  const mime = shotMime(bytes);
  if (!mime) return { ok: false, problem: 'shot_type' };
  const clean = mime === 'image/png' ? pngClean(bytes) : jpegClean(bytes);
  if (!clean) return { ok: false, problem: 'shot_broken' };
  return { ok: true, mime, bytes: clean };
}

/** Знаки, которых в имени снимка не бывает: управляющие, смена направления текста, путь и запрещённые Windows. */
// eslint-disable-next-line no-control-regex
const SHOT_NAME_BAD = /[\u0000-\u001f\u007f<>:"|?*\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

const SHOT_NAME_MAX = 200;

/** Без точек и пробелов в конце — циклом, а не регулярным выражением (без перебора на «\t\t…x»). */
function trimDotsEnd(s: string): string {
  let end = s.length;
  while (end > 0 && (s[end - 1] === '.' || /\s/u.test(s[end - 1]!))) end--;
  return s.slice(0, end);
}

/**
 * Имя снимка для хранения и «Сохранить как»: без пути, служебных знаков и знаков смены направления,
 * без точек и пробелов в конце; окончание — по типу из содержимого (`.png`, `.jpg` или `.jpeg`), иначе
 * дописывается («Ошибка.hta» → «Ошибка.hta.png»); до 200 знаков; пусто — «screenshot.png» / «.jpg».
 */
export function shotName(raw: string, mime: ShotMime): string {
  const base = trimDotsEnd((raw.split(/[\\/]/).pop() ?? '').replace(SHOT_NAME_BAD, '')).trim();
  const ext = mime === 'image/png' ? '.png' : '.jpg';
  if (!base) return `screenshot${ext}`;
  const own = mime === 'image/png' ? /\.png$/i : /\.jpe?g$/i;
  if (own.test(base) && base.length <= SHOT_NAME_MAX) return base;
  const stem = (own.test(base) ? base.replace(own, '') : base).slice(0, SHOT_NAME_MAX - ext.length);
  return `${trimDotsEnd(stem) || 'screenshot'}${ext}`;
}
