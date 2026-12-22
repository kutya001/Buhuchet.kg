import { describe, expect, it } from 'vitest';
import { centerSquare, shapeCrop } from './image-crop';

describe('обрезка картинки в браузере', () => {
  it('квадрат по центру — по меньшей стороне', () => {
    expect(centerSquare(4000, 3000)).toEqual({ x: 500, y: 0, k: 3000 });
    expect(centerSquare(1080, 1920)).toEqual({ x: 0, y: 420, k: 1080 });
    expect(centerSquare(512, 512)).toEqual({ x: 0, y: 0, k: 512 });
    expect(centerSquare(0, 10)).toEqual({ x: 0, y: 5, k: 0 });
  });

  it('кадр фото сайта: рамка по форме, сдвиг по свободному месту, ширина не больше предела', () => {
    // Широкое 16 : 9 из 4000 × 3000: рамка 4000 × 2250, по вертикали свободно 750 точек.
    expect(shapeCrop(4000, 3000, 16 / 9, 50, 50, 1920)).toEqual({
      sx: 0,
      sy: 375,
      cw: 4000,
      ch: 2250,
      w: 1920,
      h: 1080,
    });
    // Портрет 3 : 4 из 1000 × 500: рамка 375 × 500, сдвиг влево до края.
    expect(shapeCrop(1000, 500, 3 / 4, 0, 50, 1920)).toMatchObject({
      sx: 0,
      sy: 0,
      cw: 375,
      w: 375,
    });
    expect(shapeCrop(1000, 500, 1, 150, -5, 1920)).toMatchObject({ sx: 500, sy: 0 });
  });
});
