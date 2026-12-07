import { describe, expect, it } from 'vitest';
import config from '../next.config';

describe('next.config.ts', () => {
  // Маршрут `/_next/image` Next.js включает сам; без входа он скачивает картинку по адресу сайта,
  // разбирает её и кладёт на диск. Сайт им не пользуется (docs/decisions.md п. О-86).
  it('оптимизация картинок Next.js выключена — маршрута /_next/image нет', () => {
    expect(config.images).toEqual({ unoptimized: true });
  });
});
