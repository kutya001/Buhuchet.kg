import { describe, expect, it } from 'vitest';
import { themeChangeKind, waveOrigin } from './browser';

describe('смена темы круговой волной (прототип v179, ui/shell.js setTheme)', () => {
  it('«Уменьшить движение» — тема меняется сразу, даже если браузер умеет волну', () => {
    expect(themeChangeKind(true, true)).toBe('instant');
    expect(themeChangeKind(true, false)).toBe('instant');
  });

  it('браузер с View Transitions — волна, без них — плавная смена цветов', () => {
    expect(themeChangeKind(false, true)).toBe('wave');
    expect(themeChangeKind(false, false)).toBe('fade');
  });

  it('волна расходится из середины нажатой кнопки до дальнего угла экрана и ещё 90 px (прототип v179)', () => {
    // Кнопка темы верхней панели — справа вверху: дальний угол — левый нижний.
    expect(
      waveOrigin({ left: 1300, top: 10, width: 32, height: 32 }, { width: 1366, height: 768 }),
    ).toEqual({
      x: 1316,
      y: 26,
      max: Math.ceil(Math.hypot(1316, 742)) + 90,
    });
  });

  it('кнопки нет или она скрыта (нулевая ширина) — волна от правого верхнего угла', () => {
    const at = waveOrigin(null, { width: 390, height: 844 });
    expect([at.x, at.y]).toEqual([366, 24]);
    expect(
      waveOrigin({ left: 0, top: 0, width: 0, height: 0 }, { width: 390, height: 844 }),
    ).toEqual(at);
  });
});
