import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import config from '../next.config';

const require = createRequire(import.meta.url);

describe('next.config.ts', () => {
  it('оптимизация картинок Next.js выключена — маршрута /_next/image нет', () => {
    expect(config.images).toEqual({ unoptimized: true, localPatterns: [] });
  });

  // На Vercel маршрут `/_next/image` обслуживает служба площадки: ей уходит список `localPatterns` после
  // того, как Next.js дополнил его сам (docs/decisions.md п. О-86). Тест держит это дополнение: пустой список
  // должен остаться списком «только картинки из сборки». Изменит Next.js правило (обновление пакета) — тест
  // покраснеет, и поведение стенда проверяют заново запросом.
  it('служба картинок площадки получает список без файлов сайта: только картинки из сборки', async () => {
    const loadConfig = (
      require('next/dist/server/config') as {
        default: (
          phase: string,
          dir: string,
          options: { customConfig: object },
        ) => Promise<{ images: { localPatterns: { pathname?: string; search?: string }[] } }>;
      }
    ).default;
    const { PHASE_PRODUCTION_BUILD } = require('next/constants') as {
      PHASE_PRODUCTION_BUILD: string;
    };
    const { hasLocalMatch } = require('next/dist/shared/lib/match-local-pattern') as {
      hasLocalMatch: (patterns: object[] | undefined, url: string) => boolean;
    };
    // Копия: Next.js дописывает свои строки прямо в переданный список.
    const resolved = await loadConfig(PHASE_PRODUCTION_BUILD, process.cwd(), {
      customConfig: { images: structuredClone(config.images) },
    });
    const patterns = resolved.images.localPatterns;
    expect(patterns).toEqual([
      { pathname: '/_next/static/media/**', search: '' },
      { pathname: '/_next/static/immutable/media/**', search: '' },
    ]);
    for (const url of [
      '/og.jpg',
      '/favicon.ico',
      '/demo.html',
      '/api/landing/videos/1/cover',
      '/api/files/1',
    ])
      expect(hasLocalMatch(patterns, url), url).toBe(false);
  });

  it('`next dev` не пишет в рабочую папку AGENTS.md с правилами и напоминаниями для ИИ-агентов', () => {
    expect(config.agentRules).toBe(false);
    // Весь `experimental`: опытные настройки Next.js (agentFeedback, imgOptSafeMode) без решения не включаем.
    expect(config.experimental).toEqual({ agentUpgrade: false });
  });
});
