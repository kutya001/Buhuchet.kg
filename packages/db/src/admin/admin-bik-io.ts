import {
  BIK_ACTIVE,
  BIK_CLOSED,
  BIK_FIELD_MAX,
  bikKindOf,
  bikProblems,
  bikStatusOf,
  type BikField,
  type BikProblem,
  type BikValue,
  type UiTextKey,
} from '@buhuchet/domain';
import { banks } from '../schema';
import type { IoRecord } from './admin-dict-io';
import type { SectionSaveResult, SectionWriter } from './admin-io-sections';
import { adminBikDelete, adminBikRecords, adminBikSave, type AdminBikRecord } from './admin-bik';

/*
 * «Выгрузить» и «Загрузить» вкладки «БИК банков» (доработки 19.12.2026, П5; прототип v107 DX.bik): код —
 * БИК, название — наименование; файл НБКР загружается как есть (`IO_LOOSE`: заголовки ищутся сами, строки
 * без БИК и повтор БИК пропускаются). «Действует» значения — БИК не закрыт; закрытие — статус «Закрыт»
 * («Будет закрыто», `ioTurnsOff`). Новая строка без статуса — «Активный». Откат загрузки — общий
 * (`rollbackDictLoad`): добавленные БИК убираются, изменённые возвращаются.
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

const COL: Readonly<Record<BikField, UiTextKey>> = {
  bik: 'pdicts.bik.col.bik',
  name: 'pdicts.bik.col.name',
  address: 'pdicts.bik.col.address',
  successor: 'pdicts.bik.col.successor',
  swift: 'pdicts.bik.col.swift',
  note: 'pdicts.bik.fl.note',
  bankCode: 'pdicts.bik.col.bank',
};

/** Текст отказа поля — как под полем окна БИК (`pdicts.bik.err.<поле>.<вид>`). */
export function bikProblemKey(field: BikField, problem: BikProblem): UiTextKey {
  if (problem === 'too_long') return 'pdicts.bik.err.too_long';
  const f = field === 'bankCode' ? 'bank_code' : field;
  return `pdicts.bik.err.${f}.${problem}` as UiTextKey;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

const recordOf = (x: AdminBikRecord): IoRecord => ({
  code: x.bik,
  name: x.name,
  active: x.status !== BIK_CLOSED,
  data: {
    swift: x.swift,
    kind: x.kind,
    address: x.address,
    status: x.status,
    successor: x.successor ?? '',
    bankCode: x.bankCode ?? '',
    note: x.note,
  },
  version: x.version,
});

/** БИК банков (прототип DX.bik): код — БИК, название — наименование. */
export const bikWriter: SectionWriter = {
  async records(tx) {
    return (await adminBikRecords(tx)).map(recordOf);
  },
  async save(tx, value, base) {
    const d = value.data;
    const kind = bikKindOf(str(d.kind));
    if (!kind) return fail('pdicts.bik.io.err.kind', 'pdicts.bik.col.kind');
    const status = bikStatusOf(str(d.status));
    if (status === null) return fail('pdicts.bik.io.err.status', 'pdicts.bik.col.status');
    const input: BikValue = {
      bik: value.code,
      swift: str(d.swift).trim().toUpperCase(),
      kind,
      name: value.name.trim(),
      address: str(d.address).trim(),
      // Новая строка без статуса — «Активный» (прототип: `if (d.loose && !v.status)`).
      status: !base && !status ? BIK_ACTIVE : status,
      successor: str(d.successor).trim(),
      bankCode: str(d.bankCode),
      note: str(d.note).trim(),
    };
    const [all, providers] = await Promise.all([
      adminBikRecords(tx),
      tx.select({ code: banks.code }).from(banks),
    ]);
    // Преемник может прийти той же загрузкой ниже по файлу: проверяется по справочнику на момент строки.
    const problems = bikProblems(input, {
      all,
      isNew: !base,
      banks: new Set(providers.map((b) => b.code)),
    });
    const first = Object.entries(problems)[0] as [BikField, BikProblem] | undefined;
    if (first) {
      const [field, problem] = first;
      return fail(
        bikProblemKey(field, problem),
        COL[field],
        problem === 'too_long'
          ? { n: String(BIK_FIELD_MAX[field as keyof typeof BIK_FIELD_MAX]) }
          : undefined,
      );
    }
    const saved = await adminBikSave(tx, input, base ? base.version : null);
    if (!saved.ok) {
      if (saved.reason === 'bank') return fail('pdicts.bik.err.bank_code.bank', COL.bankCode);
      if (saved.reason === 'taken') return fail('pdicts.bik.err.bik.taken', COL.bik);
      if (saved.reason === 'invalid') return fail('pdicts.bik.err.successor.self', COL.successor);
      return CHANGED;
    }
    return { ok: true, record: recordOf(saved.record) };
  },
  async remove(tx, record) {
    const now = (await adminBikRecords(tx)).find((x) => x.bik === record.code);
    if (!now) return { ok: true };
    return (await adminBikDelete(tx, record.code, now.version)) ? { ok: true } : CHANGED;
  },
};
