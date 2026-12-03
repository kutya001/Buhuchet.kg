import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';
import { search } from './admin';
import { cardTab, closeWindow, DEMO_PASSWORD, signIn, uniqueInn } from './helpers';
import { orgWithTypes } from './orgs';
import { asOwner, manualReport, newContractor } from './reports';

// Ссылки на закон у пользователя (план разработки 01.12.2026, этап 2, П10–П13; ТЗ «Ссылки на закон у
// налогов и отчётов», блоки 2, 4 и 5; «Подробнее о виде» в окне отчёта, доработки 01.12.2026; прототип
// v181–v182). Ссылки только проверяются (адрес, target, rel, referrerpolicy): новую вкладку тест не
// открывает и сайт Минюста не загружает. Контрагенты и отчёты — свои на каждый запуск и проект (ПК и
// телефон); справочники платформы и общие записи демо-организации тест не меняет.

type Texts = Record<string, string>;
type LawCatalog = {
  acts: { key: string; shortName: string; edition: string | null }[];
  links: {
    dict: string;
    code: string;
    act: string;
    place: string;
    edition: string | null;
    url: string | null;
  }[];
};

/** Тексты словаря интерфейса (`GET /api/l10n`): тест не копирует строки экрана. */
async function dictionary(api: APIRequestContext): Promise<Texts> {
  const res = await api.get('/api/l10n');
  expect(res.status()).toBe(200);
  return ((await res.json()) as { texts: Texts }).texts;
}

/** Ссылки на закон, как их видит организация (`GET /api/dicts/law`). */
async function lawCatalog(api: APIRequestContext): Promise<LawCatalog> {
  const res = await api.get('/api/dicts/law');
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as LawCatalog;
}

/** «Налоговый кодекс, ст. 418–426 · ред. 06.08.2026» — подпись ссылки, как `lawLabel` домена. */
function labelOf(catalog: LawCatalog, link: LawCatalog['links'][number]) {
  const act = catalog.acts.find((a) => a.key === link.act)!;
  const ed = link.edition ? ` · ред. ${link.edition.split('-').reverse().join('.')}` : '';
  return `${act.shortName}, ${link.place}${ed}`;
}

/** Ссылка на закон: адрес https, новая вкладка, без Referer. */
async function expectLawAnchor(anchor: Locator) {
  await expect(anchor).toHaveAttribute('href', /^https:\/\//);
  await expect(anchor).toHaveAttribute('target', '_blank');
  await expect(anchor).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(anchor).toHaveAttribute('referrerpolicy', 'no-referrer');
}

/** Слово из кириллицы, своё на каждый запуск: по нему поиск находит только записи теста. */
const uniqueWord = (prefix: string) =>
  `${prefix}${Array.from({ length: 6 }, () => 'абвгдежзиклмнопрстуф'[Math.floor(Math.random() * 20)]).join('')}`;

const gridRows = (page: Page) => page.locator('[data-grid] [data-id]');

/** Ответ страницы списка `path` с поиском `q` (№ 27: нажимать свою строку — после него). */
const listWith = (path: string, q: string) => (r: Response) => {
  const url = new URL(r.url());
  return url.pathname === path && url.searchParams.get('q') === q;
};

/** Ссылки записи по порядку: с адресом https — ссылкой `<a>`, без него — текстом. */
async function expectLawLinks(scope: Locator, catalog: LawCatalog, links: LawCatalog['links']) {
  for (const link of links) {
    const label = labelOf(catalog, link);
    if (link.url && /^https:\/\//.test(link.url)) {
      const anchor = scope.getByRole('link', { name: label, exact: true });
      await expect(anchor).toBeVisible();
      await expectLawAnchor(anchor);
    } else await expect(scope).toContainText(label);
  }
}

test.describe('Ссылки на закон, этап 2', () => {
  test('(блок 4, пункт 5) цепочка «Контрагенты», окно контрагента, «Подбор отчётов», единый налог, описание: строка «Закон» со ссылкой «Налоговый кодекс, ст. … · ред. …» в новой вкладке', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = new URL(baseURL!).origin;
    await orgWithTypes(page.request, origin);
    const texts = await dictionary(page.request);
    const catalog = await lawCatalog(page.request);
    // Ссылки вида «Единый налог, квартальный» — из справочника, как их отдаёт сервер.
    const enq = catalog.links.filter((l) => l.dict === 'report_types' && l.code === 'enq');
    expect(enq.length).toBeGreaterThan(0);

    const word = uniqueWord('Закон');
    const name = `ОсОО «${word}»`;
    const staff = (await (await page.request.get('/api/staff?size=all')).json()) as {
      items: { id: string }[];
    };
    const created = await page.request.post('/api/contractors', {
      headers: { origin },
      data: {
        name,
        inn: `0${uniqueInn().slice(1)}`,
        phone: '+996505890076',
        kind: 'regular',
        formCode: 'ФС-01',
        regimeCode: 'РЕЖ-03',
        gked: '62.01.0',
        startDate: '2026-01-01',
        responsibleEmployeeId: staff.items[0]!.id,
      },
    });
    expect(created.status(), await created.text()).toBe(201);

    await page.goto('/app/cps/all');
    await expect(gridRows(page).first()).toBeVisible();
    const found = page.waitForResponse(listWith('/api/contractors', word));
    await search(page, isMobile, word);
    expect((await found).status()).toBe(200);
    await gridRows(page).filter({ hasText: name }).first().getByText(name, { exact: true }).click();
    const card = page.getByRole('dialog', { name });
    await expect(card.locator('[data-cp-card]')).toBeVisible();

    await cardTab(page, card, isMobile, /^Подбор отчётов/);
    const tab = card.locator('[data-pick-tab]');
    await tab.getByRole('button', { name: texts['cp.pick.ui.tab.all']!, exact: true }).click();
    await tab.locator('[data-pick-row="enq"]').click({ position: { x: 150, y: 12 } });
    // Описание: на ПК — справа, на телефоне — под строкой.
    const desc = tab.locator('[data-pick-side], [data-pick-row="enq"] + div');
    await expect(desc).toContainText(texts['law.row']!);
    await expectLawLinks(desc, catalog, enq);
  });

  test('(доработки 01.12.2026, пункты 1–5) «Подробнее о виде» в подзаголовке и в «Действиях» окна отчёта открывает форму вида поверх окна со строкой «Закон», после закрытия окно отчёта на месте; в меню строки списка «Подробнее о виде отчёта» — вторым', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const origin = await asOwner(page.request, baseURL);
    const texts = await dictionary(page.request);
    const catalog = await lawCatalog(page.request);
    const nds = catalog.links.filter((l) => l.dict === 'report_types' && l.code === 'nds');
    expect(nds.length).toBeGreaterThan(0);
    const word = uniqueWord('Подробнее');
    const cp = await newContractor(page.request, origin, { name: `ОсОО «${word}»` });
    const id = await manualReport(page.request, origin, {
      contractorId: cp.id,
      reportTypeCode: 'nds',
      month: '2026-09-01',
      due: '2030-01-15',
    });

    await page.goto('/app/reports/all');
    const grid = page.locator('[data-grid]');
    await expect(grid.locator('[data-id]').first()).toBeVisible();
    const found = page.waitForResponse(listWith('/api/reports', word));
    await search(page, isMobile, word);
    expect((await found).status()).toBe(200);
    const row = grid.locator(`[data-id="${id}"]`);
    await expect(grid.locator('[data-id]')).toHaveCount(1);
    await row.getByText(`ОсОО «${word}»`).first().click();
    const report = page.locator(`[data-report-card="${id}"]`);
    await expect(report).toBeVisible();

    // «?» в подзаголовке окна отчёта (прототип v188 `#rc-type`): на ПК при наведении — подсказка
    // «Подробнее о виде отчёта» и что уплачивается, нажатие открывает форму вида. Подзаголовок — в шапке
    // окна, а не в `[data-report-card]`: ищем от окна.
    const win = page.getByRole('dialog').filter({ has: report });
    const more = win.locator('[data-report-type]');
    await expect(more).toHaveAttribute('aria-label', texts['report.card.type']!);
    if (!isMobile) {
      const res = await page.request.get(`/api/reports/${id}`);
      expect(res.status()).toBe(200);
      const { pays } = (await res.json()) as { pays: string };
      expect(pays).not.toBe('');
      await more.hover();
      const tip = win.locator('[data-report-type-tip]');
      await expect(tip).toContainText(texts['report.card.type']!);
      await expect(tip).toContainText(texts['report.card.pays']!.replace('{pays}', pays));
    }
    await more.click();
    const view = page.getByRole('dialog').filter({ has: page.locator('[data-type-view="nds"]') });
    await expect(view).toBeVisible();
    await expect(view).toContainText(texts['law.row']!);
    await expectLawLinks(view, catalog, nds);
    await closeWindow(view);
    // Закрыл форму вида — остался в отчёте.
    await expect(report).toBeVisible();

    // «Действия» окна отчёта: «Подробнее о виде отчёта» — первым (пункта «Открыть карточку» там нет).
    await page.locator('[data-report-more]').click();
    const cardMenu = page.getByRole('menu', { name: texts['status.act.more']! });
    await expect(cardMenu.getByRole('menuitem').first()).toHaveText(texts['report.act.type']!);
    await cardMenu.getByRole('menuitem', { name: texts['report.act.type']! }).click();
    await expect(view).toBeVisible();
    await closeWindow(view);
    await expect(report).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(report).toBeHidden();

    // Меню строки списка: «Подробнее о виде отчёта» — вторым, после «Открыть карточку».
    await row.locator('[data-row-menu]').click();
    const menu = page.getByRole('menu', { name: texts['status.act.more']! });
    await expect(menu.getByRole('menuitem').nth(1)).toHaveText(texts['report.act.type']!);
    await menu.getByRole('menuitem', { name: texts['report.act.type']! }).click();
    await expect(view).toBeVisible();
    await expect(view).toContainText(texts['law.row']!);
    await closeWindow(view);
  });

  test('(блок 2, пункт 3) «Справочники платформы» у организации: плитка «Акты и редакции» — все акты справочника; строка акта открывает окно с редакцией, «Где используется» и «Открыть» в новой вкладке; у налога строка «Закон»', async ({
    page,
    baseURL,
  }) => {
    await signIn(page.request, new URL(baseURL!).origin, 'alisher', DEMO_PASSWORD);
    const texts = await dictionary(page.request);
    const catalog = await lawCatalog(page.request);
    // Число актов — из справочника (18 в прототипе v181), а не числом в тесте.
    const total = catalog.acts.length;
    expect(total).toBeGreaterThan(0);
    const nk = catalog.acts.find((a) => a.key === 'nk')!;
    const uses = catalog.links.filter((l) => l.act === 'nk').length;

    await page.goto('/app/dicts/platform');
    const tile = page.locator('[data-dict-tile="law_acts"]');
    await expect(tile).toContainText(String(total));
    await tile.click();
    const win = page
      .getByRole('dialog')
      .filter({ has: page.locator('[data-grid] [data-id="nk"]') });
    await expect(win.locator('[data-grid] [data-id]')).toHaveCount(total);
    for (const key of ['short', 'edition', 'name', 'url'])
      await expect(
        win.getByRole('columnheader', { name: texts[`dicts.platform.col.law_acts.${key}`]! }),
      ).toBeAttached();

    const row = win.locator('[data-grid] [data-id="nk"]');
    await expectLawAnchor(row.getByRole('link'));
    await row.getByText(nk.shortName, { exact: true }).first().click();
    const value = page.getByRole('dialog', { name: nk.shortName, exact: true });
    await expect(value).toContainText(texts['pdicts.law.act_sub']!);
    const act = value.locator('[data-law-act="nk"]');
    await expect(act).toContainText(texts['law.act.uses']!);
    await expect(act.locator('[data-law-uses]')).toHaveAttribute('data-law-uses', String(uses));
    const open = value.getByRole('link', { name: texts['law.open']!, exact: true });
    await expectLawAnchor(open);
    // Окно акта у организации — только просмотр: ни полей ввода, ни окна правки Админки.
    await expect(value.getByRole('textbox')).toHaveCount(0);
    await expect(value.locator('[data-law-act-dialog], [data-law-act-save]')).toHaveCount(0);
    await closeWindow(value);
    await closeWindow(win);

    // Налог (блок 4, пункт 1): в окне налога под «Статьёй НК» — строка «Закон» со ссылками НАЛ-01.
    const taxLinks = catalog.links.filter((l) => l.dict === 'taxes' && l.code === 'НАЛ-01');
    expect(taxLinks.length).toBeGreaterThan(0);
    const taxes = (await (await page.request.get('/api/taxes')).json()) as {
      items: { code: string; name: string }[];
    };
    const taxName = taxes.items.find((x) => x.code === 'НАЛ-01')!.name;
    await page.locator('[data-dict-tile="taxes"]').click();
    const taxWin = page
      .getByRole('dialog')
      .filter({ has: page.getByRole('searchbox', { name: texts['dicts.platform.search']! }) });
    await taxWin.getByRole('searchbox', { name: texts['dicts.platform.search']! }).fill(taxName);
    await taxWin.locator('[data-grid] [data-id="НАЛ-01"]').getByText(taxName).first().click();
    const tax = page.getByRole('dialog', { name: taxName, exact: true });
    await expect(tax).toContainText(texts['law.row']!);
    await expectLawLinks(tax, catalog, taxLinks);
    await closeWindow(tax);
    await closeWindow(taxWin);

    // Режим (блок 4, пункт 1): то же у описания режима «Единый налог» в плитке «Режимы» — строку
    // «Закон» здесь даёт `value-guide.tsx`, а не форма налога (этап 3, П14).
    const regimeLinks = catalog.links.filter((l) => l.dict === 'regimes' && l.code === 'РЕЖ-03');
    expect(regimeLinks.length).toBeGreaterThan(0);
    const regimes = (await (await page.request.get('/api/tax-regimes')).json()) as {
      items: { code: string; name: string }[];
    };
    const regimeName = regimes.items.find((x) => x.code === 'РЕЖ-03')!.name;
    await page.locator('[data-dict-tile="regimes"]').click();
    const regimeWin = page
      .getByRole('dialog')
      .filter({ has: page.locator('[data-grid] [data-id="РЕЖ-03"]') });
    await regimeWin
      .locator('[data-grid] [data-id="РЕЖ-03"]')
      .getByText(regimeName, { exact: true })
      .first()
      .click();
    const regime = page
      .getByRole('dialog', { name: regimeName, exact: true })
      .filter({ has: page.locator('[data-value-view]') });
    await expect(regime).toContainText(texts['law.row']!);
    await expectLawLinks(regime, catalog, regimeLinks);
    await closeWindow(regime);
    await closeWindow(regimeWin);
  });
});
