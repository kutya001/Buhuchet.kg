import {
  type BikEntry,
  type BikValue,
  type HistoryChange,
  type HistoryValue,
} from '@buhuchet/domain';
import { asc, eq, sql } from 'drizzle-orm';
import type { Tx } from '../client';
import { checkViolation, foreignKeyViolation, uniqueViolation } from '../errors';
import { writePlatformHistory } from '../platform-history';
import { bikCodes } from '../schema';

/*
 * Админка → «Справочники платформы» → «БИК банков» (доработки 19.12.2026, ТЗ «Доработки 19.12.2026: …»,
 * П5; прототип v107–v108 admin/platform-dicts-bik.js: renderBik, bikDlg). Роль приложения справочник только
 * читает; пишет `app.admin_bik_save` (0203) в `withUserContext` администратора платформы. Удалить БИК нельзя —
 * только «Закрыт»; `app.admin_bik_delete` (0204) зовёт только откат загрузки, которая БИК добавила. История —
 * раздел `bik`: `bik:<БИК>` в `platform_audit_log`.
 */

/** Запись вкладки: поля справочника, пояснение и версия. */
export interface AdminBikRecord extends BikEntry {
  note: string;
  version: number;
}

const fields = {
  bik: bikCodes.bik,
  swift: bikCodes.swift,
  kind: bikCodes.kind,
  name: bikCodes.name,
  address: bikCodes.address,
  status: bikCodes.status,
  successor: bikCodes.successor,
  bankCode: bikCodes.bankCode,
  note: bikCodes.note,
  version: bikCodes.version,
};

/** Все записи по БИК, как список прототипа (`sort: bik`). */
export async function adminBikRecords(tx: Tx): Promise<AdminBikRecord[]> {
  return tx.select(fields).from(bikCodes).orderBy(asc(bikCodes.bik));
}

async function recordOf(tx: Tx, bik: string): Promise<AdminBikRecord | undefined> {
  const [r] = await tx.select(fields).from(bikCodes).where(eq(bikCodes.bik, bik));
  return r;
}

/**
 * «В реквизитах» (прототип `bikUsed`): сколько счетов организаций с этим БИК — только числа, по всем
 * организациям (`app.admin_bik_used_counts`, не администратору — пусто).
 */
export async function adminBikUsed(tx: Tx, bik?: string): Promise<Map<string, number>> {
  const rows = await tx.execute<{ bik: string; n: number }>(
    sql`select bik, n from app.admin_bik_used_counts(${bik ?? null}::text)`,
  );
  return new Map(rows.map((r) => [r.bik, Number(r.n)]));
}

/** Поля для истории и сравнения: то, что меняет окно БИК и строка загрузки. */
export const BIK_HISTORY_FIELDS = [
  'swift',
  'kind',
  'name',
  'address',
  'status',
  'successor',
  'bankCode',
  'note',
] as const;
type BikField = (typeof BIK_HISTORY_FIELDS)[number];

const plain = (x: Pick<AdminBikRecord, BikField>): Record<BikField, string> => ({
  swift: x.swift,
  kind: x.kind,
  name: x.name,
  address: x.address,
  status: x.status,
  successor: x.successor ?? '',
  bankCode: x.bankCode ?? '',
  note: x.note,
});

const row = (v: BikValue) => ({
  swift: v.swift.trim().toUpperCase(),
  kind: v.kind,
  name: v.name.trim(),
  address: v.address.trim(),
  status: v.status,
  successor: v.successor.trim(),
  bankCode: v.bankCode,
  note: v.note.trim(),
});

export type BikSaveResult =
  | { ok: true; record: AdminBikRecord; changed: boolean }
  | { ok: false; reason: 'changed' | 'taken' | 'bank' | 'invalid' };

/**
 * Сохранить БИК (прототип bikDlg «Сохранить», «Закрыть БИК», «Сделать активным», строка загрузки):
 * новый — `version` null (БИК уже есть — `taken`), правка — по версии (устарела — `changed`). Без изменений
 * ничего не пишет (`changed: false`, прототип «Изменений нет»). Банк не из провайдеров — `bank`; проверка
 * базы (формат, преемник — сам БИК) — `invalid`. Поля проверяет вызывающий (`bikProblems`).
 */
export async function adminBikSave(
  tx: Tx,
  value: BikValue,
  version: number | null,
): Promise<BikSaveResult> {
  const before = version === null ? undefined : await recordOf(tx, value.bik);
  if (version !== null && (!before || before.version !== version)) {
    return { ok: false, reason: 'changed' };
  }
  const next = row(value);
  if (before) {
    const was = plain(before);
    if (BIK_HISTORY_FIELDS.every((f) => was[f] === next[f])) {
      return { ok: true, record: before, changed: false };
    }
  }
  let saved: number | null;
  try {
    saved = await tx.transaction(async (sp) => {
      const [r] = await sp.execute<{ version: number | null }>(
        sql`select app.admin_bik_save(${value.bik}, ${JSON.stringify(next)}::jsonb, ${version}::int) as version`,
      );
      return r?.version ?? null;
    });
  } catch (err) {
    if (version === null && uniqueViolation(err) !== null) return { ok: false, reason: 'taken' };
    if (foreignKeyViolation(err) !== null) return { ok: false, reason: 'bank' };
    if (checkViolation(err) !== null) return { ok: false, reason: 'invalid' };
    throw err;
  }
  if (saved === null) return { ok: false, reason: 'changed' };
  const after = await recordOf(tx, value.bik);
  if (!after) return { ok: false, reason: 'changed' };
  await writePlatformHistory(tx, {
    entity: 'platform_dict',
    entityId: `bik:${after.bik}`,
    action: before ? 'update' : 'create',
    changes: before ? bikChanges(before, after) : [{ field: 'name', to: after.name }],
  });
  return { ok: true, record: after, changed: true };
}

/** Изменённые поля «было → стало» (прототип pdLog: «изменены поля: …», статус — «было» → «стало»). */
function bikChanges(before: AdminBikRecord, after: AdminBikRecord): HistoryChange[] {
  const a = plain(before);
  const b = plain(after);
  return BIK_HISTORY_FIELDS.filter((f) => a[f] !== b[f]).map((f) => ({
    field: f,
    from: a[f] as HistoryValue,
    to: b[f] as HistoryValue,
  }));
}

/** Откат загрузки: убрать добавленный ею БИК по версии (прототип — строка уходит из списка). */
export async function adminBikDelete(tx: Tx, bik: string, version: number): Promise<boolean> {
  const before = await recordOf(tx, bik);
  if (!before || before.version !== version) return false;
  const [r] = await tx.execute<{ deleted: boolean | null }>(
    sql`select app.admin_bik_delete(${bik}, ${version}::int) as deleted`,
  );
  if (r?.deleted !== true) return false;
  await writePlatformHistory(tx, {
    entity: 'platform_dict',
    entityId: `bik:${bik}`,
    action: 'delete',
    changes: [{ field: 'name', from: before.name }],
  });
  return true;
}
