/*
 * Общая проверка картинок, которые принимает сервер (этап 0 пакета сайта и мини-доработок 20.12.2026,
 * п. 3 карточки этапа: служба картинок на основе логотипа). Тип — по первым байтам файла, а не по имени и
 * заголовку запроса: под видом картинки не сохранить HTML или SVG со сценарием. Размер в точках — из
 * заголовка файла, без разбора самой картинки: огромная картинка в маленьком файле не принимается.
 * Пользуются логотип организации и фото профиля; фото сайта и логотипы «Наших клиентов» — в этапе 1.
 */

/** Типы картинок, которые сервер умеет узнавать. */
export type ImageType = 'image/jpeg' | 'image/png' | 'image/webp';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

const startsWith = (b: Uint8Array, sig: readonly number[], at = 0) =>
  b.length > at + sig.length && sig.every((x, i) => b[at + i] === x);

const ascii = (b: Uint8Array, at: number, text: string) =>
  b.length >= at + text.length && [...text].every((ch, i) => b[at + i] === ch.charCodeAt(0));

/** Тип картинки по первым байтам; null — не JPEG, PNG или WEBP. */
export function imageType(b: Uint8Array): ImageType | null {
  if (startsWith(b, PNG_SIGNATURE)) return 'image/png';
  if (startsWith(b, JPEG_SIGNATURE)) return 'image/jpeg';
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return 'image/webp';
  return null;
}

/** Маркеры JPEG, у которых в заголовке кадра записаны высота и ширина (SOF0–SOF15 кроме DHT, JPG, DAC). */
const JPEG_SOF = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

const u16be = (b: Uint8Array, at: number) => (b[at]! << 8) | b[at + 1]!;
const u32be = (b: Uint8Array, at: number) => u16be(b, at) * 65536 + u16be(b, at + 2);
const u24le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);

function jpegSize(b: Uint8Array): { w: number; h: number } | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    // Заполняющие 0xFF и маркеры без длины.
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      i += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    if (JPEG_SOF.has(marker)) return { h: u16be(b, i + 5), w: u16be(b, i + 7) };
    const len = u16be(b, i + 2);
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}

function webpSize(b: Uint8Array): { w: number; h: number } | null {
  if (b.length < 30) return null;
  if (ascii(b, 12, 'VP8 '))
    return { w: (b[26]! | (b[27]! << 8)) & 0x3fff, h: (b[28]! | (b[29]! << 8)) & 0x3fff };
  if (ascii(b, 12, 'VP8L')) {
    const bits = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
    return { w: (bits & 0x3fff) + 1, h: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (ascii(b, 12, 'VP8X')) return { w: u24le(b, 24) + 1, h: u24le(b, 27) + 1 };
  return null;
}

/** Ширина и высота картинки в точках из заголовка файла; null — заголовок не прочитан. */
export function imageSize(b: Uint8Array): { w: number; h: number } | null {
  const type = imageType(b);
  if (type === 'image/png') {
    if (b.length < 24 || !ascii(b, 12, 'IHDR')) return null;
    return { w: u32be(b, 16), h: u32be(b, 20) };
  }
  if (type === 'image/jpeg') return jpegSize(b);
  if (type === 'image/webp') return webpSize(b);
  return null;
}

/**
 * Что не так с картинкой: сначала вес файла, потом тип по первым байтам, потом размер в точках
 * (заголовок не прочитан — тоже «не тот тип»: это не настоящая картинка).
 */
export function imageProblem(
  b: Uint8Array,
  rule: { types: readonly ImageType[]; maxBytes: number; maxSide?: number },
): 'too_large' | 'type' | 'side' | null {
  if (b.length > rule.maxBytes) return 'too_large';
  const type = imageType(b);
  if (!type || !rule.types.includes(type)) return 'type';
  if (rule.maxSide === undefined) return null;
  const size = imageSize(b);
  if (!size || size.w < 1 || size.h < 1) return 'type';
  return size.w > rule.maxSide || size.h > rule.maxSide ? 'side' : null;
}
