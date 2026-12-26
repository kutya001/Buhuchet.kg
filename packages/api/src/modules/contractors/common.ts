import {
  activeReportTypes,
  contractorDictValues,
  contractorPlacesView,
  contractorGkedDicts,
  contractorScope,
  employeeActive,
  findContractorByInn,
  orgMenuSettings,
  orgUsage,
  phoneCodes,
  regimeWarningSubjects,
  singleTaxRateRows,
  type ContractorFields,
  type ContractorRecord,
  type Tx,
} from '@buhuchet/db';
import {
  bishkekDate,
  contractorFieldProblems,
  CONTRACTOR_MESSAGES,
  formatText,
  gkedCheck,
  gkedCheckTexts,
  gkedConfirmDialog,
  gkedSignature,
  hasPermission,
  phoneProblem,
  regimeWarning,
  innDuplicateMessage,
  innProblem,
  scopeOf,
  seatsOf,
  seatsShort,
  type AccessSubject,
  type IsoDate,
  type Seats,
  type ContractorGkedConfirmation,
  type GkedCheck,
  type GkedConfirmation,
  type GkedDicts,
  type GkedSubject,
  type Translate,
  isMineOf,
} from '@buhuchet/domain';
import { ApiError, type Contractor, type ContractorGkedNotes } from '@buhuchet/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { serverTexts } from '../l10n/texts';
import { socfundContext, socfundOut, socfundSubjectOf } from './socfund-view';

export const error = { 'application/json': { schema: ApiError } };

/** Сегодня по Бишкеку — от часов приложения (`clock`), а не базы: так это проверяется тестом. */
export const todayOf = (deps: ApiDeps) => bishkekDate(deps.clock.now());

/** Сотрудник, который действует: его права (общий слой уже проверил право метода). */
export function subjectOf(c: Context<AppEnv>): AccessSubject {
  return c.get('access')!.subject;
}

/**
 * Область «Свои контрагенты» группы «Контрагенты»: условие для запросов (вне области — «не найден»).
 */
export function scopeSqlOf(subject: AccessSubject): SQL | undefined {
  return contractorScope(ownEmployeeOf(subject));
}

/**
 * Видит ли сотрудник плату за обслуживание: включена функция «Плата за обслуживание» в учётной
 * политике и есть право «Видеть плату за обслуживание» (прототип: feat('fee') && can('fee')).
 */
export async function feeVisible(tx: Tx, orgId: string, subject: AccessSubject): Promise<boolean> {
  if (!hasPermission(subject, 'fee')) return false;
  const { features } = await orgMenuSettings(tx, orgId);
  return features.fee;
}

/** Тексты словаря с подстановками — для сверки с ГКЭД словами. */
export async function translateOf(deps: ApiDeps): Promise<Translate> {
  const t = await serverTexts(deps);
  return (key, params) => formatText(t(key), params);
}

/** Контрагент для сверки с ГКЭД. */
function subjectFor(
  fields: Pick<ContractorFields, 'gked' | 'gkedExtra' | 'regimeCode' | 'regime2Code'> & {
    benefits: readonly string[];
  },
  form: GkedSubject['form'],
): GkedSubject {
  return {
    gked: fields.gked,
    gkedExtra: fields.gkedExtra,
    form,
    regimes: [fields.regimeCode, fields.regime2Code].filter((r): r is string => !!r),
    benefits: fields.benefits,
  };
}

/** Сохранённое подтверждение для сверки: имя того, кто подтвердил, — для текста. */
const confirmationFor = (
  c: ContractorGkedConfirmation | null,
  by: string,
): GkedConfirmation | null => c && { sig: c.sig, by, at: c.at, ask: c.ask };

/** Сверка словами для ответа API. */
export function notesOf(
  check: GkedCheck,
  ok: boolean,
  t: Translate,
  /** Коды и названия ГКЭД контрагента — для окна подтверждения (только у сверки для формы). */
  gked?: { codes: readonly string[]; names: ReadonlyMap<string, string> },
): ContractorGkedNotes {
  const texts = gkedCheckTexts(check, t);
  const need = check.confirm[0];
  const confirmNeeded = !!need && !ok;
  return {
    ...texts,
    confirmNeeded,
    ask: need?.ask ?? '',
    confirm: confirmNeeded && gked ? gkedConfirmDialog(need, gked.codes, gked.names, t) : null,
  };
}

/** Сверка набранных значений с ГКЭД (форма до сохранения). */
export function checkSubject(
  dicts: GkedDicts,
  subject: GkedSubject,
  confirmation: GkedConfirmation | null,
  assigned: readonly string[] = [],
): { check: GkedCheck; ok: boolean } {
  const check = gkedCheck(subject, dicts, confirmation, assigned);
  const ok = !!confirmation && confirmation.sig === gkedSignature(subject, dicts.regimes);
  return { check, ok };
}

/** Почему режим применять нельзя (первая причина сверки с ГКЭД); null — можно. */
export const gkedBlockText = (check: GkedCheck, t: Translate): string | null =>
  check.block.length ? (gkedCheckTexts(check, t).block[0] ?? null) : null;

/** Поля карточки, по которым её сверяют с ГКЭД. */
export type GkedCheckFields = Pick<
  ContractorFields,
  'gked' | 'gkedExtra' | 'formCode' | 'regimeCode' | 'regime2Code'
> & {
  benefits: readonly { code: string }[];
  gkedConfirmation?: ContractorFields['gkedConfirmation'];
};

/**
 * Сверка карточек с ГКЭД: сама проверка, подтверждено ли право на режим и чем его подписать. Справочники
 * читаются один раз на весь список.
 */
export async function gkedChecker(tx: Tx, list: readonly GkedCheckFields[]) {
  const codes = (f: GkedCheckFields) => [f.gked, ...f.gkedExtra].filter((c): c is string => !!c);
  const values = await contractorDictValues(tx, {
    forms: [...new Set(list.map((f) => f.formCode))],
    regimes: [],
    benefits: [],
    bases: [],
    taxOffices: [],
    gked: [],
  });
  const dicts = await contractorGkedDicts(tx, [...new Set(list.flatMap(codes))]);
  return (fields: GkedCheckFields) => {
    const form = values.forms.get(fields.formCode);
    const subject = subjectFor(
      { ...fields, benefits: fields.benefits.map((b) => b.code) },
      form ? { code: fields.formCode, declarationFor: form.declarationFor } : null,
    );
    return {
      ...checkSubject(dicts, subject, confirmationFor(fields.gkedConfirmation ?? null, '')),
      sig: gkedSignature(subject, dicts.regimes),
    };
  };
}

export const gkedCheckOf = async (tx: Tx, fields: GkedCheckFields) =>
  (await gkedChecker(tx, [fields]))(fields);

/**
 * Карточка для ответа API: моменты — строкой ISO, ставка — только тому, кто видит плату за
 * обслуживание, сверка с ГКЭД и тариф Соцфонда словами по сохранённым значениям.
 */
/**
 * «Режим «…» не подходит импортёру …» у карточки (доработки 19.12.2026, П10; прототип v211 regWarn); null —
 * предупреждения нет.
 */
async function regimeWarningOf(
  tx: Tx,
  id: string,
  o: { t: Translate; today: IsoDate },
): Promise<string | null> {
  const [row] = await regimeWarningSubjects(tx, { scope: undefined, today: o.today, ids: [id] });
  if (!row) return null;
  return regimeWarning(row, await singleTaxRateRows(tx), o.t)?.text ?? null;
}

export async function contractorOut(
  tx: Tx,
  r: ContractorRecord,
  options: { fee: boolean; t: Translate; today: IsoDate },
): Promise<Contractor> {
  const [dicts, sf, types, places, regimeWarningText] = await Promise.all([
    contractorGkedDicts(
      tx,
      [r.gked?.code, ...r.gkedExtra.map((x) => x.code)].filter((c): c is string => !!c),
    ),
    socfundContext(tx, r.gked?.code ?? null, r.form.code),
    activeReportTypes(tx, r.id),
    contractorPlacesView(tx, r.id, options.today),
    regimeWarningOf(tx, r.id, options),
  ]);
  const subject = subjectFor(
    {
      gked: r.gked?.code ?? null,
      gkedExtra: r.gkedExtra.map((x) => x.code),
      regimeCode: r.regime?.code ?? null,
      regime2Code: r.regime2?.code ?? null,
      benefits: r.benefits.map((b) => b.code),
    },
    { code: r.form.code, declarationFor: r.form.declarationFor },
  );
  const confirmation = confirmationFor(r.gkedConfirmation, r.gkedConfirmation?.by ?? '');
  const { check, ok } = checkSubject(dicts, subject, confirmation);
  // Признаки и тариф Соцфонда уходят словами (`socfund`), а не полями записи.
  const { socfundFlags: _flags, socfundTariff: _tariff, ...rest } = r;
  return {
    ...rest,
    tariff: options.fee ? r.tariff : null,
    feeDay: options.fee ? r.feeDay : null,
    firstMonthMode: options.fee ? r.firstMonthMode : null,
    oneSum: options.fee ? r.oneSum : null,
    gkedConfirmation: r.gkedConfirmation && {
      by: r.gkedConfirmation.by,
      employeeId: r.gkedConfirmation.employeeId,
      at: r.gkedConfirmation.at,
      ask: r.gkedConfirmation.ask,
    },
    gkedNotes: notesOf(check, ok, options.t),
    regimeWarning: regimeWarningText,
    places: places.places,
    placeTypes: places.placeTypes,
    socfund: socfundOut(
      socfundSubjectOf(
        {
          kind: r.kind,
          bases: r.bases.map((b) => b.code),
          gked: r.gked?.code ?? null,
          benefits: r.benefits.map((b) => b.code),
          flags: r.socfundFlags,
        },
        { code: r.form.code, name: r.form.name },
        types,
      ),
      r.socfundTariff,
      sf.dict,
      options.t,
    ),
    audit: {
      createdAt: r.audit.createdAt.toISOString(),
      createdBy: r.audit.createdBy,
      updatedAt: r.audit.updatedAt.toISOString(),
      updatedBy: r.audit.updatedBy,
    },
  };
}

/** Поле, которое было у контрагента до правки (неизменённое значение может быть уже отключено). */
export interface ContractorBefore {
  id: string;
  fields: ContractorFields;
}

/** Код есть в справочнике и, если он новый у контрагента, действует; иначе — отказ 400 у поля. */
function checkValue(
  field: string,
  code: string | null,
  values: Map<string, boolean>,
  before: readonly (string | null)[],
): void {
  if (code === null) return;
  const active = values.get(code);
  if (active === undefined) apiFail(400, 'validation_failed', 'Нет такого значения', { field });
  if (!active && !before.includes(code)) {
    apiFail(400, 'value_inactive', CONTRACTOR_MESSAGES.value_inactive, { field });
  }
}

/**
 * Проверки сохранения контрагента — общие для создания и «Изменить» (ТЗ «Регистрация контрагентов»,
 * «Обязательные поля», «Необязательные поля»; прототип addCpDlg и editCpDlg): ИНН (формат и дубль по
 * всей организации, включая архив), телефон по справочнику кодов, поля, значения справочников (новое
 * значение — только действующее), основной и дополнительные ГКЭД — только подклассы, сверка с ГКЭД
 * (запрет режима — отказ, вопрос о праве на режим — отказ без «Подтверждаю»). Возвращает подтверждение,
 * которое нужно сохранить у контрагента.
 */
export async function checkContractor(
  tx: Tx,
  fields: ContractorFields,
  options: {
    before: ContractorBefore | null;
    gkedConfirm: boolean;
    employeeId: string;
    /** Область «Свои контрагенты»: сотрудник, иначе null — вся организация. */
    ownEmployeeId: string | null;
    today: string;
    t: Translate;
  },
): Promise<ContractorGkedConfirmation | null> {
  const { before } = options;
  const inn = innProblem(fields.inn);
  if (inn) apiFail(400, inn, CONTRACTOR_MESSAGES[inn], { field: 'inn' });
  const phone = phoneProblem(fields.phone, await phoneCodes(tx));
  if (phone) apiFail(400, 'invalid_phone', phone, { field: 'phone' });
  const [problem] = contractorFieldProblems(fields);
  if (problem?.problem === 'gked_required' && before) {
    // У созданного без ГКЭД — свой текст (прототип editCpDlg).
    apiFail(400, 'gked_required', options.t('err.gked_required.edit'), {
      field: 'gked',
      variant: 'edit',
    });
  }
  if (problem) {
    apiFail(400, problem.problem, CONTRACTOR_MESSAGES[problem.problem], { field: problem.field });
  }

  const codes = [fields.gked, ...fields.gkedExtra].filter((c): c is string => !!c);
  const values = await contractorDictValues(tx, {
    forms: [fields.formCode],
    regimes: [fields.regimeCode, fields.regime2Code].filter((c): c is string => !!c),
    benefits: fields.benefits.map((b) => b.code),
    bases: fields.bases,
    taxOffices: fields.taxOfficeCode ? [fields.taxOfficeCode] : [],
    gked: codes,
  });
  const was = before?.fields;
  const form = values.forms.get(fields.formCode);
  checkValue(
    'formCode',
    fields.formCode,
    new Map([...values.forms].map(([k, v]) => [k, v.active])),
    [was?.formCode ?? null],
  );
  const regimesBefore = [was?.regimeCode ?? null, was?.regime2Code ?? null];
  checkValue('regimeCode', fields.regimeCode, values.regimes, regimesBefore);
  checkValue('regime2Code', fields.regime2Code, values.regimes, regimesBefore);
  checkValue('taxOfficeCode', fields.taxOfficeCode, values.taxOffices, [
    was?.taxOfficeCode ?? null,
  ]);
  const benefitsBefore = was?.benefits.map((b) => b.code) ?? [];
  for (const b of fields.benefits) checkValue('benefits', b.code, values.benefits, benefitsBefore);
  for (const code of fields.bases) checkValue('bases', code, values.bases, was?.bases ?? []);
  const gkedBefore = [was?.gked ?? null, ...(was?.gkedExtra ?? [])];
  for (const [field, code] of [
    ['gked', fields.gked],
    ...fields.gkedExtra.map((c) => ['gkedExtra', c] as const),
  ] as const) {
    if (!code) continue;
    const node = values.gked.get(code);
    if (!node) apiFail(400, 'validation_failed', 'Нет такого кода ГКЭД', { field });
    if (node.level !== 'subclass') {
      apiFail(400, 'gked_not_subclass', CONTRACTOR_MESSAGES.gked_not_subclass, { field });
    }
    if (!node.active && !gkedBefore.includes(code)) {
      apiFail(400, 'gked_inactive', CONTRACTOR_MESSAGES.gked_inactive, { field });
    }
  }

  const duplicate = await findContractorByInn(tx, fields.inn, before?.id);
  if (duplicate) duplicateFail(duplicate, before ? 'edit' : 'create', options.ownEmployeeId);

  const dicts = await contractorGkedDicts(tx, codes);
  const subject = subjectFor(
    { ...fields, benefits: fields.benefits.map((b) => b.code) },
    form ? { code: fields.formCode, declarationFor: form.declarationFor } : null,
  );
  const stored = was?.gkedConfirmation ?? null;
  const { check, ok } = checkSubject(dicts, subject, confirmationFor(stored, ''));
  if (check.block.length) {
    const texts = gkedCheckTexts(check, options.t);
    apiFail(400, 'gked_blocked', options.t('err.gked_blocked'), {
      field: 'regimeCode',
      notes: texts.block,
    });
  }
  if (!check.confirm.length) return null;
  if (ok) return stored;
  const ask = check.confirm[0]!.ask;
  if (!options.gkedConfirm) {
    const notes = notesOf(check, false, options.t);
    apiFail(400, 'gked_confirm_required', options.t('err.gked_confirm_required'), {
      field: 'regimeCode',
      ask,
      notes: notes.regime,
    });
  }
  return {
    sig: gkedSignature(subject, dicts.regimes),
    employeeId: options.employeeId,
    at: options.today,
    ask,
  };
}

/**
 * Отказ «Такой ИНН уже есть» (ТЗ: дубль называет найденного, в том числе в архиве). Номер найденного —
 * только если он в области сотрудника: открыть контрагента вне области сотрудник всё равно не может.
 */
export function duplicateFail(
  found: { id: string; name: string; archived: boolean; responsibleEmployeeId: string | null },
  mode: 'create' | 'edit',
  ownEmployeeId: string | null,
): never {
  const visible = ownEmployeeId === null || found.responsibleEmployeeId === ownEmployeeId;
  apiFail(409, 'inn_duplicate', innDuplicateMessage(found, mode), {
    field: 'inn',
    ...(visible ? { id: found.id } : {}),
    name: found.name,
    archived: found.archived,
    ...(found.archived ? { variant: mode === 'edit' ? 'archived_edit' : 'archived' } : {}),
  });
}

/** Сотрудник области «Свои контрагенты» или null — вся организация. */
export const ownEmployeeOf = (subject: AccessSubject): string | null =>
  scopeOf(subject, 'cps') === 'own' ? subject.employeeId : null;

/** Контрагент ответственного `responsibleId` — в области сотрудника (вместе с замещением, версия 223, П4). */
export const ownsContractor = (subject: AccessSubject, responsibleId: string | null): boolean =>
  ownEmployeeOf(subject) === null || isMineOf(subject, responsibleId);

/** Ответственный — сотрудник организации и не заблокирован. */
export async function checkResponsible(tx: Tx, employeeId: string): Promise<void> {
  const active = await employeeActive(tx, employeeId);
  if (active === null) {
    apiFail(400, 'validation_failed', 'Нет такого сотрудника', { field: 'responsibleEmployeeId' });
  }
  if (!active) {
    apiFail(400, 'responsible_inactive', CONTRACTOR_MESSAGES.responsible_inactive, {
      field: 'responsibleEmployeeId',
    });
  }
}

/**
 * Места в пакете организации контекста (доработки 20.11.2026, блок 3, пункт 1): под замком
 * организации до конца транзакции — два сохранения сразу не займут одно последнее место. Звать до
 * вставки или возврата контрагента, в той же транзакции.
 */
export async function lockedSeats(tx: Tx, today: IsoDate): Promise<Seats | null> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('seats:' || app.current_org_id()::text, 0))`,
  );
  return currentSeats(tx, today);
}

/** Места в пакете сейчас — для показа (предпросмотр загрузки, окно до формы), без замка. */
export async function currentSeats(tx: Tx, today: IsoDate): Promise<Seats | null> {
  return seatsOf(await orgUsage(tx, today, { bytes: false }));
}

/**
 * Хватает ли мест на `need` новых активных контрагентов; нет — 409 `no_seats` с числами и тем, владелец
 * ли спрашивает: у владельца окно с «Расширить пакет», у сотрудника — «Обратитесь к владельцу
 * организации» (прототип seatOk, seatDlg).
 */
export async function requireSeats(
  tx: Tx,
  today: IsoDate,
  need: number,
  subject: AccessSubject,
  t: Translate,
): Promise<void> {
  const seats = await lockedSeats(tx, today);
  if (!seats || !seatsShort(seats, need)) return;
  apiFail(409, 'no_seats', t('err.no_seats', { used: seats.used, limit: seats.limit }), {
    used: seats.used,
    limit: seats.limit,
    free: seats.free,
    need,
    owner: subject.isOwner,
  });
}
