import { defaultUiTexts } from '@buhuchet/domain';
import type { AdminSiteItem } from '@buhuchet/shared';
import { describe, expect, it } from 'vitest';
import { makeTranslate } from '../../l10n/translate';
import {
  adminSiteState,
  complaintReasonText,
  newTemplateCode,
  siteSlugText,
  TEMPLATE_KINDS,
  templateBlocks,
  templateKind,
  templateWidth,
} from './admin-model';

const site = (patch: Partial<AdminSiteItem> = {}): AdminSiteItem => ({
  orgId: '00000000-0000-4000-8000-000000000001',
  name: 'ОсОО «Учёт»',
  slug: 'uchet',
  orgStatus: 'active',
  publishedAt: '2026-12-20T10:00:00.000Z',
  offReason: null,
  offAt: null,
  reviewAt: null,
  writesOff: false,
  siteOn: true,
  paidUntil: '2026-12-31',
  isDemo: false,
  views30: 0,
  complaints: 0,
  complaintsNew: 0,
  appeals30: 0,
  ...patch,
});

describe('состояние сайта в Админке (прототип sadmRows)', () => {
  const today = '2026-12-21';

  it('опубликован, пока подписка оплачена; 30 дней после «Оплачено до» — виден без форм, дальше скрыт', () => {
    expect(adminSiteState(site(), today)).toBe('pub');
    expect(adminSiteState(site({ paidUntil: '2026-11-21' }), today)).toBe('sub30');
    expect(adminSiteState(site({ paidUntil: today }), today)).toBe('pub');
    expect(adminSiteState(site({ paidUntil: '2026-11-20' }), today)).toBe('hidden');
    expect(adminSiteState(site({ paidUntil: null }), today)).toBe('hidden');
    expect(adminSiteState(site({ paidUntil: null, isDemo: true }), today)).toBe('pub');
  });

  it('снят администратором — «Снят», после «Отправить на проверку» — «ждёт проверки»', () => {
    expect(adminSiteState(site({ offReason: 'Чужие фото' }), today)).toBe('off');
    expect(
      adminSiteState(
        site({ offReason: 'Чужие фото', reviewAt: '2026-12-21T01:00:00.000Z' }),
        today,
      ),
    ).toBe('review');
  });

  it('заблокированная организация, не опубликован или функция «Сайт» выключена', () => {
    expect(adminSiteState(site({ orgStatus: 'blocked' }), today)).toBe('blocked');
    expect(adminSiteState(site({ publishedAt: null }), today)).toBe('draft');
    expect(adminSiteState(site({ siteOn: false }), today)).toBe('draft');
  });
});

describe('состав шаблона (прототип sadmTplDlg)', () => {
  it('без шапки, подвала, «Видео» и «Карты»', () => {
    expect(TEMPLATE_KINDS).not.toContain('head');
    expect(TEMPLATE_KINDS).not.toContain('foot');
    expect(TEMPLATE_KINDS).not.toContain('video');
    expect(TEMPLATE_KINDS).not.toContain('map');
  });

  it('шапка и подвал всегда, блоки — в порядке плиток, раскладка отмеченных сохраняется', () => {
    const was = ['head', { k: 'about', w: 6 }, 'hero', { k: 'services', w: 6 }, 'foot'];
    expect(templateBlocks(was, ['services', 'about', 'faq'])).toEqual([
      'head',
      { k: 'about', w: 6 },
      'faq',
      { k: 'services', w: 6 },
      'foot',
    ]);
  });

  it('вид и ширина блока шаблона', () => {
    expect(templateKind('hero')).toBe('hero');
    expect(templateKind({ k: 'about', w: 6 })).toBe('about');
    expect(templateKind('nope')).toBeNull();
    expect(templateWidth({ k: 'about', w: 6 })).toBe(6);
    expect(templateWidth('about')).toBe(12);
  });

  it('код нового шаблона подходит схеме записи', () => {
    expect(newTemplateCode(Date.UTC(2026, 11, 21))).toMatch(/^[a-z0-9-]{1,40}$/);
  });
});

describe('причина жалобы в Админке', () => {
  it('код причины — словами из окна «Пожаловаться», незнакомый — как есть', () => {
    const t = ((k: string) => `[${k}]`) as Parameters<typeof complaintReasonText>[0];
    expect(complaintReasonText(t, 'stolen')).toBe('[site.cmp.why.stolen]');
    expect(complaintReasonText(t, 'нечто')).toBe('нечто');
  });
});

it('«Смена адреса сайта» — было, стало и до какого дня ведёт старый адрес', () => {
  const t = makeTranslate(defaultUiTexts());
  expect(siteSlugText(t, { from: 'uchet', to: 'uchet-plus' }, '2027-03-22')).toBe(
    'Смена адреса сайта: uchet → uchet-plus; старый адрес ведёт на новый до 22.03.2027',
  );
});
