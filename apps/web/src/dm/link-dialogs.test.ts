import { DM_LINK_CODE_RE, type Translate } from '@buhuchet/domain';
import type { DmLinkTemplateOption } from '@buhuchet/shared';
import { describe, expect, it } from 'vitest';
import { pageDashSum } from '../contractor-page/page-dash';
import { linkDefaultTemplate, linkTermText, newLinkCode } from './link-dialogs';

/*
 * Окно «Новая ссылка» и блок «Дашборды» страницы контрагента (доработки 11.12.2026: дашборды в Витрине
 * данных и просмотр по ссылке, блок 5, пункты 2–3; блок 7; этап 1; прототип v207 `dlCode`, `dlNewDlg`,
 * `dlCpSec`).
 */

const t = ((key: string, params?: Record<string, unknown>) =>
  params ? `${key}${JSON.stringify(params)}` : key) as Translate;

const tpl = (code: string): DmLinkTemplateOption => ({
  id: `00000000-0000-4000-8000-${code.length.toString().padStart(12, '0')}`,
  code,
  name: code,
  module: null,
  cp: false,
  params: [],
});

describe('окно «Новая ссылка»', () => {
  it('случайный код — 2 цифры и 2 латинские буквы в любом порядке', () => {
    const codes = Array.from({ length: 200 }, () => newLinkCode());
    for (const code of codes) expect(code).toMatch(DM_LINK_CODE_RE);
    expect(new Set(codes).size).toBeGreaterThan(150);
  });

  it('срок — «N дней» с числом по-русски', () => {
    expect(linkTermText(t, 1)).toBe('dm.lnk.new.term.one{"n":1}');
    expect(linkTermText(t, 3)).toBe('dm.lnk.new.term.few{"n":3}');
    expect(linkTermText(t, 30)).toBe('dm.lnk.new.term.many{"n":30}');
  });

  it('шаблон по умолчанию: заданный, иначе «Отчёты к сдаче», иначе первый', () => {
    const list = [tpl('a'), tpl('reports-due'), tpl('cps-x')];
    expect(linkDefaultTemplate(list, 'cps-x')?.code).toBe('cps-x');
    expect(linkDefaultTemplate(list, 'нет')?.code).toBe('reports-due');
    expect(linkDefaultTemplate([tpl('a'), tpl('b')])?.code).toBe('a');
    expect(linkDefaultTemplate([])).toBeNull();
  });
});

describe('блок «Дашборды» страницы контрагента', () => {
  it('строка-итог в заголовке — число дашбордов', () => {
    expect(pageDashSum(t, 1)).toBe('pub.dash.count.one{"n":1}');
    expect(pageDashSum(t, 5)).toBe('pub.dash.count.many{"n":5}');
  });
});
