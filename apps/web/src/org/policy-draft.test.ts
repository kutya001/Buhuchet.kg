import { FEATURES, PAGE_SECTIONS } from '@buhuchet/domain';
import type { OrgPolicy } from '@buhuchet/shared';
import { describe, expect, it } from 'vitest';
import { policyDraftDiff, policyOffAsks, policySnap, policyWith } from './policy-draft';

// Черновик «Учётной политики» (доработки 29.11.2026, «Кнопка «Изменить»», п. 2; прототип v176
// polSnap, polDiff): что уходит одним запросом и сколько правок — столько строк истории.

const policy = (over: Partial<OrgPolicy> = {}): OrgPolicy =>
  ({
    features: Object.fromEntries(FEATURES.map((f) => [f, false])),
    taskConfirm: true,
    reportConfirm: true,
    confirmWaitDays: 3,
    payBeforeSubmit: false,
    inWorkStatus: true,
    partialPay: false,
    cpFilesUpload: true,
    pageSections: [],
    remindDays: [7, 3],
    version: 4,
    ...over,
  }) as unknown as OrgPolicy;

describe('черновик учётной политики', () => {
  it('без правок — ничего не уходит, правок 0', () => {
    const p = policy();
    expect(policyDraftDiff(p, policySnap(p))).toEqual({ patch: {}, count: 0, enabled: [] });
  });

  it('каждая функция и каждый раздел страницы — своя правка; включённые функции — для окна', () => {
    const p = policy();
    const d = policySnap(p);
    const [a, b] = FEATURES;
    d.features[a!] = true;
    d.features[b!] = true;
    d.pageSections = [PAGE_SECTIONS[0]!, PAGE_SECTIONS[1]!];
    d.taskConfirm = false;
    d.remindDays = [10, 7, 3];
    const diff = policyDraftDiff(p, d);
    expect(diff.count).toBe(6);
    expect(diff.enabled).toEqual([a, b]);
    expect(diff.patch).toEqual({
      features: { [a!]: true, [b!]: true },
      taskConfirm: false,
      pageSections: [PAGE_SECTIONS[0], PAGE_SECTIONS[1]],
      remindDays: [10, 7, 3],
    });
  });

  it('дни ожидания подтверждения — правка только при включённом подтверждении', () => {
    const p = policy();
    const d = { ...policySnap(p), confirmWaitDays: 5 };
    expect(policyDraftDiff(p, d).patch).toEqual({ confirmWaitDays: 5 });
    const off = { ...d, reportConfirm: false };
    expect(policyDraftDiff(p, off)).toMatchObject({ patch: { reportConfirm: false }, count: 1 });
  });

  it('функцию включили и выключили обратно — правки нет', () => {
    const p = policy();
    const d = policySnap(p);
    d.features[FEATURES[0]!] = true;
    d.features[FEATURES[0]!] = false;
    expect(policyDraftDiff(p, d).count).toBe(0);
  });

  it('экран с черновиком показывает его значения поверх сохранённых', () => {
    const p = policy();
    expect(policyWith(p, null)).toBe(p);
    expect(policyWith(p, { ...policySnap(p), taskConfirm: false }).taskConfirm).toBe(false);
  });

  it('«Статус «В работе» у отчётов» и «Частичная оплата налога» — своя правка каждый (доработки 05.12.2026, П3)', () => {
    const p = policy();
    const d = { ...policySnap(p), inWorkStatus: false, partialPay: true };
    expect(policyDraftDiff(p, d)).toMatchObject({
      patch: { inWorkStatus: false, partialPay: true },
      count: 2,
    });
  });

  it('вопросы перед сохранением: сначала «В работе», потом ждущие подтверждения; без отчётов — без вопросов', () => {
    const counts = { count: 3, inWork: 2 };
    expect(policyOffAsks({ inWorkStatus: false, reportConfirm: false }, counts)).toEqual({
      inWork: 2,
      waiting: 3,
    });
    expect(policyOffAsks({ inWorkStatus: false }, counts)).toEqual({ inWork: 2, waiting: 0 });
    expect(policyOffAsks({ reportConfirm: false }, counts)).toEqual({ inWork: 0, waiting: 3 });
    // Включение ничего не спрашивает.
    expect(policyOffAsks({ inWorkStatus: true, reportConfirm: true }, counts)).toEqual({
      inWork: 0,
      waiting: 0,
    });
    expect(policyOffAsks({ inWorkStatus: false }, { count: 0, inWork: 0 })).toEqual({
      inWork: 0,
      waiting: 0,
    });
  });
});
