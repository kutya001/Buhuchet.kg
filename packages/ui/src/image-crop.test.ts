import { describe, expect, it } from 'vitest';
import { centerSquare } from './image-crop';

describe('обрезка картинки в браузере', () => {
  it('квадрат по центру — по меньшей стороне', () => {
    expect(centerSquare(4000, 3000)).toEqual({ x: 500, y: 0, k: 3000 });
    expect(centerSquare(1080, 1920)).toEqual({ x: 0, y: 420, k: 1080 });
    expect(centerSquare(512, 512)).toEqual({ x: 0, y: 0, k: 512 });
    expect(centerSquare(0, 10)).toEqual({ x: 0, y: 5, k: 0 });
  });
});
