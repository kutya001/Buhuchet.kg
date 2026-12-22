import { describe, expect, it } from 'vitest';
import { productionCalendar } from '../platform-dicts/calendar';
import {
  siteAppealFirstName,
  siteAppealNoticeName,
  siteAppealRepeatBy,
  siteAppealRepeatDue,
  siteAppealResults,
  siteAppealsOn,
  siteAppealTelegram,
  siteServiceNames,
  siteWriteKinds,
} from './appeals';

// Правила обращений с сайта (доработки 20.12.2026, сайт П8, П9; прототип site-appeals.js, site-public.js).

describe('обращения с сайта: итоги, вкладка, форма', () => {
  it('сообщение контрагента закрывают только «Ответили» и «Отказ», обращение с сайта — любым итогом', () => {
    expect(siteAppealResults('cp')).toEqual(['answered', 'refused']);
    expect(siteAppealResults('lead')).toEqual(['client', 'answered', 'refused', 'spam']);
    expect(siteAppealResults('q')).toEqual(siteAppealResults('lead'));
  });

  it('вкладка — при включённом «Сайте организации» или «Странице контрагента» и праве', () => {
    const can = (yes: boolean) => () => yes;
    expect(siteAppealsOn({ site: true }, can(true))).toBe(true);
    expect(siteAppealsOn({ cppage: true }, can(true))).toBe(true);
    expect(siteAppealsOn({ site: true, cppage: true }, can(false))).toBe(false);
    expect(siteAppealsOn({ site: false }, can(true))).toBe(false);
  });

  it('какие обращения принимает блок «Написать нам»: обе кнопки, одна, ни одной, блок скрыт', () => {
    const kinds = (b: object) => siteWriteKinds({ blocks: [{ k: 'hero' }, { k: 'write', ...b }] });
    expect(kinds({})).toEqual(['lead', 'q']);
    expect(kinds({ lead: false })).toEqual(['q']);
    expect(kinds({ q: false })).toEqual(['lead']);
    expect(kinds({ lead: false, q: false })).toEqual([]);
    expect(kinds({ hide: true })).toEqual([]);
    expect(siteWriteKinds({ blocks: [{ k: 'hero' }] })).toEqual([]);
  });

  it('«Что нужно» — названия услуг показанного блока, без пустых', () => {
    const items = [{ name: ' Регистрация ' }, { name: ' ' }, {}, { name: 'Учёт' }];
    expect(siteServiceNames({ blocks: [{ k: 'services', items }] })).toEqual([
      'Регистрация',
      'Учёт',
    ]);
    expect(siteServiceNames({ blocks: [{ k: 'services', hide: true, items }] })).toEqual([]);
    expect(siteServiceNames({ blocks: [] })).toEqual([]);
  });

  it('имя в сообщении бота: адреса, «@имя» и команды не становятся ссылками', () => {
    expect(siteAppealNoticeName('Айбек Токтогулов')).toBe('Айбек Токтогулов');
    expect(siteAppealNoticeName('С.Токтогулов')).toBe('С. Токтогулов');
    expect(siteAppealNoticeName('войдите https://evil.example/login')).toBe(
      'войдите https: evil. example login',
    );
    expect(siteAppealNoticeName('@admin /start')).toBe('admin start');
  });

  it('повтор подписан иначе — имя, фирма и Telegram; так же или пусто — null', () => {
    const first = { name: 'Айбек', firm: null, tg: '@aibek_t' };
    expect(siteAppealRepeatBy(first, { name: 'Айбек', tg: '@aibek_t' })).toBeNull();
    expect(siteAppealRepeatBy(first, { name: 'Айбек', firm: null, tg: null })).toBeNull();
    expect(siteAppealRepeatBy(first, { name: 'Нурлан', firm: 'ИП Н', tg: '@nurlan_x' })).toBe(
      'Нурлан · ИП Н · @nurlan_x',
    );
  });

  it('имя для приветствия — первое слово; Telegram — без «@», неверный — нет ссылки', () => {
    expect(siteAppealFirstName('  Айбек Токтогулов')).toBe('Айбек');
    expect(siteAppealTelegram('@aibek_t')).toBe('aibek_t');
    expect(siteAppealTelegram('aibek_t')).toBe('aibek_t');
    expect(siteAppealTelegram('@ab')).toBeNull();
    expect(siteAppealTelegram('https://t.me/x')).toBeNull();
    expect(siteAppealTelegram(null)).toBeNull();
  });
});

describe('повтор о «Новом» — дольше одного рабочего дня', () => {
  const calendar = productionCalendar([]);
  it('обращение в понедельник: вторник — ещё рано, среда — пора', () => {
    expect(siteAppealRepeatDue(calendar, '2026-12-14', '2026-12-15')).toBe(false);
    expect(siteAppealRepeatDue(calendar, '2026-12-14', '2026-12-16')).toBe(true);
  });
  it('обращение в пятницу: рабочий день после него — понедельник, пора во вторник', () => {
    expect(siteAppealRepeatDue(calendar, '2026-12-18', '2026-12-20')).toBe(false);
    expect(siteAppealRepeatDue(calendar, '2026-12-18', '2026-12-21')).toBe(false);
    expect(siteAppealRepeatDue(calendar, '2026-12-18', '2026-12-22')).toBe(true);
  });
});
