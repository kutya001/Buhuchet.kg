import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CardTabs, type CardTab } from '../card-tabs';
import { Icon } from '../icon';
import { ICONS, type IconName } from '../icons';
import { MenuItems } from '../menu';
import { Popover } from '../popover';
import { BottomSheet } from '../sheet';
import { AppFrame } from './app-frame';
import { CountBadge } from './badge';
import { BottomNav, PhoneMenu, SheetAction, type PhoneModule } from './phone-nav';
import { Brand, BrandMark, SideFootButton, SideNav, SideOrg } from './side-nav';
import { TabPager } from './tab-pager';
import { PcAddButtons, TabRow, type AddAction } from './tab-row';
import { PAGE_SWIPED_ATTR } from './app-frame';
import { StatsButton, TopBar, type TopBarProps } from './top-bar';
import { overflowSummary, TopTabs } from './top-tabs';
import type { ShellLinkProps, ShellModule } from './types';

const MODULES: ShellModule[] = [
  { id: 'home', title: 'Главная', icon: 'home', href: '/app/home/today', tabs: [] },
  {
    id: 'reports',
    title: 'Отчеты для сдачи',
    icon: 'file',
    href: '/app/reports/week',
    count: { value: 74, tone: 'red', title: 'Просрочено' },
    tabs: [
      { id: 'week', label: 'На неделе', icon: 'calendar', href: '/app/reports/week' },
      {
        id: 'overdue',
        label: 'Просрочено',
        icon: 'alert',
        href: '/app/reports/overdue',
        count: { value: 0, tone: 'red' },
      },
    ],
  },
];

const LABELS = { nav: 'Модули', expand: 'Раскрыть вкладки', collapse: 'Свернуть вкладки' };

/**
 * Элементы нужного типа (тег или компонент) внутри разметки (без DOM: компонент без хуков — обычная
 * функция).
 */
function find<P>(tree: ReactNode, type: unknown): ReactElement<P>[] {
  const found: ReactElement<P>[] = [];
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!isValidElement<{ children?: ReactNode }>(n)) return;
    if (n.type === type) found.push(n as ReactElement<P>);
    walk(n.props.children);
  };
  walk(tree);
  return found;
}

/** Строка как есть внутри регулярного выражения (классы Tailwind со скобками и косой чертой). */
const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

function sideNav(props: Partial<Parameters<typeof SideNav>[0]> = {}) {
  return {
    mode: 'Business',
    modules: MODULES,
    activeModule: 'reports',
    activeTab: 'week',
    openIds: new Set<string>(),
    onToggle: () => {},
    labels: LABELS,
    footer: <span>низ</span>,
    ...props,
  };
}

describe('SideNav — панель модулей на ПК', () => {
  it('модули в переданном порядке, активный отмечен, у модуля — красный счётчик', () => {
    const html = renderToStaticMarkup(<SideNav {...sideNav()} />);
    expect(html).toContain('aria-label="Модули"');
    expect(html.indexOf('Главная')).toBeLessThan(html.indexOf('Отчеты для сдачи'));
    expect(html).toMatch(/href="\/app\/reports\/week" aria-current="page"/);
    expect(html).not.toMatch(/href="\/app\/home\/today" aria-current/);
    expect(html).toContain('title="Просрочено"');
    expect(html).toContain('>74</span>');
    // Красный счётчик — цвета опасной кнопки: число читается и в тёмной теме (theme.test.ts).
    expect(html).toMatch(
      /title="Просрочено" data-tone="red" class="[^"]*bg-danger-btn text-on-accent/,
    );
    expect(html).toContain('<span>низ</span></div></aside>');
  });

  it('вкладки скрыты, пока ветка не раскрыта; у модуля без вкладок нет стрелки', () => {
    const html = renderToStaticMarkup(<SideNav {...sideNav()} />);
    expect(html).not.toContain('На неделе');
    expect(html).toContain('aria-label="Раскрыть вкладки: Отчеты для сдачи"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('Раскрыть вкладки: Главная');
  });

  it('раскрытая ветка показывает вкладки, активная вкладка отмечена; нулевой счётчик — серый', () => {
    const html = renderToStaticMarkup(<SideNav {...sideNav({ openIds: new Set(['reports']) })} />);
    expect(html).toContain('aria-label="Свернуть вкладки: Отчеты для сдачи"');
    expect(html).toMatch(/href="\/app\/reports\/week" aria-current="page"[^>]*>.*На неделе/);
    expect(html).toMatch(/href="\/app\/reports\/overdue" class="[^"]*text-muted/);
    expect(html).toMatch(/bg-label-bg text-label[^"]*">0</);
  });

  it('стрелка раскрывает и сворачивает ветку модуля', () => {
    const onToggle = vi.fn();
    const [toggle] = find<{ onClick: () => void }>(SideNav(sideNav({ onToggle })), 'button');
    toggle!.props.onClick();
    expect(onToggle).toHaveBeenCalledWith('reports');
  });

  it('свой компонент ссылки сайта (Next.js Link) используется для всех ссылок', () => {
    const Link = vi.fn((p: { href: string; children?: ReactNode }) => (
      <a data-own href={p.href}>
        {p.children}
      </a>
    ));
    const html = renderToStaticMarkup(
      <SideNav {...sideNav({ openIds: new Set(['reports']), Link })} />,
    );
    expect(html.match(/data-own/g)).toHaveLength(4);
  });

  it('(прототип v85) свёрнутая панель — полоска значков: панель не прячется, названия остаются диктору и в подсказке, стрелки и вкладки скрыты, счётчик — в углу значка', () => {
    const html = renderToStaticMarkup(<SideNav {...sideNav({ openIds: new Set(['reports']) })} />);
    const MINI = 'md:group-data-[nav=hidden]/app:';
    // Сама панель остаётся на экране (раньше скрывалась целиком), только уже и без полосы прокрутки.
    const aside = /<aside[^>]*class="([^"]*)"/.exec(html)![1]!;
    expect(aside).not.toContain('group-data-[nav=hidden]/app:hidden');
    expect(aside).toContain(`${MINI}px-[7px]`);
    expect(aside).toContain('overflow-x-hidden');
    // Название модуля — в подсказке значка и для экранного диктора.
    expect(html).toMatch(
      new RegExp(
        `href="/app/reports/week" aria-current="page" title="Отчеты для сдачи" class="[^"]*${esc(MINI)}justify-center`,
      ),
    );
    expect(html).toContain(`<span class="truncate ${MINI}sr-only">Отчеты для сдачи</span>`);
    // Счётчик — в правом верхнем углу значка, стрелка и вкладки скрыты.
    expect(html).toMatch(
      new RegExp(`title="Просрочено" data-tone="red" class="[^"]*${esc(MINI)}absolute`),
    );
    expect(html).toMatch(
      new RegExp(`aria-label="Свернуть вкладки: Отчеты для сдачи" class="[^"]*${esc(MINI)}hidden"`),
    );
    expect(html).toMatch(new RegExp(`<div class="[^"]*border-l[^"]*${esc(MINI)}hidden">`));
    // Логотип — без подписи «Buhuchet.kg», организация и кнопки внизу — значками с подсказкой.
    expect(html).toContain(`<div class="${MINI}hidden"><div data-brand-name=""`);
    const org = renderToStaticMarkup(
      <SideOrg name="ОсОО «Учёт»" sub="ИНН 1" title="Профиль организации" onClick={() => {}} />,
    );
    expect(org).toContain(`<span class="min-w-0 ${MINI}sr-only">`);
    const foot = renderToStaticMarkup(
      <SideFootButton icon="logout" label="Выйти из аккаунта" onClick={() => {}} />,
    );
    expect(foot).toContain('title="Выйти из аккаунта"');
    expect(foot).toContain(`<span class="${MINI}sr-only">Выйти из аккаунта</span>`);
    // «Профиль» с фото профиля (доработки 20.12.2026, П6; прототип v214 `me-ava`) — фото 18 px вместо значка.
    const me = renderToStaticMarkup(
      <SideFootButton
        icon="user"
        photo={{ src: '/api/staff/1/photo?v=a', initials: 'СЭ' }}
        label="Профиль"
        onClick={() => {}}
      />,
    );
    expect(me).toContain('<img src="/api/staff/1/photo?v=a"');
    expect(me).toContain('h-[18px]');
    expect(me).not.toContain('<svg');
  });

  it('(прототип v85) точка «Начните с Базы знаний» в свёрнутой панели — в углу значка', () => {
    const modules: ShellModule[] = [
      {
        id: 'kb',
        title: 'База знаний',
        icon: 'book',
        href: '/app/kb',
        tabs: [],
        count: { value: '', dot: true, title: 'Начните с Базы знаний' },
      },
    ];
    const html = renderToStaticMarkup(<SideNav {...sideNav({ modules })} />);
    expect(html).toMatch(
      /title="Начните с Базы знаний"[^>]*class="[^"]*md:group-data-\[nav=hidden\]\/app:top-\[5px\]/,
    );
  });
});

describe('знак Buhuchet.kg (логотип 36, прототип v75)', () => {
  it('спираль цветом бренда, буквы «B» и «u» цветом текста; знак скрыт от экранного диктора', () => {
    const html = renderToStaticMarkup(<BrandMark />);
    expect(html).toMatch(
      /^<svg viewBox="1\.2 11\.1 66 50\.9" aria-hidden="true" focusable="false"/,
    );
    expect(html).toContain('class="block flex-none text-ink h-[34px] w-[44px]"');
    expect(html.match(/<path /g)).toHaveLength(3);
    expect(html.match(/class="fill-brand-blue"/g)).toHaveLength(1);
    expect(html.match(/class="fill-current"/g)).toHaveLength(2);
    expect(html).toContain('transform="translate(16.67 34.34) scale(0.51)"');
    expect(html).toContain('transform="translate(43.48 38.62) scale(0.51)"');
  });

  it('размер задаёт место: в приветствии знак крупнее; в левой панели — со словом и режимом', () => {
    expect(renderToStaticMarkup(<BrandMark className="h-12 w-[62px]" />)).toContain(
      'class="block flex-none text-ink h-12 w-[62px]"',
    );
    const brand = renderToStaticMarkup(<Brand mode="Business" />);
    expect(brand).toContain('data-brand-mark=""');
    expect(brand).toContain('Buhuchet.kg');
    expect(brand).toContain('Business');
  });
});

describe('низ левой панели', () => {
  it('организация с ИНН открывает окно профиля организации', () => {
    const onClick = vi.fn();
    const props = {
      name: 'ОсОО «Бухгалтер Плюс»',
      sub: 'ИНН 01203201910123',
      title: 'Профиль организации',
      onClick,
    };
    const html = renderToStaticMarkup(<SideOrg {...props} />);
    expect(html).toContain('<button type="button" title="Профиль организации"');
    expect(html).toContain('ИНН 01203201910123');
    const [button] = find<{ onClick: () => void }>(SideOrg(props), 'button');
    button!.props.onClick();
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('(доработки 29.11, п. 8) логотип организации — вместо значка здания; картинка не открылась — onLogoError', () => {
    const onLogoError = vi.fn();
    const props = {
      name: 'ОсОО «Учёт»',
      sub: 'ИНН 1',
      title: 'Профиль организации',
      onClick: () => {},
      logo: 'https://s3.example/org/1/logo/a.png?sig=1',
      onLogoError,
    };
    const html = renderToStaticMarkup(<SideOrg {...props} />);
    expect(html).toContain('data-side-org-logo=""');
    expect(html).toContain('src="https://s3.example/org/1/logo/a.png?sig=1"');
    // Подписанная ссылка хранилища не получает адрес страницы приложения.
    expect(html).toContain('referrerPolicy="no-referrer"');
    const [img] = find<{ onError: () => void }>(SideOrg(props), 'img');
    img!.props.onError();
    expect(onLogoError).toHaveBeenCalledOnce();
    const plain = renderToStaticMarkup(<SideOrg {...props} logo={null} />);
    expect(plain).not.toContain('data-side-org-logo');
    expect(plain).not.toContain('<img');
  });

  it('«Выйти из аккаунта»: нажатие и неактивное состояние', () => {
    const onClick = vi.fn();
    const [button] = find<{ onClick: () => void }>(
      SideFootButton({ icon: 'logout', label: 'Выйти из аккаунта', onClick }),
      'button',
    );
    button!.props.onClick();
    expect(onClick).toHaveBeenCalledOnce();
    const html = renderToStaticMarkup(
      <SideFootButton icon="logout" label="Выйти из аккаунта" onClick={() => {}} disabled />,
    );
    expect(html).toContain('disabled=""');
  });
});

const TOP: TopBarProps = {
  title: 'Отчёты',
  fullTitle: 'Отчеты для сдачи · На неделе',
  menu: { label: 'Меню', onClick: () => {} },
  info: {
    label: 'Что здесь: подсказка по модулю',
    title: 'Что здесь',
    content: () => <p>Все отчёты</p>,
  },
  search: {
    value: 'НДС',
    onChange: () => {},
    placeholder: 'Поиск по текущей вкладке',
    openLabel: 'Поиск',
  },
  clock: <time>10:33</time>,
  theme: { label: 'Тема', title: 'Сменить тему', onToggle: () => {} },
};

describe('TopBar — верхняя панель', () => {
  it('точка «Начните с Базы знаний» на «Меню» — только на телефоне; у модуля — точка вместо числа', () => {
    const plain = renderToStaticMarkup(<TopBar {...TOP} />);
    expect(plain).not.toContain('Начните с Базы знаний');
    const html = renderToStaticMarkup(
      <TopBar {...TOP} menu={{ ...TOP.menu, dot: 'Начните с Базы знаний' }} />,
    );
    expect(html).toMatch(
      /title="Начните с Базы знаний"[^>]*class="[^"]*rounded-full[^"]*md:hidden"/,
    );
    const badge = renderToStaticMarkup(
      <CountBadge count={{ value: '', dot: true, title: 'Начните с Базы знаний' }} />,
    );
    expect(badge).toContain('aria-label="Начните с Базы знаний"');
    expect(badge).toContain('bg-info');
  });

  it('точка на «Меню» от незаполненных показателей — красная или жёлтая', () => {
    const red = renderToStaticMarkup(
      <TopBar {...TOP} menu={{ ...TOP.menu, dot: 'Есть просроченные', dotTone: 'red' }} />,
    );
    expect(red).toMatch(/title="Есть просроченные"[^>]*class="[^"]*bg-danger /);
    const yellow = renderToStaticMarkup(
      <TopBar {...TOP} menu={{ ...TOP.menu, dot: 'Срок не прошёл', dotTone: 'yellow' }} />,
    );
    expect(yellow).toMatch(/title="Срок не прошёл"[^>]*class="[^"]*bg-warn /);
  });

  it('(прототип v138) «Меню», короткое название с одним «?», поиск по вкладке, время и тема', () => {
    const html = renderToStaticMarkup(<TopBar {...TOP} />);
    expect(html).toContain('<header');
    expect(html).toContain('aria-label="Меню"');
    expect(html).toContain('title="Отчеты для сдачи · На неделе"');
    // В панели — короткое название; полное и вкладка — только в подсказке.
    expect(html).toMatch(/<b[^>]*>Отчёты<\/b>/);
    expect(html).not.toMatch(/<small/);
    expect(html).toContain('role="search"');
    expect(html).toContain('value="НДС"');
    expect(html).toContain('placeholder="Поиск по текущей вкладке"');
    expect(html).toContain('<time>10:33</time>');
    expect(html).toContain('aria-label="Тема"');
    // Одно «?» на модуль — у названия; прежних «ⓘ», значка видео и «?» справа нет.
    expect(html.match(/data-module-help/g)).toHaveLength(1);
    expect(html).toMatch(
      /aria-label="Что здесь: подсказка по модулю" title="Что здесь" aria-expanded="false"/,
    );
    expect(html).toContain(ICONS.help);
    expect(html).not.toContain(ICONS.info);
    expect(html).not.toContain('data-module-help-video');
    expect(html.indexOf('data-module-help')).toBeLessThan(html.indexOf('role="search"'));
  });

  it('(прототип v138) часов и переключателя темы на телефоне нет; поле поиска — 44 px', () => {
    const html = renderToStaticMarkup(<TopBar {...TOP} />);
    expect(html).toMatch(/<div class="[^"]*max-md:hidden">\s*<time>10:33<\/time>/);
    expect(html).toMatch(/data-theme-toggle="true"[^>]*class="[^"]*max-md:hidden"/);
    expect(html).toMatch(/type="search"[^>]*class="[^"]*max-md:h-11/);
  });

  it('на телефоне поиск свёрнут в значок «Поиск», поле скрыто до нажатия', () => {
    const html = renderToStaticMarkup(<TopBar {...TOP} />);
    expect(html).toMatch(/aria-label="Поиск" title="Поиск" class="[^"]* md:hidden"/);
    expect(html).toMatch(/role="search" class="[^"]*max-md:hidden"/);
    expect(html).toContain('data-searching="false"');
  });

  it('(прототип v85) на ПК кнопка панели названа по её состоянию, «Меню» с точкой остаётся телефону', () => {
    const shown = renderToStaticMarkup(
      <TopBar
        {...TOP}
        menu={{
          ...TOP.menu,
          dot: 'Начните с Базы знаний',
          panel: { label: 'Свернуть панель до значков', expanded: true },
        }}
      />,
    );
    expect(shown).toMatch(/aria-label="Меню" title="Меню" class="[^"]* md:hidden"/);
    expect(shown).toMatch(
      /aria-label="Свернуть панель до значков" title="Свернуть панель до значков" aria-expanded="true" data-nav-toggle="true" class="[^"]* max-md:hidden"/,
    );
    const hidden = renderToStaticMarkup(
      <TopBar
        {...TOP}
        menu={{ ...TOP.menu, panel: { label: 'Развернуть панель модулей', expanded: false } }}
      />,
    );
    expect(hidden).toMatch(/aria-label="Развернуть панель модулей"[^>]*aria-expanded="false"/);
    // Обе кнопки делают одно: что именно — решает приложение по ширине экрана.
    const onClick = vi.fn();
    const html = renderToStaticMarkup(<TopBar {...TOP} menu={{ ...TOP.menu, onClick }} />);
    expect(html).not.toContain('data-nav-toggle');
  });

  it('(прототип v85) «На всю ширину» — только на ПК: нажатая кнопка со значком «свернуть»', () => {
    expect(renderToStaticMarkup(<TopBar {...TOP} />)).not.toContain('data-wide-toggle');
    const off = renderToStaticMarkup(
      <TopBar {...TOP} wide={{ on: false, label: 'На всю ширину экрана', onToggle: () => {} }} />,
    );
    expect(off).toMatch(
      /aria-pressed="false" aria-label="На всю ширину экрана" title="На всю ширину экрана" data-wide-toggle="true" class="[^"]*max-md:hidden"/,
    );
    expect(off).toContain(ICONS.maximize);
    expect(off).not.toContain(ICONS.minimize);
    // Кнопка стоит после часов и до темы.
    expect(off.indexOf('data-wide-toggle')).toBeGreaterThan(off.indexOf('<time>10:33</time>'));
    expect(off.indexOf('data-wide-toggle')).toBeLessThan(off.indexOf('data-theme-toggle'));
    const on = renderToStaticMarkup(
      <TopBar
        {...TOP}
        wide={{ on: true, label: 'Обычная ширина: содержимое по центру', onToggle: () => {} }}
      />,
    );
    expect(on).toMatch(/aria-pressed="true" aria-label="Обычная ширина: содержимое по центру"/);
    expect(on).toContain(ICONS.minimize);
  });

  it('значок темы выбирается стилями: «луна» в светлой, «солнце» в тёмной', () => {
    const html = renderToStaticMarkup(<TopBar {...TOP} />);
    expect(html).toContain(`<span class="bu-light-only inline-grid"><svg`);
    expect(html).toContain(ICONS.moon);
    expect(html).toContain(`<span class="bu-dark-only"><svg`);
    expect(html).toContain(ICONS.sun);
  });

  it('без вкладки — в подсказке только название модуля; окошко «?» закрыто', () => {
    const html = renderToStaticMarkup(<TopBar {...TOP} fullTitle="Отчеты для сдачи" />);
    expect(html).toContain('title="Отчеты для сдачи"');
    expect(html).not.toContain('Все отчёты');
    expect(html).toContain('aria-expanded="false"');
  });
});

const TABS = MODULES[1]!.tabs;
const ACTIONS: AddAction[] = [
  { id: 'bulk', label: 'Назначить отчёты массово', icon: 'table' },
  { id: 'one', label: 'Разовый отчёт', icon: 'file', sub: 'Вне назначений', badge: 'Бета' },
];

describe('TabRow — вкладки и «+ Добавить»', () => {
  it('вкладки — ссылки с ролью tab, выбранная отмечена', () => {
    const html = renderToStaticMarkup(
      <TabRow
        tabs={TABS}
        activeTab="overdue"
        label="Отчеты"
        addActions={[]}
        addLabel="Добавить"
        onAdd={() => {}}
      />,
    );
    expect(html).toContain('role="tablist" aria-label="Отчеты"');
    expect(html).toMatch(/href="\/app\/reports\/overdue" role="tab" aria-selected="true"/);
    expect(html).toMatch(/href="\/app\/reports\/week" role="tab" aria-selected="false"/);
  });

  it('(прототип v141) круглая «+» телефона умеет уезжать при прокрутке: на месте не помечена', () => {
    const html = renderToStaticMarkup(
      <TabRow
        tabs={TABS}
        activeTab="overdue"
        label="Отчеты"
        addActions={[{ id: 'new', label: 'Отчёт', icon: 'plus' }]}
        addLabel="Добавить"
        onAdd={() => {}}
      />,
    );
    // Пока список не прокручивали, кнопка на месте; уезжает она по отметке обёртки.
    expect(html).not.toContain(' data-fab-away=');
    expect(html).toMatch(/group\/fab contents/);
    expect(html).toContain('group-data-fab-away/fab:translate-y-24');
    expect(html).toContain('group-data-fab-away/fab:pointer-events-none');
    expect(html).toContain('motion-reduce:transition-none');
  });

  it('группы вкладок: черта только между группами, подсказка — «Группа · Название»', () => {
    const tab = (id: string, group: string) => ({
      id,
      label: id,
      icon: 'tag' as const,
      href: `/app/pdicts/${id}`,
      group,
      title: `${group} · ${id}`,
    });
    const html = renderToStaticMarkup(
      <TabRow
        tabs={[tab('types', 'Налоги'), tab('bases', 'Налоги'), tab('regimes', 'Режимы')]}
        activeTab="types"
        label="Справочники платформы"
        addActions={[]}
        addLabel="Добавить"
        onAdd={() => {}}
      />,
    );
    expect(html.match(/data-tab-sep/g)).toHaveLength(1);
    expect(html.indexOf('data-tab-sep')).toBeGreaterThan(html.indexOf('/app/pdicts/bases'));
    expect(html.indexOf('data-tab-sep')).toBeLessThan(html.indexOf('/app/pdicts/regimes'));
    expect(html).toContain('title="Режимы · regimes"');
  });

  it('«Статистика» — кнопка верхней панели (v177); подсказка — что сделает нажатие', () => {
    const button = (shown: boolean) =>
      renderToStaticMarkup(
        <StatsButton
          stats={{
            shown,
            onToggle: vi.fn(),
            label: 'Статистика',
            show: 'Показать статистику',
            hide: 'Скрыть статистику',
          }}
        />,
      );
    expect(button(true)).toMatch(
      /data-stats-toggle="true" aria-label="Статистика" aria-pressed="true" title="Скрыть статистику"/,
    );
    expect(button(false)).toMatch(/aria-pressed="false" title="Показать статистику"/);
    // В ряду вкладок под панелью кнопки больше нет.
    const row = renderToStaticMarkup(
      <TabRow
        tabs={TABS}
        activeTab="week"
        label="Отчеты"
        addActions={[]}
        addLabel="Добавить"
        onAdd={() => {}}
      />,
    );
    expect(row).not.toContain('data-stats-toggle');
  });

  it('вкладки ПК — в верхней панели (доработки 29.11.2026, п. 2): ряд вкладок, «Ещё» скрыта, пока всё помещается', () => {
    const html = renderToStaticMarkup(
      <TopTabs
        tabs={TABS}
        activeTab="week"
        label="Отчеты"
        more="Ещё"
        moreTitle={(names) => `Другие вкладки: ${names}`}
      />,
    );
    expect(html).toContain('data-top-tabs=""');
    expect(html).toMatch(/role="tablist" aria-label="Отчеты"/);
    expect(html.match(/role="tab"/g)).toHaveLength(TABS.length);
    expect(html).toContain('data-tab-id="week"');
    // На телефоне ряда нет: там вкладки — строкой под панелью.
    expect(html).toMatch(/data-top-tabs="" class="[^"]*max-md:hidden/);
    // Кнопка «Ещё N» есть в разметке, но скрыта, пока вкладки помещаются.
    expect(html).toMatch(/<span hidden="" class="inline-flex flex-none">/);
    // Под панелью вкладки — только на телефоне.
    const row = renderToStaticMarkup(
      <TabRow
        tabs={TABS}
        activeTab="week"
        label="Отчеты"
        addActions={[]}
        addLabel="Добавить"
        onAdd={() => {}}
      />,
    );
    expect(row).toMatch(/data-tabrow="true"[^>]*class="group\/tabs relative md:hidden/);
  });

  it('«Ещё N»: скрытые вкладки по порядку и сумма их красных счётчиков', () => {
    const tabs = [
      { ...TABS[0]!, count: { value: 3, tone: 'red' as const } },
      { ...TABS[1]!, count: { value: 2, tone: 'red' as const } },
      { ...TABS[2]!, count: { value: 5, tone: 'yellow' as const } },
    ];
    const { list, red } = overflowSummary(tabs, [tabs[2]!.id, tabs[1]!.id]);
    expect(list.map((t) => t.id)).toEqual([tabs[1]!.id, tabs[2]!.id]);
    expect(red).toBe(2);
    expect(overflowSummary(tabs, []).red).toBe(0);
  });

  it('нет способов добавления — нет и кнопки «Добавить»', () => {
    const html = renderToStaticMarkup(
      <TabRow
        tabs={TABS}
        activeTab="week"
        label="Отчеты"
        addActions={[]}
        addLabel="Добавить"
        onAdd={() => {}}
      />,
    );
    expect(html).not.toContain('Добавить');
    expect(
      renderToStaticMarkup(
        <PcAddButtons actions={[]} label="Добавить" onAdd={() => {}} docked={false} />,
      ),
    ).toBe('');
  });

  it('несколько способов — «+ Добавить» открывает меню; на телефоне — круглая «+» с подписью', () => {
    let html = renderToStaticMarkup(
      <TabRow
        tabs={TABS}
        activeTab="week"
        label="Отчеты"
        addActions={ACTIONS}
        addLabel="Добавить"
        onAdd={() => {}}
      />,
    );
    // Кнопки ПК появляются после первой отрисовки (свой узел, docs/typical-mistakes.md № 96): их
    // разметка — отдельно.
    const pc = renderToStaticMarkup(
      <PcAddButtons actions={ACTIONS} label="Добавить" onAdd={() => {}} docked={false} />,
    );
    expect((html + pc).match(/aria-haspopup="menu"/g)).toHaveLength(2);
    html = html + pc;
    expect(html).toContain('bg-accent text-on-accent');
    expect(html).toContain('<span class="group-data-t3/gt:sr-only">Добавить</span>');
    expect(html).toMatch(/aria-label="Добавить"[^>]*class="grid h-\[54px\]/);
    expect(html).toContain('md:hidden');
  });

  it('один способ — кнопка запускает его сразу, без меню', () => {
    const html =
      renderToStaticMarkup(
        <TabRow
          tabs={TABS}
          activeTab="week"
          label="Отчеты"
          addActions={ACTIONS.slice(0, 1)}
          addLabel="Добавить"
          onAdd={() => {}}
        />,
      ) +
      renderToStaticMarkup(
        <PcAddButtons
          actions={ACTIONS.slice(0, 1)}
          label="Добавить"
          onAdd={() => {}}
          docked={false}
        />,
      );
    expect(html).not.toContain('aria-haspopup');
    // Подсказка — «Добавить», как у кнопки прототипа.
    expect(html).toMatch(/title="Добавить" class="[^"]*bg-accent/);
  });

  it('отдельный способ — своей кнопкой на ПК рядом с «+ Добавить», на телефоне — в меню «+»', () => {
    const actions = [{ ...ACTIONS[0]!, separate: true, badge: 'Бета' }, ACTIONS[1]!];
    const html =
      renderToStaticMarkup(
        <TabRow
          tabs={TABS}
          activeTab="week"
          label="Отчеты"
          addActions={actions}
          addLabel="Добавить"
          onAdd={() => {}}
        />,
      ) +
      renderToStaticMarkup(
        <PcAddButtons actions={actions} label="Добавить" onAdd={() => {}} docked={false} />,
      );
    expect(html).toMatch(
      /<button type="button" title="Назначить отчёты массово" class="[^"]*max-md:hidden/,
    );
    // Если ряд не помещается, у отдельной кнопки остаётся значок (подпись прячется), метка «Бета» — на месте.
    expect(html).toContain(
      'group-data-[slim=true]/row:hidden group-data-t1/gt:sr-only">Назначить отчёты массово</span>',
    );
    expect(html).toMatch(/Назначить отчёты массово<\/span><span[^>]*>Бета<\/span><\/button>/);
    // На ПК в «+ Добавить» остался один способ, у «+» на телефоне — оба (меню).
    expect(html.match(/aria-haspopup="menu"/g)).toHaveLength(1);
  });
});

describe('Popover и меню действий', () => {
  it('закрыто — только кнопка; открыто — окошко с ролью и названием', () => {
    const trigger = ({ open, id }: { open: boolean; id: string }) => (
      <button type="button" aria-expanded={open} aria-controls={id}>
        ⓘ
      </button>
    );
    const closed = renderToStaticMarkup(
      <Popover label="Описание" trigger={trigger}>
        {() => <p>текст</p>}
      </Popover>,
    );
    expect(closed).not.toContain('текст');
    const open = renderToStaticMarkup(
      <Popover label="Добавить" role="menu" placement="bottom-end" defaultOpen trigger={trigger}>
        {() => <p>текст</p>}
      </Popover>,
    );
    expect(open).toContain('aria-expanded="true"');
    expect(open).toMatch(
      /role="menu" aria-label="Добавить" data-overlay="true" data-popover="true" data-leave="animate-fade-out max-md:animate-sheet-out" class="[^"]*right-0/,
    );
    expect(open).toContain('<p>текст</p>');
  });

  it('пункты меню: значок, название, метка «Бета», пояснение; выбор передаёт способ', () => {
    const html = renderToStaticMarkup(<MenuItems items={ACTIONS} onSelect={() => {}} />);
    expect(html.match(/role="menuitem"/g)).toHaveLength(2);
    expect(html).toContain('Бета</span>');
    expect(html).toContain('Вне назначений</span>');
    const onSelect = vi.fn();
    const items = MenuItems({ items: ACTIONS, onSelect }) as ReactElement<{
      onClick: () => void;
    }>[];
    items[1]!.props.onClick();
    expect(onSelect).toHaveBeenCalledWith('one');
    // Черта перед пунктом (прототип `{sep: true}`): «Выгрузить в Excel» после способов добавления.
    const sep = renderToStaticMarkup(
      <MenuItems items={[ACTIONS[0]!, { ...ACTIONS[1]!, sep: true }]} onSelect={() => {}} />,
    );
    expect(sep.indexOf('role="separator"')).toBeGreaterThan(sep.indexOf('role="menuitem"'));
    expect(sep.match(/role="separator"/g)).toHaveLength(1);
  });

  it('выделенный пункт (текущая вкладка карточки) подсвечен и отмечен для диктора', () => {
    const html = renderToStaticMarkup(
      <MenuItems items={ACTIONS} active="one" onSelect={() => {}} />,
    );
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="true" class="[^"]*bg-sel font-semibold/);
  });
});

const PHONE_MODULES: PhoneModule[] = [
  { id: 'home', title: 'Главная', icon: 'home', href: '/app/home/today' },
  { id: 'cps', title: 'Контраг.', icon: 'building', href: '/app/cps/all' },
  {
    id: 'reports',
    title: 'Отчёты',
    icon: 'file',
    href: '/app/reports/week',
    count: { value: 74, tone: 'red', title: 'Просрочено' },
  },
  { id: 'tasks', title: 'Задачи', icon: 'check', href: '/app/tasks/my' },
];

describe('телефон: нижняя панель и панель «Меню»', () => {
  it('нижняя панель — модули значком с короткой подписью, текущий отмечен, свайпы на ней не начинаются', () => {
    const html = renderToStaticMarkup(
      <BottomNav modules={PHONE_MODULES} active="reports" label="Модули" />,
    );
    expect(html).toMatch(/^<nav aria-label="Модули" data-no-swipe="true"/);
    expect(html.match(/<a /g)).toHaveLength(4);
    expect(html).toMatch(/href="\/app\/reports\/week" aria-current="page"/);
    expect(html.match(/aria-current/g)).toHaveLength(1);
    expect(html).toContain('<span>Контраг.</span>');
    expect(html).toContain('>74</span>');
    // Только на телефоне и не при открытой клавиатуре.
    expect(html).toMatch(/class="[^"]* hidden [^"]*max-md:flex group-data-\[kb=true\]\/app:hidden/);
  });

  it('«Другие модули» — по два в строку, текущий отмечен; ниже — организация и «Выйти»', () => {
    const html = renderToStaticMarkup(
      <PhoneMenu
        modules={PHONE_MODULES.slice(1)}
        active="cps"
        label="Другие модули"
        onSelect={() => {}}
        footer={<span>низ</span>}
      />,
    );
    // Прототип v138: названия платформы и режима в панели нет.
    expect(html).not.toContain('Buhuchet.kg');
    expect(html).toMatch(/^<nav aria-label="Другие модули" class="[^"]*grid-cols-2/);
    expect(html).toMatch(/href="\/app\/cps\/all" aria-current="page"/);
    expect(html).not.toContain('Главная');
    expect(html.indexOf('Задачи')).toBeLessThan(html.indexOf('<span>низ</span>'));
  });

  it('нет других модулей — нет и заголовка списка; выбор модуля передаёт модуль', () => {
    const empty = renderToStaticMarkup(
      <PhoneMenu
        modules={[]}
        active={null}
        label="Другие модули"
        onSelect={() => {}}
        footer={null}
      />,
    );
    expect(empty).not.toContain('Другие модули');
    const onSelect = vi.fn();
    const Link = (p: ShellLinkProps) => <a {...p} />;
    const [, second] = find<ShellLinkProps>(
      PhoneMenu({
        modules: PHONE_MODULES,
        active: null,
        label: 'Другие модули',
        onSelect,
        footer: null,
        Link,
      }),
      Link,
    );
    const event = { preventDefault: () => {} };
    second!.props.onClick!(event as never);
    expect(onSelect).toHaveBeenCalledWith(event, PHONE_MODULES[1]);
  });

  it('строка панели: значок, название и пояснение; нажатие и неактивное состояние', () => {
    const html = renderToStaticMarkup(
      <SheetAction icon="logout" label="Выйти" sub="Завершить сеанс" onClick={() => {}} disabled />,
    );
    expect(html).toContain('>Выйти</span>');
    expect(html).toContain('>Завершить сеанс</span>');
    expect(html).toContain('disabled=""');
    const onClick = vi.fn();
    const [button] = find<{ onClick: () => void }>(
      SheetAction({ icon: 'logout', label: 'Выйти', onClick }),
      'button',
    );
    button!.props.onClick();
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('«Мой профиль» в панели «Меню»: инициалы в кружке вместо значка, ФИО под названием', () => {
    const html = renderToStaticMarkup(
      <SheetAction
        icon="user"
        avatar="СЭ"
        label="Мой профиль"
        sub="Сыдыков Эркин"
        onClick={() => {}}
      />,
    );
    expect(html).toMatch(/<span aria-hidden="true"[^>]*class="[^"]*rounded-full[^"]*">СЭ<\/span>/);
    expect(html).not.toContain('<svg');
    expect(html).toContain('>Сыдыков Эркин</span>');
    // Есть фото профиля (доработки 20.12.2026, П6) — фото вместо инициалов.
    const withPhoto = renderToStaticMarkup(
      <SheetAction
        icon="user"
        avatar="СЭ"
        photo="/api/staff/1/photo?v=a"
        label="Мой профиль"
        onClick={() => {}}
      />,
    );
    expect(withPhoto).toContain('<img src="/api/staff/1/photo?v=a"');
    expect(withPhoto).not.toContain('>СЭ<');
  });

  it('выдвижная панель: закрытая — за краем экрана и невидима, открытая — окно с ручкой', () => {
    const closed = renderToStaticMarkup(
      <BottomSheet open={false} onClose={() => {}} label="Меню">
        {() => <p>пункты</p>}
      </BottomSheet>,
    );
    // Затемнение закрытой панели невидимо и не нажимается; гаснет и проявляется плавно (прототип v131).
    expect(closed).toMatch(
      /<div aria-hidden="true" data-open="false" class="invisible fixed inset-0/,
    );
    expect(closed).toContain('opacity-0');
    expect(closed).toContain('data-[open=true]:opacity-100');
    expect(closed).toContain('motion-reduce:transition-none');
    expect(closed).toContain('data-open="false"');
    expect(closed).toContain('invisible');
    expect(closed).toContain('translate-y-[110%]');
    const children = vi.fn(() => <p>пункты</p>);
    const open = renderToStaticMarkup(
      <BottomSheet open onClose={() => {}} label="Меню">
        {children}
      </BottomSheet>,
    );
    expect(open).toMatch(
      /role="dialog" aria-modal="true" aria-label="Меню" tabindex="-1" data-open="true"/,
    );
    expect(open).toMatch(/<div aria-hidden="true" data-open="true" class="invisible fixed inset-0/);
    expect(open).toContain('data-swipe-handle="true"');
    // Пока панель открыта, вкладки свайпом не листаются; закрытая — не мешает.
    expect(open).toContain('data-overlay="true"');
    expect(closed).not.toContain('data-overlay');
    expect(open).toContain('<p>пункты</p>');
    expect(open).toContain('max-h-[85dvh]');
    expect(children).toHaveBeenCalledWith(expect.any(Function));
  });
});

const CARD_TABS: CardTab[] = [
  { id: 'main', label: 'Основное', icon: 'user' },
  { id: 'reports', label: 'Отчёты', icon: 'file', count: { value: 3, tone: 'red' } },
  { id: 'taxes', label: 'Налоги', icon: 'coins', count: { value: 0 } },
  { id: 'files', label: 'Файлы', icon: 'folder' },
  { id: 'history', label: 'История', icon: 'clock' },
];

describe('CardTabs — вкладки карточки записи', () => {
  it('ряд вкладок со значками и счётчиками; нулевой счётчик не показывается', () => {
    const html = renderToStaticMarkup(
      <CardTabs
        tabs={CARD_TABS}
        active="reports"
        onSelect={() => {}}
        label="Вкладки карточки"
        position={(n, total) => `${n} из ${total}`}
      />,
    );
    expect(html).toMatch(/role="tablist" aria-label="Вкладки карточки" data-fit="full"/);
    expect(html.match(/role="tab"/g)).toHaveLength(5);
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-selected="true"[^>]*title="Отчёты"/);
    expect(html).toContain('>3</span>');
    expect(html).not.toContain('>0</span>');
  });

  it('на телефоне видна только текущая вкладка с «N из M ▾», список вкладок закрыт', () => {
    const html = renderToStaticMarkup(
      <CardTabs
        tabs={CARD_TABS}
        active="reports"
        onSelect={() => {}}
        label="Вкладки карточки"
        position={(n, total) => `${n} из ${total}`}
      />,
    );
    expect(html.match(/aria-selected="false"[^>]*class="[^"]*max-md:hidden/g)).toHaveLength(4);
    expect(html).toMatch(/hidden items-center[^"]*max-md:inline-flex">2 из 5/);
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('role="menuitem"');
  });
});

describe('TabPager — листание вкладок свайпом', () => {
  it('без жеста — только экран текущей вкладки, соседней страницы нет', () => {
    const renderTab = vi.fn(() => <p>соседняя</p>);
    const html = renderToStaticMarkup(
      <TabPager
        tabs={['week', 'overdue']}
        activeTab="week"
        scope="reports"
        renderTab={renderTab}
        onSwipe={() => {}}
      >
        <p>экран</p>
      </TabPager>,
    );
    expect(html).toContain('<p>экран</p>');
    expect(html).not.toContain('aria-hidden');
    expect(renderTab).not.toHaveBeenCalled();
  });
});

describe('AppFrame и значки', () => {
  it('скрытая левая панель отмечается на каркасе; рабочая область названа модулем', () => {
    const html = renderToStaticMarkup(
      <AppFrame navHidden side={<aside />} topBar={<header />} paneLabel="Контрагенты">
        <p>экран</p>
      </AppFrame>,
    );
    expect(html).toMatch(/^<div data-nav="hidden"/);
    expect(html).toContain('<main aria-label="Контрагенты"');
    expect(html).toContain('<p>экран</p>');
    // Страница помечена для свайпа вкладок; при первом показе она на месте — проявляется только при
    // смене модуля или вкладки (прототип v131).
    expect(html).toContain('data-page=""');
    expect(html).not.toContain('animate-fade-in');
    expect(html).not.toContain(PAGE_SWIPED_ATTR);
    const shown = renderToStaticMarkup(
      <AppFrame navHidden={false} side={null} topBar={null}>
        {null}
      </AppFrame>,
    );
    expect(shown).toMatch(/^<div data-nav="shown"/);
  });

  it('(прототип v85) свёрнутая панель — столбец 60 px только на ПК; «На всю ширину» снимает предел 1640 px', () => {
    const html = renderToStaticMarkup(
      <AppFrame navHidden wide side={<aside />} topBar={<header />}>
        <p>экран</p>
      </AppFrame>,
    );
    expect(html).toMatch(/^<div data-nav="hidden" data-kb="false" data-wide="true"/);
    expect(html).toContain('md:data-[nav=hidden]:grid-cols-[60px_minmax(0,1fr)]');
    expect(html).toContain('max-md:grid-cols-[minmax(0,1fr)]');
    expect(html).toContain('motion-reduce:transition-none');
    // Рабочая область остаётся во втором столбце, справа от полоски значков.
    expect(html).toMatch(/<main class="[^"]*col-start-2/);
    expect(html).not.toContain('group-data-[nav=hidden]/app:col-start-1');
    expect(html).toContain('max-w-[1640px] min-w-0 group-data-[wide=true]/app:max-w-none');
    const normal = renderToStaticMarkup(
      <AppFrame navHidden={false} side={null} topBar={null}>
        {null}
      </AppFrame>,
    );
    expect(normal).toMatch(/^<div data-nav="shown" data-kb="false" data-wide="false"/);
  });

  it('телефон: нижняя панель и панель «Меню» в каркасе; клавиатура закрыта', () => {
    const html = renderToStaticMarkup(
      <AppFrame
        navHidden={false}
        side={null}
        topBar={null}
        bottomNav={<nav data-test="bottom" />}
        sheet={<div data-test="sheet" />}
      >
        <p>экран</p>
      </AppFrame>,
    );
    expect(html).toMatch(/^<div data-nav="shown" data-kb="false"/);
    expect(html).toContain(
      '</main><nav data-test="bottom"></nav><div data-test="sheet"></div></div>',
    );
    // Содержимое не прячется под нижней панелью.
    expect(html).toContain('max-md:pb-[92px]');
  });

  it('каждый значок прототипа рисуется и скрыт от экранного диктора', () => {
    for (const name of Object.keys(ICONS) as IconName[]) {
      const html = renderToStaticMarkup(<Icon name={name} />);
      expect(html).toContain('aria-hidden="true"');
      expect(html).toContain(ICONS[name]);
    }
    expect(Object.keys(ICONS).length).toBeGreaterThan(70);
  });
});
