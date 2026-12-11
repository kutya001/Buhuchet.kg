import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiDeps } from '../../deps';
import { gdrivePickerHandler } from './gdrive';

/*
 * Журнал «gdrive keys not usable» (доработки 08.12.2026, docs/decisions.md п. О-96): ключи вписаны,
 * а кнопки нет — один раз за процесс имена негодных переменных и вид ошибки, без значений.
 */
type Fake = { header: ReturnType<typeof vi.fn>; json: (body: unknown, status: number) => unknown };

function run(config: Partial<ApiDeps['config']>, times = 1) {
  const warn = vi.fn();
  const deps = { config, logger: { warn } } as unknown as ApiDeps;
  const handler = gdrivePickerHandler(deps) as unknown as (c: Fake) => unknown;
  const bodies: unknown[] = [];
  for (let i = 0; i < times; i++) {
    bodies.push(handler({ header: vi.fn(), json: (body) => body }));
  }
  return { warn, bodies };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('ключи Google Диска: запись в журнал', () => {
  it('ключ не того вида — имена и вид ошибки один раз, без значений; ответ picker: null', () => {
    vi.stubEnv('GOOGLE_PICKER_CLIENT_ID', '123456789012-abc123.apps.googleusercontent.com');
    vi.stubEnv('GOOGLE_PICKER_API_KEY', `AIza${'A1_-'.repeat(8)}xyz`);
    vi.stubEnv('GOOGLE_PICKER_APP_ID', 'buhuchet-517114');
    const { warn, bodies } = run({}, 3);
    expect(bodies).toEqual([{ picker: null }, { picker: null }, { picker: null }]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toEqual({
      gdrive: [{ name: 'GOOGLE_PICKER_APP_ID', problem: 'format' }],
    });
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/buhuchet-517114|AIza|googleusercontent/);
  });

  it('не задан ни один — журнал молчит; заданы все три — ключи в ответе, журнал молчит', () => {
    vi.stubEnv('GOOGLE_PICKER_CLIENT_ID', '');
    vi.stubEnv('GOOGLE_PICKER_API_KEY', '');
    vi.stubEnv('GOOGLE_PICKER_APP_ID', '');
    expect(run({}).warn).not.toHaveBeenCalled();
    const keys = {
      GOOGLE_PICKER_CLIENT_ID: '123456789012-abc123.apps.googleusercontent.com',
      GOOGLE_PICKER_API_KEY: `AIza${'A1_-'.repeat(8)}xyz`,
      GOOGLE_PICKER_APP_ID: '123456789012',
    };
    const ok = run(keys);
    expect(ok.warn).not.toHaveBeenCalled();
    expect(ok.bodies[0]).toEqual({
      picker: {
        clientId: keys.GOOGLE_PICKER_CLIENT_ID,
        apiKey: keys.GOOGLE_PICKER_API_KEY,
        appId: '123456789012',
      },
    });
  });
});
