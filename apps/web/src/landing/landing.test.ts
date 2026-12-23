import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { addDays, formatText, UI_TEXTS } from '@buhuchet/domain';
import { describe, expect, it } from 'vitest';
import { afterLogin, loginHref } from '../auth/return-to';
import {
  DEMO_CSP,
  DEMO_HEADERS,
  DEMO_PATHS,
  LEAD_DOCS_HEADERS,
  LEAD_DOCS_PATH,
  SECURITY_HEADERS,
  SITE_PAGES,
} from '../site-headers';
import { demoScreen, LANDING_VERSION } from './landing-data';
import { landingCalc, landingPriceView, type LandingPrices } from './landing-price';
import type { Translate } from '../l10n/translate';

const ORDER = ['late', 'soon', 'done'];
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

describe('данные лендинга (задача #165)', () => {
  it('landing-data.json собран из spec/ — после pnpm spec:sync нужен pnpm landing:data', () => {
    expect(() =>
      execFileSync('node', ['scripts/landing-data.mjs', '--check'], { cwd: ROOT, stdio: 'pipe' }),
    ).not.toThrow();
  });

  it('версия платформы в подвале — номер версии прототипа из spec/, без «v» и даты', () => {
    expect(LANDING_VERSION).toMatch(/^\d+$/);
  });

  it('окно «Как это выглядит»: просроченный, два ближайших и сданный — разных клиентов; просрочек не больше двух и не старше 14 дней', () => {
    for (const today of ['2026-11-01', '2026-12-23', '2027-01-15']) {
      const d = demoScreen(today);
      const kinds = d.rows.map((r) => r.kind);
      expect(kinds, today).toEqual([...kinds].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)));
      expect(kinds.filter((k) => k === 'late').length).toBeLessThanOrEqual(1);
      expect(new Set(d.rows.map((r) => r.contractor)).size).toBe(d.rows.length);
      expect(d.overdue).toBeLessThanOrEqual(2);
      for (const r of d.rows) {
        if (r.kind === 'late') expect(r.due < today && r.due >= addDays(today, -14)).toBe(true);
        if (r.kind === 'soon') expect(r.due >= today).toBe(true);
        if (r.kind === 'done') expect(r.stage).toBe(3);
        expect(r.contractor && r.type).toBeTruthy();
      }
      // Один и тот же день — одна и та же картинка.
      expect(demoScreen(today)).toEqual(d);
    }
    expect(demoScreen('2026-11-01').rows).toHaveLength(4);
  });
});

const PRICES: LandingPrices = {
  seat: 10_000,
  step: 10,
  first: 50,
  plans: [
    { name: '1 месяц', months: 1, discount: 0 },
    { name: '12 месяцев', months: 12, discount: 20 },
  ],
};

describe('цена на лендинге (прототип v215 landPrice, landFxPrice)', () => {
  const t: Translate = (key, params) => formatText(UI_TEXTS[key].ru, params);

  it('подстановки текстов — из «Цен и реквизитов»', () => {
    const v = landingPriceView(PRICES, t);
    expect(v.vars).toMatchObject({ цена: '100', шаг: 10, первая: '50', скидка: 20, пример: 25 });
    expect(v.vars['первый месяц']).toBe(UI_TEXTS['land.price.half'].ru);
    expect(v.plans.map((x) => [x.price, x.coins])).toEqual([
      ['100', 20],
      ['80', 16],
    ]);
    // Другая скидка первого месяца — процентом, без скидки — 0.
    expect(landingPriceView({ ...PRICES, first: 30 }, t).vars['первый месяц']).toContain('30');
    expect(landingPriceView({ ...PRICES, first: 0 }, t).first).toBe(0);
  });

  it('подсчёт: клиенты — пакетами по 10, экономия — против оплаты по месяцу', () => {
    expect(landingCalc(PRICES, 0, 25)).toEqual({
      pack: 30,
      monthly: 300_000,
      total: 300_000,
      saved: 0,
      months: 1,
    });
    expect(landingCalc(PRICES, 1, 30)).toEqual({
      pack: 30,
      monthly: 240_000,
      total: 2_880_000,
      saved: 720_000,
      months: 12,
    });
    expect(landingCalc(PRICES, 1, 31)?.pack).toBe(40);
    expect(landingCalc(PRICES, 9, 30)).toBeNull();
  });
});

describe('заголовки страниц и демо-версии', () => {
  const page = new RegExp(`^${SITE_PAGES}$`);

  it('демо-версия: ничего не загружает извне и не отправляет, без индексации', () => {
    const csp = DEMO_HEADERS.filter((h) => h.key === 'Content-Security-Policy');
    expect(csp).toEqual([{ key: 'Content-Security-Policy', value: DEMO_CSP }]);
    const rules = Object.fromEntries(
      DEMO_CSP.split('; ').map((r) => [r.split(' ')[0], r.split(' ').slice(1).join(' ')]),
    );
    expect(rules).toMatchObject({
      'default-src': "'none'",
      'connect-src': "'none'",
      'form-action': "'none'",
      'frame-ancestors': "'none'",
    });
    // Ни один источник не разрешает другой сайт или сам сайт: только встроенное в файл.
    expect(DEMO_CSP).not.toMatch(/https?:|'self'|\*/);
    // Песочница без своего адреса (аудит 06.12.2026, Н-26): демо для браузера — чужой сайт.
    const sandbox = rules.sandbox?.split(' ') ?? [];
    expect(sandbox).toContain('allow-scripts');
    expect(sandbox).toContain('allow-forms');
    expect(sandbox).not.toContain('allow-same-origin');
    expect(DEMO_HEADERS).toContainEqual({ key: 'X-Robots-Tag', value: 'noindex, nofollow' });
    expect(DEMO_HEADERS).toContainEqual({ key: 'X-Frame-Options', value: 'DENY' });
  });

  it('общие заголовки — всем страницам, кроме API и демо-версии', () => {
    for (const path of ['/', '/login', '/app/reports', '/demo-org/inn/123']) {
      expect([path, page.test(path)]).toEqual([path, true]);
    }
    for (const path of [...DEMO_PATHS, '/api/leads']) {
      expect([path, page.test(path)]).toEqual([path, false]);
    }
    expect(SECURITY_HEADERS.map((h) => h.key)).toContain('Content-Security-Policy');
  });
});

describe('страница второго шага заявки `/docs/<ключ>`', () => {
  it('ключ в адресе не уходит на другие сайты и не индексируется; общие заголовки действуют', () => {
    expect(LEAD_DOCS_PATH).toBe('/docs/:key');
    expect(new RegExp(`^${SITE_PAGES}$`).test('/docs/abc')).toBe(true);
    expect(LEAD_DOCS_HEADERS).toContainEqual({ key: 'Referrer-Policy', value: 'no-referrer' });
    expect(LEAD_DOCS_HEADERS).toContainEqual({ key: 'X-Robots-Tag', value: 'noindex, nofollow' });
    expect(LEAD_DOCS_HEADERS.map((h) => h.key)).not.toContain('Content-Security-Policy');
  });
});

describe('возврат на страницу программы после входа', () => {
  it('страница входа с адресом возврата — только для страниц программы', () => {
    expect(loginHref('/app/reports/all?x=1')).toBe('/login?next=%2Fapp%2Freports%2Fall%3Fx%3D1');
    expect(loginHref('/app')).toBe('/login');
    expect(loginHref(null)).toBe('/login');
    expect(loginHref('//evil.example/app')).toBe('/login');
    expect(loginHref('https://evil.example/app')).toBe('/login');
  });

  it('после входа — адрес из next, если это страница программы, иначе /app', () => {
    expect(afterLogin('/app/tasks')).toBe('/app/tasks');
    expect(afterLogin(['/app/tasks', '/app/reports'])).toBe('/app');
    expect(afterLogin('/login')).toBe('/app');
    expect(afterLogin('/app/../admin')).toBe('/app');
    expect(afterLogin(undefined)).toBe('/app');
  });
});
