import { UI_TEXTS } from '@buhuchet/domain';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAGE_TEXTS, pageTexts, textCovered, type TextsPage } from './page-texts';

const WEB = resolve(__dirname, '../..');
const PACKAGES = resolve(WEB, '../../packages');
const KEYS = Object.keys(UI_TEXTS);

/**
 * Клиентские части страниц вне программы: от них — по импортам. Серверные файлы (`server-only`) не
 * считаются: им словарь целиком даёт `getT()` на сервере, в страницу он не уходит. Пакеты домена и
 * схем не обходятся: их вход тянет все модули; ключи, которые они отдают экрану (статусы, сообщения
 * схем форм), покрывают начала ключей в списках (`land.`, `auth.`, `pub.`, `err.`).
 */
const ENTRIES: Record<Exclude<TextsPage, 'program'>, string[]> = {
  landing: ['src/landing/landing.tsx'],
  login: ['src/auth/login-screen.tsx', 'src/shell/brand-intro.tsx'],
  setpass: ['src/telegram/setpass-screen.tsx'],
  contractorPage: ['src/contractor-page/public-page.tsx'],
  dashLink: ['src/dm/dash/dash-link-screen.tsx'],
  site: ['src/site/public-site.tsx'],
  aiConnect: ['src/ai/connect-screen.tsx'],
  health: ['app/health/page.tsx'],
};

const EXTS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];
function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else if (spec === '@buhuchet/ui') base = join(PACKAGES, 'ui/src/index');
  else if (spec.startsWith('@buhuchet/ui/')) {
    const [, pkg, ...rest] = spec.split('/');
    base = join(PACKAGES, pkg!, 'src', ...rest);
  } else return null;
  for (const e of EXTS) {
    const file = base + e;
    if (existsSync(file) && statSync(file).isFile()) return file;
  }
  return null;
}

/** Ключи словаря, которые может показать код от `entries`: строки-ключи и начала ключей в шаблонах. */
function pageKeys(entries: string[]): string[] {
  const seen = new Set<string>();
  const literals = new Set<string>();
  const prefixes = new Set<string>();
  const stack = entries.map((e) => join(WEB, e));
  while (stack.length) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const src = readFileSync(file, 'utf8');
    if (/^import 'server-only';/m.test(src)) continue;
    for (const m of src.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      const next = resolveImport(file, m[1]!);
      if (next && !/\.(test|spec)\.tsx?$/.test(next)) stack.push(next);
    }
    for (const m of src.matchAll(/['"]([a-zA-Z][\w-]*(?:\.[\w-]+)+)['"]/g)) literals.add(m[1]!);
    for (const m of src.matchAll(/[`'"]([a-zA-Z][\w-]*(?:\.[\w-]+)*\.)(?:\$\{|['"])/g)) {
      prefixes.add(m[1]!);
    }
  }
  return KEYS.filter(
    (k) => literals.has(k) || [...prefixes].some((p) => p.length > 2 && k.startsWith(p)),
  );
}

describe('тексты страниц вне программы (аудит 06.12.2026, Н-60)', () => {
  for (const [page, entries] of Object.entries(ENTRIES) as [
    Exclude<TextsPage, 'program'>,
    string[],
  ][]) {
    it(`${page}: каждый ключ словаря из кода страницы уходит в неё`, () => {
      const missing = pageKeys(entries).filter((k) => !textCovered(k, PAGE_TEXTS[page]));
      expect(missing).toEqual([]);
    });
  }

  it('страница получает только свою часть словаря, программа — тексты отказа', () => {
    const all = Object.fromEntries(KEYS.map((k) => [k, k]));
    const landing = pageTexts(all, 'landing');
    expect(Object.keys(landing).length).toBeGreaterThan(100);
    expect(Object.keys(landing).length).toBeLessThan(KEYS.length / 3);
    expect(Object.keys(landing).every((k) => textCovered(k, PAGE_TEXTS.landing))).toBe(true);
    expect(Object.keys(pageTexts(all, 'program')).sort()).toEqual(
      ['err.network', 'err.unknown', 'grid.retry'].sort(),
    );
  });
});
