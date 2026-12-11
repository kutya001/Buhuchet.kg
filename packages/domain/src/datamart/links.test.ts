import { describe, expect, it } from 'vitest';
import {
  DM_LINK_CODE_RE,
  DM_LINK_NAME_MAX,
  DM_LINK_SLUG_RE,
  DM_LINK_VISITOR_MAX,
  DM_LINKS_LIVE_MAX,
  dmLinkCode,
  dmLinkDevice,
  dmLinkIssueRefusal,
  dmLinkNameProblem,
  dmLinkPath,
  dmLinkUrl,
  dmLinkSlug,
  dmLinkSoonDays,
  dmLinkState,
  dmLinkTill,
  dmLinkCleanText,
  dmLinkVisitorName,
} from './links';

/** Последовательность «случайных» чисел по кругу. */
const seq = (...xs: number[]) => {
  let i = 0;
  return (n: number) => xs[i++ % xs.length]! % n;
};

describe('код ссылки: 2 цифры и 2 латинские буквы в любом порядке, регистр различается', () => {
  it('формат — как в прототипе (DL_CODE_RE)', () => {
    for (const ok of ['34df', 'd3f4', 'a12B', 'Ab12', '1a2B'])
      expect(DM_LINK_CODE_RE.test(ok)).toBe(true);
    for (const bad of ['34d', '34dff', '3df4x', '345d', 'abc1', '34д1', '34 d', '']) {
      expect(DM_LINK_CODE_RE.test(bad)).toBe(false);
    }
  });
  it('новый код всегда того же вида, порядок знаков перемешан', () => {
    // Цифры 3 и 4, буквы d и f; обмен 3 ↔ 0, 2 остаётся, 1 ↔ 0.
    expect(dmLinkCode(seq(3, 4, 29, 31, 0, 2, 0))).toBe('4fd3');
    for (let s = 0; s < 200; s++) {
      let x = s * 7919 + 1;
      const rnd = (n: number) => {
        x = (x * 48271) % 2147483647;
        return x % n;
      };
      expect(dmLinkCode(rnd)).toMatch(DM_LINK_CODE_RE);
    }
  });
  it('адрес — 22 знака [A-Za-z0-9]', () => {
    const slug = dmLinkSlug(seq(0, 10, 36, 61));
    expect(slug).toMatch(DM_LINK_SLUG_RE);
    expect(slug.slice(0, 4)).toBe('0Aaz');
  });
});

describe('состояние и срок ссылки', () => {
  const now = new Date('2026-12-11T10:00:00Z'); // 16:00 по Бишкеку
  it('«Действует до» — сегодня по Бишкеку плюс срок', () => {
    expect(dmLinkTill(now, 30)).toBe('2027-01-10');
    expect(dmLinkTill(new Date('2026-12-11T19:00:00Z'), 7)).toBe('2026-12-19');
  });
  it('отозвана → истекла → закрыта → действует', () => {
    const base = { till: '2026-12-11', revokedAt: null, closedAt: null };
    expect(dmLinkState(base, now)).toBe('active');
    expect(dmLinkState(base, new Date('2026-12-11T17:59:00Z'))).toBe('active');
    expect(dmLinkState(base, new Date('2026-12-11T18:00:00Z'))).toBe('expired');
    expect(dmLinkState({ ...base, closedAt: now }, now)).toBe('closed');
    expect(dmLinkState({ ...base, till: '2026-12-10', closedAt: now }, now)).toBe('expired');
    expect(dmLinkState({ ...base, till: '2026-12-10', revokedAt: now }, now)).toBe('revoked');
  });
  it('«истекает» — за 1–7 дней, ссылке на 7 дней — никогда', () => {
    expect(dmLinkSoonDays({ term: 30, till: '2026-12-18' }, now)).toBe(7);
    expect(dmLinkSoonDays({ term: 30, till: '2026-12-12' }, now)).toBe(1);
    expect(dmLinkSoonDays({ term: 30, till: '2026-12-19' }, now)).toBeNull();
    expect(dmLinkSoonDays({ term: 30, till: '2026-12-11' }, now)).toBeNull();
    expect(dmLinkSoonDays({ term: 7, till: '2026-12-15' }, now)).toBeNull();
  });
});

describe('название и имя посетителя', () => {
  it('название — обязательно, до 80 знаков', () => {
    expect(dmLinkNameProblem('  ')).toBe('required');
    expect(dmLinkNameProblem('Для директора')).toBeNull();
    expect(dmLinkNameProblem('я'.repeat(DM_LINK_NAME_MAX + 1))).toBe('too_long');
  });
  it('имя: пробелы схлопываются, пустое и длинное — нельзя', () => {
    expect(dmLinkVisitorName('  Бакыт   Осмонов ')).toBe('Бакыт Осмонов');
    expect(dmLinkVisitorName('   ')).toBeNull();
    expect(dmLinkVisitorName('я'.repeat(DM_LINK_VISITOR_MAX + 1))).toBeNull();
  });
  it('имя и город: невидимые и управляющие знаки не попадают в журнал', () => {
    // Знаки направления письма и нулевой ширины — убираются; перевод строки, табуляция, NUL — пробел.
    expect(dmLinkVisitorName('Бакыт\u202E\u200B Осмонов')).toBe('Бакыт Осмонов');
    expect(dmLinkVisitorName('Бакыт\nОткрыто\u0000x')).toBe('Бакыт Открыто x');
    expect(dmLinkVisitorName('\u0000\u200B\t')).toBeNull();
    expect(dmLinkCleanText(' Бишкек\r\n ')).toBe('Бишкек');
  });
});

describe('страница по ссылке: устройство и путь', () => {
  it('устройство — «ПК» или «Телефон» по заголовку браузера', () => {
    expect(
      dmLinkDevice(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1',
      ),
    ).toBe('Телефон');
    expect(dmLinkDevice('Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36')).toBe(
      'Телефон',
    );
    expect(
      dmLinkDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36'),
    ).toBe('ПК');
    expect(dmLinkDevice('')).toBe('ПК');
  });

  it('путь страницы — /d/<адрес>, отдельно от адресов организаций (не короче 3 знаков, без /d/)', () => {
    expect(dmLinkPath('a'.repeat(22))).toBe(`/d/${'a'.repeat(22)}`);
    expect(dmLinkUrl('https://test.buhuchet.kg', 'abc')).toBe('https://test.buhuchet.kg/d/abc');
    expect(dmLinkUrl('https://test.buhuchet.kg///', 'abc')).toBe('https://test.buhuchet.kg/d/abc');
    expect(dmLinkUrl('', 'abc')).toBe('/d/abc');
  });
});

describe('«Выдать дашборд»: почему нельзя (прототип `dlIssue`)', () => {
  const ok = { demo: false, dashLinks: true, canLinks: true, templates: 3, liveCount: 0 };

  it('всё есть — можно', () => {
    expect(dmLinkIssueRefusal(ok)).toBeNull();
    expect(dmLinkIssueRefusal({ ...ok, liveCount: DM_LINKS_LIVE_MAX - 1 })).toBeNull();
  });

  it('по порядку: демо, выключено, нет права, нет шаблонов, предел действующих ссылок', () => {
    const none = {
      demo: true,
      dashLinks: false,
      canLinks: false,
      templates: 0,
      liveCount: DM_LINKS_LIVE_MAX,
    };
    expect(dmLinkIssueRefusal(none)).toBe('dm_link_demo');
    expect(dmLinkIssueRefusal({ ...none, demo: false })).toBe('dm_link_off');
    expect(dmLinkIssueRefusal({ ...none, demo: false, dashLinks: true })).toBe('dm_link_no_right');
    expect(dmLinkIssueRefusal({ ...ok, templates: 0, liveCount: DM_LINKS_LIVE_MAX })).toBe(
      'dm_link_no_template',
    );
    expect(dmLinkIssueRefusal({ ...ok, liveCount: DM_LINKS_LIVE_MAX })).toBe('dm_link_limit');
  });
});
