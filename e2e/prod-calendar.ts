import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Общее для сквозных тестов «Производственного календаря» (доработки 23.12.2026, П2).

export type CalendarKind = 'std' | 'hol' | 'mov' | 'off' | 'short' | 'sth' | 'work';

/** Текст приказа Министерства труда на год — тот же, что у тестов правил. */
const ORDERS = new URL(
  '../packages/domain/src/platform-dicts/__fixtures__/calendar-orders.json',
  import.meta.url,
);
export const orderText = (year: 2026 | 2027) =>
  (JSON.parse(readFileSync(ORDERS, 'utf8')) as Record<string, string>)[year]!;

/** Состояние календаря: что видит вошедший. */
export async function calendarState(api: APIRequestContext) {
  const res = await api.get('/api/production-calendar/state');
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as {
    today: string;
    entries: { day: string; kind: string; name: string }[];
    years: { year: number; marks: Record<string, unknown>; orderNo: string }[];
  };
}

/** «Изменить день» через API администратора; `std` возвращает обычный день. */
export async function putDay(
  api: APIRequestContext,
  origin: string,
  date: string,
  kind: CalendarKind,
  name = '',
) {
  const res = await api.post('/api/admin/platform-dicts/calendar/day', {
    headers: { origin },
    data: { date, kind, name },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/** Свободный будний день: с `from` вперёд, без праздников и отметок. */
export async function freeWeekday(api: APIRequestContext, from: string): Promise<string> {
  const state = await calendarState(api);
  const taken = new Set([
    ...state.entries.map((x) => (x.day.length === 5 ? `${from.slice(0, 4)}-${x.day}` : x.day)),
    ...state.years.flatMap((y) => Object.keys(y.marks)),
  ]);
  const d = new Date(`${from}T00:00:00Z`);
  while (taken.has(d.toISOString().slice(0, 10)) || [0, 6].includes(d.getUTCDay()))
    d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Год календаря на экране — стрелками у числа года. */
export async function showYear(page: Page, year: number): Promise<Locator> {
  const cal = page.locator('[data-prod-cal]');
  await expect(cal).toBeVisible();
  for (let i = 0; i < 4; i += 1) {
    const now = Number(await cal.getAttribute('data-prod-cal'));
    if (now === year) break;
    await cal
      .getByRole('button', { name: now < year ? 'Следующий год' : 'Предыдущий год' })
      .click();
    await expect(cal).toHaveAttribute('data-prod-cal', String(now + (now < year ? 1 : -1)));
  }
  await expect(cal).toHaveAttribute('data-prod-cal', String(year));
  return cal;
}

/** Нажать день: сведения — в панели справа (ПК) или в окне (телефон). */
export async function pickDay(page: Page, date: string): Promise<Locator> {
  await page.locator(`[data-pcal-date="${date}"]`).click();
  const info = page.locator(`[data-pcal-day="${date}"]`).last();
  await expect(info).toBeVisible();
  return info;
}
