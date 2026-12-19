import { describe, expect, it, vi } from 'vitest';
import type { ApiDeps } from './deps';
import { guardRejections } from './runtime';

describe('необработанный отказ промиса (доработки 19.12.2026, П3)', () => {
  it('в журнал и Sentry, процесс работает дальше; обработчик ставится один раз на процесс', async () => {
    const key = Symbol.for('buhuchet.rejection-guard');
    const g = globalThis as Record<symbol, unknown>;
    const had = g[key];
    const before = process.listeners('unhandledRejection');
    delete g[key];
    const error = vi.fn();
    const capture = vi.fn(async () => {});
    const deps = { logger: { error } as unknown as ApiDeps['logger'], errors: { capture } };
    try {
      guardRejections(deps);
      guardRejections(deps);
      const added = process.listeners('unhandledRejection').filter((l) => !before.includes(l));
      expect(added).toHaveLength(1);
      const reason = Object.assign(new Error('write CONNECTION_CLOSED'), {
        code: 'CONNECTION_CLOSED',
      });
      added[0]!(reason, Promise.resolve());
      expect(error).toHaveBeenCalledWith({ err: reason }, expect.any(String));
      expect(capture).toHaveBeenCalledWith(reason, { unhandled: 'rejection' });
    } finally {
      for (const l of process.listeners('unhandledRejection')) {
        if (!before.includes(l)) process.off('unhandledRejection', l);
      }
      if (had === undefined) delete g[key];
      else g[key] = had;
    }
  });
});
