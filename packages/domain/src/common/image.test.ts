import { describe, expect, it } from 'vitest';
import { PHOTO_MAX_BYTES, photoProblem } from '../staff/photo';
import { imageProblem, imageSize, imageType } from './image';

/** Заголовок JPEG: SOI, APP0 (JFIF) и кадр SOF0 с размером. */
function jpegHead(w: number, h: number, sof = 0xc0): Uint8Array {
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0x00,
    0x10,
    0x4a,
    0x46,
    0x49,
    0x46,
    0x00,
    0x01,
    0x01,
    0x00,
    0x00,
    0x01,
    0x00,
    0x01,
    0x00,
    0x00,
    0xff,
    sof,
    0x00,
    0x11,
    0x08,
    h >> 8,
    h & 0xff,
    w >> 8,
    w & 0xff,
    0x03,
    0x01,
    0x22,
    0x00,
    0x02,
    0x11,
    0x01,
    0x03,
    0x11,
    0x01,
    0xff,
    0xd9,
  ]);
}

function pngHead(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
}

function webp(kind: 'VP8 ' | 'VP8L' | 'VP8X', w: number, h: number): Uint8Array {
  const b = new Uint8Array(32);
  const put = (at: number, s: string) => [...s].forEach((ch, i) => (b[at + i] = ch.charCodeAt(0)));
  put(0, 'RIFF');
  put(8, 'WEBP');
  put(12, kind);
  if (kind === 'VP8 ') {
    b.set([0x9d, 0x01, 0x2a], 23);
    b.set([w & 0xff, w >> 8, h & 0xff, h >> 8], 26);
  } else if (kind === 'VP8L') {
    b[20] = 0x2f;
    const bits = (w - 1) | ((h - 1) << 14);
    b.set([bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >>> 24) & 0xff], 21);
  } else {
    b.set([(w - 1) & 0xff, ((w - 1) >> 8) & 0xff, (w - 1) >> 16], 24);
    b.set([(h - 1) & 0xff, ((h - 1) >> 8) & 0xff, (h - 1) >> 16], 27);
  }
  return b;
}

describe('служба картинок: тип по первым байтам и размер из заголовка', () => {
  it('JPEG, PNG и WEBP узнаются по содержимому; HTML, SVG и пустой файл — нет', () => {
    expect(imageType(jpegHead(1, 1))).toBe('image/jpeg');
    expect(imageType(pngHead(1, 1))).toBe('image/png');
    expect(imageType(webp('VP8X', 1, 1))).toBe('image/webp');
    expect(imageType(new TextEncoder().encode('<svg onload="x()"></svg>'))).toBeNull();
    expect(imageType(new TextEncoder().encode('<html>'))).toBeNull();
    expect(imageType(new Uint8Array())).toBeNull();
  });

  it('размер в точках: PNG, JPEG (и прогрессивный), WEBP трёх видов', () => {
    expect(imageSize(pngHead(1600, 1200))).toEqual({ w: 1600, h: 1200 });
    expect(imageSize(jpegHead(512, 384))).toEqual({ w: 512, h: 384 });
    expect(imageSize(jpegHead(4000, 3000, 0xc2))).toEqual({ w: 4000, h: 3000 });
    expect(imageSize(webp('VP8 ', 640, 480))).toEqual({ w: 640, h: 480 });
    expect(imageSize(webp('VP8L', 300, 200))).toEqual({ w: 300, h: 200 });
    expect(imageSize(webp('VP8X', 20000, 10))).toEqual({ w: 20000, h: 10 });
  });

  it('заголовок не прочитан — размера нет', () => {
    expect(imageSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]))).toBeNull();
    expect(imageSize(pngHead(1, 1).subarray(0, 20))).toBeNull();
    expect(imageSize(new TextEncoder().encode('RIFF....WEBPVP8Z'))).toBeNull();
  });

  it('проверка: сначала вес, потом тип, потом размер; без заголовка — «не тот тип»', () => {
    const rule = { types: ['image/jpeg'] as const, maxBytes: 100, maxSide: 512 };
    expect(imageProblem(jpegHead(512, 512), rule)).toBeNull();
    expect(imageProblem(jpegHead(513, 10), rule)).toBe('side');
    expect(imageProblem(pngHead(10, 10), rule)).toBe('type');
    expect(imageProblem(new Uint8Array(101), rule)).toBe('too_large');
    expect(imageProblem(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]), rule)).toBe('type');
    expect(imageProblem(jpegHead(0, 0), rule)).toBe('type');
    expect(
      imageProblem(pngHead(9000, 9000), { types: ['image/png', 'image/jpeg'], maxBytes: 100 }),
    ).toBeNull();
  });

  it('фото профиля (П6): JPEG до 512 КБ и не больше 512 × 512 точек', () => {
    expect(photoProblem(jpegHead(512, 512))).toBeNull();
    expect(photoProblem(jpegHead(1024, 1024))).toBe('photo_side');
    expect(photoProblem(pngHead(512, 512))).toBe('photo_type');
    expect(photoProblem(new Uint8Array(PHOTO_MAX_BYTES + 1))).toBe('photo_too_large');
  });
});
