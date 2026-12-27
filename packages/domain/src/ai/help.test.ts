import { describe, expect, it } from 'vitest';
import {
  AI_ADMIN_SECTIONS,
  aiAdminAccessOf,
  aiHideContacts,
  aiHidePersonal,
  aiLooksSecret,
} from './admin';
import { helpMap, helpPath, helpScore, helpStems, helpTabStop, type HelpAccess } from './help';

const access = (over: Partial<HelpAccess> = {}): HelpAccess => ({
  isOwner: false,
  reportConfirm: false,
  can: () => false,
  feature: () => true,
  ...over,
});

describe('Помощь ИИ: вопрос и текст (прототип aiStem, aiHelp)', () => {
  it('служебные слова не считаются, от слова остаётся пять букв, «ё» — как «е»', () => {
    expect(helpStems('Где найти отчёты и отчет?')).toEqual(['отчет', 'отчет']);
    expect(helpStems('как это где')).toEqual([]);
  });

  it('меньше половины слов вопроса — не ответ; чем больше слов, тем выше', () => {
    const q = new Set(helpStems('настроить тариф контрагента'));
    expect(helpScore(q, 'Погода на завтра')).toBe(0);
    expect(helpScore(q, 'Тариф')).toBe(0);
    const two = helpScore(q, 'Тариф контрагента');
    expect(two).toBeGreaterThan(0);
    expect(helpScore(q, 'Как настроить тариф контрагента')).toBeGreaterThan(two);
    expect(helpScore(new Set(), 'Тариф')).toBe(0);
  });
});

describe('Помощь ИИ: какой экран открыт', () => {
  it('вкладка открыта хотя бы одним вариантом; право важнее выключенной функции', () => {
    const tab = {
      id: 'x',
      when: [{ feature: 'projects' as const }, { permission: 'export' as const }],
    } as unknown as Parameters<typeof helpTabStop>[0];
    expect(helpTabStop(tab, access())).toBeNull();
    expect(helpTabStop(tab, access({ feature: () => false }))).toEqual({
      why: 'right',
      permission: 'export',
    });
    expect(helpTabStop(tab, access({ feature: () => false, can: () => true }))).toBeNull();
  });

  it('владельцу с функциями открыто всё; сотруднику без прав — нет', () => {
    const all = helpMap(access({ isOwner: true, reportConfirm: true, can: () => true }));
    expect(all.filter((s) => s.stop)).toEqual([]);
    const none = helpMap(access());
    expect(none.some((s) => s.stop?.why === 'owner')).toBe(true);
    expect(none.some((s) => s.stop?.why === 'right')).toBe(true);
  });

  it('адрес: экран, окно запросов и профиль', () => {
    expect(helpPath('reports', 'week')).toBe('/app/reports/week');
    expect(helpPath('home', null, 'requests')).toBe('/app/home?requests=1');
    expect(helpPath('home', null, 'ai')).toBe('/app/home?profile=ai');
    expect(helpPath('home', null, 'ai_log')).toBe('/app/home?profile=ai_log');
    expect(helpPath('home', null, 'profile')).toBe('/app/home?profile=1');
  });
});

describe('Доступы ИИ администратора (прототип aiaAcc)', () => {
  it('записи нет — открыто; предлагать сначала можно в четырёх разделах', () => {
    const write = AI_ADMIN_SECTIONS.filter((s) => aiAdminAccessOf({}, s).write);
    expect([...write].sort()).toEqual(['dicts', 'kb', 'leads', 'reqs']);
    expect(AI_ADMIN_SECTIONS.every((s) => aiAdminAccessOf({}, s).read)).toBe(true);
  });

  it('правка статей, шаблоны Витрины и рассылка сначала закрыты, открываются своим доступом', () => {
    for (const s of ['arts', 'dm', 'dash', 'cast'] as const) {
      expect(aiAdminAccessOf({}, s).write, s).toBe(false);
      expect(aiAdminAccessOf({ [s]: { r: true, w: true } }, s).write, s).toBe(true);
    }
    // У статей и рассылки «Читать» нет: предложение открывает одна галочка.
    expect(aiAdminAccessOf({ cast: { r: false, w: true } }, 'cast').write).toBe(true);
    expect(aiAdminAccessOf({ dm: { r: false, w: true } }, 'dm').write).toBe(false);
  });

  it('контакты и запуск отчётов открыты сначала, закрываются своим доступом; изменений у них нет', () => {
    for (const s of ['pii', 'run'] as const) {
      expect(aiAdminAccessOf({}, s), s).toMatchObject({ read: true, write: false });
      expect(aiAdminAccessOf({ [s]: { r: false, w: true } }, s), s).toMatchObject({
        read: false,
        write: false,
      });
    }
  });

  it('в журнале скрыто и имя в Telegram, а сама фраза остаётся', () => {
    expect(aiHidePersonal('Пишите @secret_nick или +996505890076, код 5', '***')).toBe(
      'Пишите *** или ***, код 5',
    );
    for (const s of [
      '"@secret_nick"',
      't.me/secret_nick',
      '505 890 076',
      '505-890-076',
      '77011234567',
    ]) {
      expect(aiHidePersonal(s, '***').replaceAll('"', ''), s).toBe('***');
    }
    for (const s of [
      '1 505 890 076',
      '505 890 076,50',
      '505 890 076 сом',
      'счёт 1250000000123456',
    ]) {
      expect(aiHidePersonal(s, '***')).toBe(s);
    }
  });

  it('телефоны и почта в тексте скрыты, суммы и ИНН — нет', () => {
    const hide = (s: string) => aiHideContacts(s, '***');
    // Длинная строка без «@» разбирается сразу: имя в почте ограничено 64 знаками (CodeQL, PR 516).
    const started = performance.now();
    expect(hide('+'.repeat(200_000))).toHaveLength(200_000);
    expect(performance.now() - started).toBeLessThan(2_000);
    for (const s of [
      '+996 505 890 076',
      '+996505890076',
      '996505890076',
      '0505 89-00-76',
      '0555.12.34.56',
      '0555‑12‑34‑56',
      '555 12-34-56',
      '555123456',
      '+7 701 123 45 67',
      'a.b@mail.kg',
    ]) {
      expect(hide(`Связь: ${s}, спасибо`), s).toBe('Связь: ***, спасибо');
    }
    for (const s of [
      'ИНН 01503199610111',
      'сумма 1 250,50 сом',
      'сумма 512 345 678 сом',
      'срок 20.09.2026',
      '01.10.2026 09:00, код 512-26',
    ]) {
      expect(hide(s)).toBe(s);
    }
  });

  it('код и пароль узнаются, обычный текст — нет', () => {
    for (const s of [
      'Код: 4821',
      'Ваш пароль — Ab12xy',
      'PIN: 0000',
      'ПИН: 1234',
      'Ваш код 482913',
      'Пароль: qwerty',
      'логин ivan пароль Ivan123',
      'Пароль от кабинета:\nKutman2026',
      '482913',
    ]) {
      expect(aiLooksSecret(s), s).toBe(true);
    }
    for (const s of [
      'Сдайте отчёт до 20.09.2026',
      'Налоговый кодекс, статья 250',
      'Пароль изменён',
    ]) {
      expect(aiLooksSecret(s), s).toBe(false);
    }
  });

  it('без «Читать» нет и «Предлагать»; подпискам запись не открыть и настройкой', () => {
    expect(aiAdminAccessOf({ reqs: { r: false, w: true } }, 'reqs')).toEqual({
      read: false,
      write: false,
    });
    expect(aiAdminAccessOf({ reqs: { r: true, w: false } }, 'reqs').write).toBe(false);
    expect(aiAdminAccessOf({ subs: { r: true, w: true } }, 'subs').write).toBe(false);
  });
});
