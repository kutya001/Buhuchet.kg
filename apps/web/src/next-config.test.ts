import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import config from '../next.config';

const require = createRequire(import.meta.url);

describe('next.config.ts', () => {
  it('оптимизация картинок Next.js выключена, список разрешённых адресов картинок пустой', () => {
    expect(config.images).toEqual({ unoptimized: true, localPatterns: [] });
  });

  // На Vercel маршрут `/_next/image` обслуживает служба площадки: адаптер площадки берёт список
  // `localPatterns` из настроек после того, как Next.js дополнил его сам (docs/decisions.md п. О-86). Тест
  // держит только это дополнение: пустой список должен остаться списком «только картинки из сборки». Что
  // получила и применила сама служба, тест не видит — это проверяет запрос к стенду. Изменит Next.js правило
  // (обновление пакета) — тест покраснеет, и поведение стенда проверяют заново.
  it('пустой список Next.js дополняет только картинками из сборки: файлы сайта и адреса API под него не подходят', async () => {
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
    // Копия: Next.js дописывает свои строки прямо в переданный список. Вызов в файле один: ответ `loadConfig`
    // запоминает по фазе и папке, второй вызов с другими настройками получил бы ответ первого.
    const appDir = fileURLToPath(new URL('..', import.meta.url));
    const resolved = await loadConfig(PHASE_PRODUCTION_BUILD, appDir, {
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
    // Проверка самой функции: картинка из сборки под список подходит, с параметрами в адресе — нет.
    expect(hasLocalMatch(patterns, '/_next/static/media/a.png')).toBe(true);
    expect(hasLocalMatch(patterns, '/_next/static/media/a.png?x=1')).toBe(false);
  });

  it('`next dev` не пишет в рабочую папку AGENTS.md с правилами и напоминаниями для ИИ-агентов', () => {
    expect(config.agentRules).toBe(false);
    // Весь `experimental`: опытные настройки Next.js (agentFeedback, imgOptSafeMode) без решения не включаем.
    expect(config.experimental).toEqual({ agentUpgrade: false });
  });
});
