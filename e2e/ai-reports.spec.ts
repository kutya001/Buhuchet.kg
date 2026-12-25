import { expect, test } from '@playwright/test';
import { connectClaude, openAiActs } from './claude';
import { contractor, dictionary, setPolicy, uniqueWord } from './dash';
import { stillElement } from './helpers';
import { orgWithTypes } from './orgs';
import { lastWorkingDay } from './reports';

// Отчёты через ИИ и «Мой план на день» (доработки 25.12.2026, П14–П16). Claude играет сам тест (`claude.ts`);
// правила каждого действия проверяет `packages/api/src/modules/ai/report-actions.test.ts`. Своя организация.

const DAY = 86_400_000;
/** День по Бишкеку (UTC+6), ГГГГ-ММ-ДД; `shift` — через сколько дней. */
const bishkekDay = (shift = 0) =>
  new Date(Date.now() + 6 * 3_600_000 + shift * DAY).toISOString().slice(0, 10);

interface ReportSeen {
  status: string;
  amount: number | null;
  submittedOn: string | null;
  statusHistory: { to: string; via?: string | null }[];
}

test('(доработки 25.12.2026, П14–П16) «Сдан» через ИИ: отчёт виден в плане на день, нужен файл — «Открыть отчёт» даёт обычное окно сдачи с датой и суммой от ИИ, приложили файл — отчёт сдан и предложение закрыто, отмена с причиной возвращает «К сдаче»', async ({
  page,
  baseURL,
  playwright,
}) => {
  test.slow(); // своя организация с каталогом отчётов и вход Claude
  const origin = new URL(baseURL!).origin;
  const api = page.request;
  const outside = await playwright.request.newContext({ baseURL: baseURL! });
  try {
    await orgWithTypes(api, origin);
    await setPolicy(api, origin, { aiEnabled: true, features: { taxpay: true } });
    await openAiActs(api, origin, ['rep_done', 'rep_make']);
    const staff = (await (await api.get('/api/staff?size=all')).json()) as {
      items: { id: string }[];
    };
    const name = `ОсОО «${uniqueWord('Отчёт')}»`;
    const cp = await contractor(api, origin, staff.items[0]!.id, name, '2026-01-01');
    const tx = await dictionary(api);
    const { ask } = await connectClaude(api, outside, origin);

    // НДС сдают с файлом.
    const types = (await (await api.get('/api/org-report-types/settings')).json()) as {
      items: { code: string; version: number }[];
    };
    const setup = await api.put('/api/org-report-types/nds', {
      headers: { origin },
      data: { version: types.items.find((x) => x.code === 'nds')!.version, needFile: true },
    });
    expect(setup.status(), await setup.text()).toBe(200);

    // Отчёт за прошлый месяц без суммы. Срок — рабочий день в прошлом: будущий праздники уводят за 7 дней плана.
    const month = new Date(Date.parse(`${bishkekDay().slice(0, 7)}-01`) - DAY)
      .toISOString()
      .slice(0, 7);
    const made = await api.post('/api/reports', {
      headers: { origin },
      data: {
        contractorId: cp.id,
        reportTypeCode: 'nds',
        month: `${month}-01`,
        due: await lastWorkingDay(api),
        reasonCode: 'ПРЧ-001',
      },
    });
    expect(made.status(), await made.text()).toBe(201);
    const { id } = (await made.json()) as { id: string };
    const seen = async () =>
      (await (await api.get(`/api/reports/${id}`, { maxRetries: 2 })).json()) as ReportSeen;

    const plan = await ask('my_day_plan', {});
    expect(plan).toContain(`report=${id}`);
    expect(plan).toContain(tx['ai.day.late']!);

    const yesterday = bishkekDay(-1);
    const text = await ask('propose_report_submitted', {
      rows: [{ inn: cp.inn, report: 'НДС', month, date: yesterday, amount: 0 }],
    });
    const proposal = /[?&]ai=([0-9a-f-]{36})/.exec(text)?.[1];
    expect(proposal, text).toBeTruthy();

    await page.goto(`/app?ai=${proposal}`);
    const dialog = page.getByRole('dialog', { name: tx['ai.prop.window']! });
    await expect(dialog).toContainText(tx['ai.rep.need.file']!);
    await expect(dialog.locator('[data-ai-accept]')).toBeDisabled();
    await stillElement(dialog);
    await dialog.locator('[data-ai-need]').click();
    const form = page.getByRole('dialog', { name: tx['report.submit.title']! });
    await expect(form.locator('[data-report-date]')).toHaveValue(yesterday);
    await expect(form.locator('[data-report-amount]')).toHaveValue('0');
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    await form.locator('[data-report-files]').setInputFiles({
      name: 'декларация.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%%EOF\n'),
    });
    await stillElement(form);
    await form.getByRole('button', { name: tx['report.submit.ok']!, exact: true }).click();
    await expect(form).toHaveCount(0);
    await expect(dialog.locator('[data-state="done"]')).toBeVisible();
    const submitted = await seen();
    expect(submitted).toMatchObject({ status: 'submitted', amount: 0, submittedOn: yesterday });
    expect(submitted.statusHistory.some((h) => h.to === 'submitted' && h.via === 'ai')).toBe(true);

    // Отмена из журнала: без причины не отменяется.
    await page.goto('/app/org/ailog');
    await page.locator('[data-id]').filter({ hasText: tx['ai.log.res.accepted']! }).first().click();
    const entry = page.getByRole('dialog', { name: tx['ai.log.window']! });
    await expect(entry.locator('[data-ai-undo]')).toBeEnabled();
    await stillElement(entry);
    await entry.locator('[data-ai-undo]').click();
    const undo = page.getByRole('dialog', { name: tx['ai.undo.btn']! });
    await stillElement(undo);
    await undo.locator('[data-ai-undo-ok]').click();
    await expect(undo.getByText(tx['err.ai_undo_reason']!)).toBeVisible();
    expect((await seen()).status).toBe('submitted');
    await undo.getByLabel(tx['ai.undo.reason']!).fill('Отметили по ошибке');
    await undo.locator('[data-ai-undo-ok]').click();
    await expect(page.getByRole('status').filter({ hasText: tx['ai.undo.toast']! })).toBeVisible();
    expect(await seen()).toMatchObject({ status: 'todo', submittedOn: null });
  } finally {
    await outside.dispose();
  }
});
