import { describe, expect, it } from 'vitest';
import { SHOT_MAX_BYTES, shotClean, shotMime, shotName } from './shots';

const enc = (s: string) => Array.from(s, (ch) => ch.charCodeAt(0));
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
/** Блок PNG: длина, тип, данные и четыре байта контрольной суммы (её разбор не проверяет). */
const chunk = (type: string, data: number[]) => [
  ...u32(data.length),
  ...enc(type),
  ...data,
  0,
  0,
  0,
  0,
];
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (...chunks: number[][]) => new Uint8Array([...PNG_SIG, ...chunks.flat()]);
const IHDR = chunk('IHDR', new Array(13).fill(1));
const IDAT = chunk('IDAT', [9, 9, 9]);
const IEND = chunk('IEND', []);

/** Блок JPEG: маркер и длина (с двумя байтами длины). */
const seg = (marker: number, data: number[]) => [
  0xff,
  marker,
  ((data.length + 2) >> 8) & 255,
  (data.length + 2) & 255,
  ...data,
];
const SOI = [0xff, 0xd8];
const EOI = [0xff, 0xd9];
const jpeg = (...parts: number[][]) => new Uint8Array([...SOI, ...parts.flat()]);
const APP0 = seg(0xe0, enc('JFIF\0'));
const SOS = [...seg(0xda, [1, 2, 3]), 7, 7, 0xff, 0x00, 7, ...EOI];

describe('снимки экрана: тип по содержимому и без скрытых данных (блок 7, пункт 3)', () => {
  it('тип — по первым байтам; HTML под видом картинки — не картинка', () => {
    expect(shotMime(png(IHDR, IEND))).toBe('image/png');
    expect(shotMime(jpeg(APP0, SOS))).toBe('image/jpeg');
    expect(shotMime(new TextEncoder().encode('<html><script>alert(1)</script>'))).toBe(null);
    expect(shotClean(new TextEncoder().encode('<svg onload=alert(1)>'))).toEqual({
      ok: false,
      problem: 'shot_type',
    });
  });

  it('больше 5 МБ — отказ до разбора', () => {
    const big = new Uint8Array(SHOT_MAX_BYTES + 1);
    big.set(PNG_SIG);
    expect(shotClean(big)).toEqual({ ok: false, problem: 'shot_too_large' });
  });

  it('PNG: подписи, EXIF и время убираются, картинка остаётся', () => {
    const src = png(
      IHDR,
      chunk('tEXt', enc('GPS\0Bishkek 42.87')),
      chunk('eXIf', [1, 2, 3]),
      chunk('iTXt', enc('Author\0\0\0\0\0Kutman')),
      chunk('zTXt', [1]),
      chunk('tIME', [7, 0xea, 11, 28, 0, 0, 0]),
      IDAT,
      IEND,
    );
    const r = shotClean(src);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.mime).toBe('image/png');
    expect(Array.from(r.bytes)).toEqual([...PNG_SIG, ...IHDR, ...IDAT, ...IEND]);
    expect(new TextDecoder().decode(r.bytes)).not.toContain('Bishkek');
  });

  it('PNG: остаются только блоки картинки и цвета — частные, происхождения и редакторов уходят', () => {
    const plte = chunk('PLTE', [0, 0, 0]);
    const srgb = chunk('sRGB', [0]);
    const phys = chunk('pHYs', [0, 0, 0, 1, 0, 0, 0, 1, 1]);
    const src = png(
      IHDR,
      srgb,
      chunk('caBX', enc('c2pa author')),
      plte,
      chunk('prVt', [1]),
      phys,
      IDAT,
      IEND,
    );
    const r = shotClean(src);
    expect(r.ok && Array.from(r.bytes)).toEqual([
      ...PNG_SIG,
      ...IHDR,
      ...srgb,
      ...plte,
      ...phys,
      ...IDAT,
      ...IEND,
    ]);
    // Хвост после IEND (вложенный файл) не сохраняется.
    const tail = shotClean(new Uint8Array([...png(IHDR, IDAT, IEND), ...enc('<script>')]));
    expect(tail.ok && Array.from(tail.bytes)).toEqual([...PNG_SIG, ...IHDR, ...IDAT, ...IEND]);
  });

  it('PNG: обрезанный, без IHDR первым или без IEND — отказ', () => {
    expect(shotClean(png(IHDR, IDAT))).toEqual({ ok: false, problem: 'shot_broken' });
    expect(shotClean(png(IDAT, IHDR, IEND))).toEqual({ ok: false, problem: 'shot_broken' });
    const cut = png(IHDR, IDAT, IEND).subarray(0, 30);
    expect(shotClean(cut)).toEqual({ ok: false, problem: 'shot_broken' });
    expect(shotClean(png(IHDR, chunk('ab!d', []), IEND))).toEqual({
      ok: false,
      problem: 'shot_broken',
    });
    // Хвост после IEND не сохраняется: туда можно спрятать что угодно.
    const tail = shotClean(new Uint8Array([...png(IHDR, IDAT, IEND), ...enc('secret')]));
    expect(tail.ok && Array.from(tail.bytes)).toEqual([...PNG_SIG, ...IHDR, ...IDAT, ...IEND]);
  });

  it('JPEG: EXIF, XMP, IPTC и комментарии убираются, ICC и Adobe остаются', () => {
    const exif = seg(0xe1, enc('Exif\0\0GPS 42.87'));
    const xmp = seg(0xe1, enc('http://ns.adobe.com/xap/1.0/\0<x/>'));
    const iptc = seg(0xed, enc('Photoshop 3.0\0author'));
    const com = seg(0xfe, enc('camera'));
    const icc = seg(0xe2, enc('ICC_PROFILE\0\x01\x01abc'));
    const mpf = seg(0xe2, enc('MPF\0more'));
    const adobe = seg(0xee, enc('Adobe\0\x64'));
    const dqt = seg(0xdb, [0, 1, 2]);
    const r = shotClean(jpeg(APP0, exif, xmp, iptc, com, icc, mpf, adobe, dqt, SOS));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.mime).toBe('image/jpeg');
    expect(Array.from(r.bytes)).toEqual([...SOI, ...APP0, ...icc, ...adobe, ...dqt, ...SOS]);
    const text = new TextDecoder('latin1').decode(r.bytes);
    for (const s of ['GPS', 'xap', 'author', 'camera', 'MPF']) expect(text).not.toContain(s);
  });

  it('JPEG: всё после первого конца картинки отрезается (второй файл, архив, скрипт)', () => {
    const r = shotClean(jpeg(APP0, SOS, ...[enc('PK\x03\x04<hta>'), EOI]));
    expect(r.ok && Array.from(r.bytes)).toEqual([...SOI, ...APP0, ...SOS]);
  });

  it('JPEG: без начала данных, без конца или с неверной длиной блока — отказ', () => {
    expect(shotClean(jpeg(APP0, EOI)).ok).toBe(true);
    expect(shotClean(jpeg(APP0))).toEqual({ ok: false, problem: 'shot_broken' });
    expect(shotClean(jpeg(APP0, seg(0xda, [1]), [5, 5]))).toEqual({
      ok: false,
      problem: 'shot_broken',
    });
    expect(shotClean(jpeg([0xff, 0xe1, 0x40, 0x00, 1, 2]))).toEqual({
      ok: false,
      problem: 'shot_broken',
    });
    expect(shotClean(jpeg([0x12, 0x34]))).toEqual({ ok: false, problem: 'shot_type' });
    expect(shotClean(jpeg([0xff, 0xd0]))).toEqual({ ok: false, problem: 'shot_broken' });
    expect(shotClean(jpeg([0xff, 0xe1, 0x00, 0x01]))).toEqual({
      ok: false,
      problem: 'shot_broken',
    });
  });

  it('имя: без пути и служебных знаков, пустое — по типу', () => {
    expect(shotName('C:\\Users\\a\\Снимок 1.png', 'image/png')).toBe('Снимок 1.png');
    expect(shotName('../../etc/x<y>.jpg', 'image/jpeg')).toBe('xy.jpg');
    expect(shotName('  ', 'image/png')).toBe('screenshot.png');
    expect(shotName('', 'image/jpeg')).toBe('screenshot.jpg');
    expect(shotName('a'.repeat(300), 'image/png')).toHaveLength(200);
    expect(shotName('a'.repeat(300), 'image/png')).toMatch(/^a+\.png$/);
  });

  it('имя: окончание по содержимому, без знаков смены направления и точки в конце (п. 11 защиты)', () => {
    expect(shotName('Ошибка.hta', 'image/png')).toBe('Ошибка.hta.png');
    expect(shotName('x.bat', 'image/jpeg')).toBe('x.bat.jpg');
    expect(shotName('x.png.lnk', 'image/png')).toBe('x.png.lnk.png');
    expect(shotName('снимок\u202egnp.hta', 'image/png')).toBe('снимокgnp.hta.png');
    expect(shotName('a\u2066b\u200f.png', 'image/png')).toBe('ab.png');
    expect(shotName('a.png.', 'image/png')).toBe('a.png');
    expect(shotName('a.exe. . ', 'image/png')).toBe('a.exe.png');
    expect(shotName('x.jpg', 'image/png')).toBe('x.jpg.png');
    expect(shotName('Фото.JPEG', 'image/jpeg')).toBe('Фото.JPEG');
    expect(shotName('...', 'image/jpeg')).toBe('screenshot.jpg');
    // Много пробелов и табуляций не в конце — без долгого перебора (CodeQL: polynomial regex).
    expect(shotName(`a${'\t'.repeat(50_000)}b`, 'image/png')).toBe('ab.png');
    expect(shotName(`a${' '.repeat(50_000)}b`, 'image/png')).toBe('a.png');
  });
});
