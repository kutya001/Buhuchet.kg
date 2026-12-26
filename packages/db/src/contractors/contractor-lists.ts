import {
  CONTACTS_MAX,
  CONTRACT_SOON_DAYS,
  CONTRACTS_MAX,
  RecordChangedError,
  RecordNotFoundError,
  type ContactFields,
  type ContractFields,
  type IsoDate,
} from '@buhuchet/domain';
import { and, asc, desc, eq, isNotNull, ne, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../client';
import { writeHistory } from '../history';
import { contractorContacts, contractorContracts, contractors, employees, files } from '../schema';
import { dateLiteral } from '../sql-text';

/*
 * Контакты и договоры контрагента списком (доработки 26.12.2026, П10; прототип modules/cp-lists.js). Порядок
 * записи: сначала список, потом столбцы `contractors` — зеркало основного контакта и действующего договора
 * (триггер `app.contractor_lists_sync` видит то же значение и ничего не делает). Строку контрагента
 * вызывающий уже заблокировал и проверил на область (`lockContractor`), поэтому две правки списка идут по
 * очереди.
 */

export type ContactRow = typeof contractorContacts.$inferSelect;
export type ContractRow = typeof contractorContracts.$inferSelect & { fileName: string | null };

/** Списки карточки: основной и действующий — первыми (прототип `cplHtml`). */
export async function contractorLists(
  tx: Tx,
  contractorId: string,
): Promise<{ contacts: ContactRow[]; contracts: ContractRow[] }> {
  const [contacts, contracts] = await Promise.all([
    tx
      .select()
      .from(contractorContacts)
      .where(eq(contractorContacts.contractorId, contractorId))
      .orderBy(
        desc(contractorContacts.isMain),
        asc(contractorContacts.createdAt),
        asc(contractorContacts.id),
      ),
    tx
      .select({ row: contractorContracts, fileName: files.name })
      .from(contractorContracts)
      .leftJoin(
        files,
        and(
          eq(files.id, contractorContracts.fileId),
          eq(files.state, 'ready'),
          eq(files.contractorId, contractorContracts.contractorId),
        ),
      )
      .where(eq(contractorContracts.contractorId, contractorId))
      .orderBy(
        desc(contractorContracts.isCurrent),
        sql`${contractorContracts.signedOn} desc nulls last`,
        desc(contractorContracts.createdAt),
        asc(contractorContracts.id),
      ),
  ]);
  return { contacts, contracts: contracts.map((x) => ({ ...x.row, fileName: x.fileName })) };
}

const bump = <T extends { version: unknown }>(version: T['version']) => ({
  version: sql`${version} + 1`,
  updatedAt: sql`now()`,
  updatedBy: sql`app.current_user_id()`,
});

/** Зеркало в карточке: основной контакт и действующий договор; у карточки новая версия и «изменён». */
async function mirror(tx: Tx, contractorId: string, reason: string): Promise<void> {
  const [main] = await tx
    .select({ name: contractorContacts.name, phone: contractorContacts.phone })
    .from(contractorContacts)
    .where(and(eq(contractorContacts.contractorId, contractorId), contractorContacts.isMain));
  const [current] = await tx
    .select({ no: contractorContracts.no, signedOn: contractorContracts.signedOn })
    .from(contractorContracts)
    .where(and(eq(contractorContracts.contractorId, contractorId), contractorContracts.isCurrent));
  await tx
    .update(contractors)
    .set({
      contact: main?.name ?? '',
      phone: main?.phone ?? '',
      contractNo: current?.no ?? '',
      contractDate: current?.signedOn ?? null,
      ...bump(contractors.version),
    })
    .where(eq(contractors.id, contractorId));
  await writeHistory(tx, {
    entity: 'contractor',
    entityId: contractorId,
    action: 'update',
    contractorId,
    reason,
  });
}

/** Строка списка этого контрагента той версии, которую видел пользователь. */
function checked<T extends { id: string; version: number }>(
  rows: readonly T[],
  what: 'contractor_contact' | 'contractor_contract',
  id: string,
  version: number,
): T {
  const row = rows.find((x) => x.id === id);
  if (!row) throw new RecordNotFoundError(what, id);
  if (row.version !== version) throw new RecordChangedError(what, id, row.version);
  return row;
}

/** Лишняя строка списка: больше 10 контактов или 20 договоров. */
export class ContractorListFullError extends Error {
  constructor(readonly max: number) {
    super(`В списке уже ${max}`);
  }
}

export interface ContactTexts {
  /** Запись истории: было (null — новый), стало, стал ли он основным этой правкой. */
  saved: (
    was: ContactRow | null,
    now: ContactFields & { main: boolean },
    newMain: boolean,
  ) => string;
  /** «Сделать основным»: прежний основной (null — его не было) и новый. */
  main: (was: ContactRow | null, now: ContactFields) => string;
  deleted: (was: ContactRow) => string;
}

/**
 * Новый контакт (`id` = null) или правка. Первый контакт всегда основной; снять отметку с основного
 * нельзя — её переносят на другой. Ничего не изменилось — ни записи, ни истории.
 */
export async function saveContact(
  tx: Tx,
  o: {
    orgId: string;
    contractorId: string;
    id: string | null;
    version: number;
    value: ContactFields & { main: boolean };
    texts: ContactTexts;
  },
): Promise<{ changed: boolean }> {
  const { contacts } = await contractorLists(tx, o.contractorId);
  const before = o.id ? checked(contacts, 'contractor_contact', o.id, o.version) : null;
  if (!before && contacts.length >= CONTACTS_MAX) throw new ContractorListFullError(CONTACTS_MAX);
  const main = o.value.main || before?.isMain === true || !contacts.some((x) => x.isMain);
  const { name, title, phone, email } = o.value;
  const newMain = main && !before?.isMain;
  const same =
    !!before &&
    before.name === name &&
    before.title === title &&
    before.phone === phone &&
    before.email === email;
  if (same && !newMain) return { changed: false };
  if (newMain) {
    await tx
      .update(contractorContacts)
      .set({ isMain: false, ...bump(contractorContacts.version) })
      .where(and(eq(contractorContacts.contractorId, o.contractorId), contractorContacts.isMain));
  }
  if (before) {
    await tx
      .update(contractorContacts)
      .set({ name, title, phone, email, isMain: main, ...bump(contractorContacts.version) })
      .where(eq(contractorContacts.id, before.id));
  } else {
    await tx.insert(contractorContacts).values({
      orgId: o.orgId,
      contractorId: o.contractorId,
      name,
      title,
      phone,
      email,
      isMain: main,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    });
  }
  await mirror(
    tx,
    o.contractorId,
    same
      ? o.texts.main(contacts.find((x) => x.isMain) ?? null, o.value)
      : o.texts.saved(before, { ...o.value, main }, newMain),
  );
  return { changed: true };
}

/** Удалить контакт; основной — только когда он единственный (`main` — отказ). */
export async function deleteContact(
  tx: Tx,
  o: { contractorId: string; id: string; version: number; texts: ContactTexts },
): Promise<'done' | 'main'> {
  const { contacts } = await contractorLists(tx, o.contractorId);
  const row = checked(contacts, 'contractor_contact', o.id, o.version);
  if (row.isMain && contacts.length > 1) return 'main';
  await tx.delete(contractorContacts).where(eq(contractorContacts.id, row.id));
  await mirror(tx, o.contractorId, o.texts.deleted(row));
  return 'done';
}

export interface ContractTexts {
  /** Запись истории: было (null — новый), стало, у нового — прежний действующий, если отметка ушла с него. */
  saved: (
    was: ContractRow | null,
    now: ContractFields & { current: boolean },
    replaced: ContractRow | null,
  ) => string;
  /** «Сделать действующим»: прежний (null — его не было) и новый. */
  current: (was: ContractRow | null, now: ContractFields) => string;
  deleted: (was: ContractRow) => string;
}

/**
 * Новый договор или правка: новый действующий снимает отметку с прежнего, прежний остаётся в списке.
 * `fileId` не передан — файл прежний; что файл — этого контрагента, проверяет вызывающий.
 */
export async function saveContract(
  tx: Tx,
  o: {
    orgId: string;
    contractorId: string;
    id: string | null;
    version: number;
    value: ContractFields & { current: boolean };
    fileId?: string | null;
    texts: ContractTexts;
  },
): Promise<{ changed: boolean }> {
  const { contracts } = await contractorLists(tx, o.contractorId);
  const before = o.id ? checked(contracts, 'contractor_contract', o.id, o.version) : null;
  if (!before && contracts.length >= CONTRACTS_MAX)
    throw new ContractorListFullError(CONTRACTS_MAX);
  const { no, signedOn, endsOn, current } = o.value;
  const fileId = o.fileId === undefined ? (before?.fileId ?? null) : o.fileId;
  const same =
    !!before &&
    before.no === no &&
    before.signedOn === signedOn &&
    before.endsOn === endsOn &&
    before.fileId === fileId;
  if (same && before.isCurrent === current) return { changed: false };
  const replaced = (current && contracts.find((x) => x.isCurrent && x.id !== before?.id)) || null;
  if (replaced) {
    await tx
      .update(contractorContracts)
      .set({ isCurrent: false, ...bump(contractorContracts.version) })
      .where(eq(contractorContracts.id, replaced.id));
  }
  if (before) {
    await tx
      .update(contractorContracts)
      .set({
        no,
        signedOn,
        endsOn,
        fileId,
        isCurrent: current,
        ...bump(contractorContracts.version),
      })
      .where(eq(contractorContracts.id, before.id));
  } else {
    await tx.insert(contractorContracts).values({
      orgId: o.orgId,
      contractorId: o.contractorId,
      no,
      signedOn,
      endsOn,
      fileId,
      isCurrent: current,
      createdBy: sql`app.current_user_id()`,
      updatedBy: sql`app.current_user_id()`,
    });
  }
  await mirror(
    tx,
    o.contractorId,
    same && current
      ? o.texts.current(replaced, o.value)
      : o.texts.saved(before, o.value, before ? null : replaced),
  );
  return { changed: true };
}

/** Удалить договор: файл остаётся в «Файлах» контрагента. */
export async function deleteContract(
  tx: Tx,
  o: { contractorId: string; id: string; version: number; texts: ContractTexts },
): Promise<void> {
  const { contracts } = await contractorLists(tx, o.contractorId);
  const row = checked(contracts, 'contractor_contract', o.id, o.version);
  await tx.delete(contractorContracts).where(eq(contractorContracts.id, row.id));
  await mirror(tx, o.contractorId, o.texts.deleted(row));
}

/** Готовый файл этого контрагента: только его можно указать файлом договора. */
export async function isContractorFile(
  tx: Tx,
  contractorId: string,
  fileId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: files.id })
    .from(files)
    .where(
      and(eq(files.id, fileId), eq(files.contractorId, contractorId), eq(files.state, 'ready')),
    );
  return !!row;
}

/** «Договор до»: срок действующего договора контрагента — столбец списка. */
export const CONTRACT_ENDS = sql<IsoDate | null>`(select ${contractorContracts.endsOn} from ${contractorContracts} where ${contractorContracts.contractorId} = ${contractors.id} and ${contractorContracts.isCurrent})`;

/** Действующий договор заканчивается не позже чем через 30 дней или уже закончился; в архиве — нет. */
export const contractEndsSoon = (today: IsoDate): SQL<boolean> =>
  sql<boolean>`(${contractors.serviceStatus} <> 'archived' and coalesce(${CONTRACT_ENDS} <= ${dateLiteral(today)} + ${sql.raw(String(CONTRACT_SOON_DAYS))}, false))`;

/** Почта основного контакта — столбец списка. */
export const CONTACT_EMAIL = sql<string>`coalesce((select ${contractorContacts.email} from ${contractorContacts} where ${contractorContacts.contractorId} = ${contractors.id} and ${contractorContacts.isMain}), '')`;

/** Все телефоны контрагента одной строкой: поиск находит по любому. */
export const ALL_PHONES = sql<string>`coalesce((select string_agg(${contractorContacts.phone}, ' ') from ${contractorContacts} where ${contractorContacts.contractorId} = ${contractors.id}), ${contractors.phone})`;

/** Действующие договоры со сроком в ближайшие 30 дней — для напоминания ответственному. */
export async function endingContracts(tx: Tx, today: IsoDate) {
  return tx
    .select({
      id: contractorContracts.id,
      no: contractorContracts.no,
      signedOn: contractorContracts.signedOn,
      endsOn: sql<IsoDate>`${contractorContracts.endsOn}`,
      contractorId: contractors.id,
      contractor: contractors.name,
      responsibleId: sql<string>`${contractors.responsibleEmployeeId}`,
    })
    .from(contractorContracts)
    .innerJoin(contractors, eq(contractors.id, contractorContracts.contractorId))
    .innerJoin(employees, eq(employees.id, contractors.responsibleEmployeeId))
    .where(
      and(
        contractorContracts.isCurrent,
        isNotNull(contractorContracts.endsOn),
        sql`${contractorContracts.endsOn} between ${today}::date and ${today}::date + ${sql.raw(String(CONTRACT_SOON_DAYS))}`,
        ne(contractors.serviceStatus, 'archived'),
      ),
    )
    .orderBy(asc(contractors.name), asc(contractorContracts.id));
}
