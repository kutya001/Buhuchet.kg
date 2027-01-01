import {
  avgWageProblems,
  formatDateRu,
  type AvgWageField,
  type AvgWageProblem,
  type AvgWageValue,
  type UiTextKey,
} from '@buhuchet/domain';
import type { IoRecord } from './admin-dict-io';
import type { SectionSaveResult, SectionWriter } from './admin-io-sections';
import {
  adminAvgWageDelete,
  adminAvgWageSave,
  avgWageRecords,
  taxOfficeCodes,
  type AvgWageRecord,
} from './admin-avg-wages';

/*
 * «Выгрузить» и «Загрузить» вкладки «Среднемесячная зарплата» (доработки 04.12.2026, П5; прототип v192
 * DX.smz): записи — по ключу, название — район или город, УГНС — коды через «;». Ставка взноса ИП за себя
 * в файл не входит (как в прототипе). Откат загрузки — общий (`rollbackDictLoad`).
 */

const fail = (
  key: UiTextKey,
  col?: UiTextKey,
  params?: Record<string, string>,
): SectionSaveResult => ({
  ok: false,
  fail: { key, ...(col ? { col } : {}), ...(params ? { params } : {}) },
});
const CHANGED: SectionSaveResult = { ok: false, fail: 'changed' };

const COL: Readonly<Record<AvgWageField, UiTextKey>> = {
  place: 'pdicts.smz.col.place',
  region: 'pdicts.smz.col.region',
  offices: 'pdicts.smz.col.ugns',
  from: 'pdicts.smz.col.from',
  amount: 'pdicts.smz.col.sum',
  fullAmount: 'pdicts.smz.f.full',
  source: 'pdicts.smz.col.source',
  note: 'pdicts.io.col.remark',
};

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Код словаря у отказа поля: «Введите…», «Дата — ДД.ММ.ГГГГ», «Слишком длинно» и т. п. */
function problemKey(field: AvgWageField, problem: AvgWageProblem): UiTextKey {
  if (problem === 'required') return `pdicts.smz.err.required.${field}` as UiTextKey;
  return `pdicts.smz.err.${problem}` as UiTextKey;
}

const recordOf = (x: AvgWageRecord): IoRecord => ({
  code: x.key,
  name: x.place,
  active: x.active,
  data: {
    region: x.region,
    offices: [...x.offices],
    from: x.from,
    amount: x.amount,
    fullAmount: x.fullAmount ?? null,
    source: x.source,
    note: x.note,
    verify: x.verify,
  },
  version: x.version,
});

/** Записи среднемесячной зарплаты (прототип DX.smz): код — ключ, название — район или город. */
export const smzWriter: SectionWriter = {
  async records(tx) {
    return (await avgWageRecords(tx)).items.map(recordOf);
  },
  async save(tx, value, base) {
    const d = value.data;
    const input: AvgWageValue = {
      key: value.code,
      place: value.name.trim(),
      region: str(d.region).trim(),
      offices: Array.isArray(d.offices)
        ? d.offices.filter((o): o is string => typeof o === 'string')
        : [],
      from: str(d.from),
      amount: typeof d.amount === 'number' ? d.amount : null,
      ...('fullAmount' in d
        ? { fullAmount: typeof d.fullAmount === 'number' ? d.fullAmount : null }
        : {}),
      source: str(d.source).trim(),
      note: str(d.note).trim(),
      verify: d.verify === true,
      active: value.active,
    };
    const [{ items }, offices] = await Promise.all([avgWageRecords(tx), taxOfficeCodes(tx)]);
    const problems = avgWageProblems(input, { all: items, offices });
    const first = Object.entries(problems)[0] as [AvgWageField, AvgWageProblem] | undefined;
    if (first) {
      const [field, problem] = first;
      if (problem === 'dup') {
        return fail('pdicts.smz.io.err.dup', COL.from, { date: formatDateRu(input.from) });
      }
      return fail(problemKey(field, problem), COL[field]);
    }
    const saved = await adminAvgWageSave(tx, input, base ? base.version : null);
    if (!saved.ok) {
      if (saved.reason === 'dup') {
        return fail('pdicts.smz.io.err.dup', COL.from, { date: formatDateRu(input.from) });
      }
      if (saved.reason === 'office') return fail(problemKey('offices', 'office'), COL.offices);
      return CHANGED;
    }
    return { ok: true, record: recordOf(saved.item) };
  },
  async remove(tx, record) {
    const now = (await avgWageRecords(tx)).items.find((x) => x.key === record.code);
    if (!now) return { ok: true };
    const deleted = await adminAvgWageDelete(tx, record.code, now.version);
    return deleted.ok ? { ok: true } : CHANGED;
  },
};
