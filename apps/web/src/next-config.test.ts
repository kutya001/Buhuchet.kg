import { describe, expect, it } from 'vitest';
import config from '../next.config';

describe('next.config.ts', () => {
  it('оптимизация картинок Next.js выключена — маршрута /_next/image нет', () => {
    expect(config.images).toEqual({ unoptimized: true });
  });

  it('`next dev` не пишет в рабочую папку AGENTS.md с правилами и напоминаниями для ИИ-агентов', () => {
    expect(config.agentRules).toBe(false);
    // Весь `experimental`: опытные настройки Next.js (agentFeedback, imgOptSafeMode) без решения не включаем.
    expect(config.experimental).toEqual({ agentUpgrade: false });
  });
});
