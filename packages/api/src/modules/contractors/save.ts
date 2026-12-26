import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import {
  decidePlanned,
  flushInfoLog,
  infoNote,
  infoOf,
  plannedChanges,
  setInfoMonth,
  activeReportTypes,
  attachRegdocs,
  contractorUsage,
  createContractor,
  deleteContractor,
  deleteContractorFiles,
  findContractorByInn,
  getContractor,
  lockContractor,
  placesOf,
  orgMenuSettings,
  pendingRegdocs,
  readContractorFields,
  startDateFacts,
  syncServiceStatuses,
  uniqueViolation,
  updateContractor,
  withOfficeBenefits,
  withOrgContext,
  writeContractorNotes,
  type ContractorFields,
  type Tx,
} from '@buhuchet/db';
import {
  CONTRACTOR_INFO_FIELDS,
  infoDiff,
  monthOf,
  sinceMode,
  CONTRACTOR_DELETE_MESSAGES,
  CONTRACTOR_MESSAGES,
  contractorDeleteRefusal,
  DEFAULT_FEE_DAY,
  formatDateRu,
  hasPermission,
  monthLabel,
  RD_MAX_BYTES,
  startDateProblem,
  placeClosed,
  type AccessSubject,
  type IsoDate,
  type Translate,
  isMineOf,
} from '@buhuchet/domain';
import {
  type AiLineRef,
  ContractorCreated,
  ContractorSaved,
  CreateContractorRequest,
  UpdateContractorRequest,
  Uuid,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail, versionedSaveResponses } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { dropObjects } from '../files/files';
import { serverTexts } from '../l10n/texts';
import { assignmentTexts, ownReportsEmployeeOf } from '../reports/common';
import { linkAppealContractor } from '../site/appeals';
import { notFound } from './card';
import {
  checkContractor,
  checkResponsible,
  requireSeats,
  contractorOut,
  duplicateFail,
  error,
  feeVisible,
  ownEmployeeOf,
  scopeSqlOf,
  subjectOf,
  todayOf,
  translateOf,
} from './common';
import { finishRereg, openRereg, sendMoved, type OpenRereg } from './rereg';
import { checkSince, pastNote, planInfo, sinceSaved } from './info-changes';
import { createNewReports, planNewReports } from './new-reports';
import { serviceTextsOf } from './service';
import {
  requireSocfundConfirm,
  requireSocfundReason,
  socfundContext,
  socfundInputOf,
  socfundPatch,
  socfundSubjectOf,
  withSocfundStatus,
} from './socfund-view';

const forbidden = (message: string) => apiFail(403, 'forbidden', message);

/**
 * Ответ с карточкой после сохранения: контрагент читается заново, без области (его только что
 * сохранили); `notices` — уведомления «Отмечен статус «…» по УГНС», `redued` — у скольких несданных
 * отчётов статусы изменили срок.
 */
export async function savedOut(
  tx: Tx,
  id: string,
  options: {
    orgId: string;
    subject: AccessSubject;
    today: string;
    t: Translate;
    notices: string[];
    redued?: number;
  },
): Promise<ContractorSaved> {
  const r = await getContractor(tx, id, { scope: undefined, today: options.today });
  return {
    ...(await contractorOut(tx, r!, {
      fee: await feeVisible(tx, options.orgId, options.subject),
      t: options.t,
      today: options.today,
    })),
    notices: options.notices,
    redued: options.redued ?? 0,
    since: null,
  };
}

/**
 * Статусы «Ставится по УГНС» при выборе или смене УГНС (прототип ugApply). `chosen` — льготы и статусы
 * пришли в запросе: их выбрали в форме, где статусы по УГНС ставятся и снимаются сами и снятый вручную
 * не возвращается; без них (карточка, загрузка) статусы по УГНС ставит и снимает сервер.
 */
export const officeBenefitsOf = (
  tx: Tx,
  benefits: ContractorFields['benefits'],
  offices: { from: string | null; to: string | null },
  t: Translate,
  chosen?: ContractorFields['benefits'],
) =>
  withOfficeBenefits(
    tx,
    benefits,
    offices,
    { marked: t('cp.notice.ugns_marked'), dropped: t('cp.notice.ugns_dropped') },
    chosen,
  );

/** Причины пересчёта сроков несданных отчётов при смене статусов контрагента (прототип cpRedue). */
export const redueTexts = (t: Translate) => ({
  byStatus: t('report.reason.due_status'),
  byCatalog: t('report.reason.due_catalog'),
  byCatalogDropped: t('report.reason.due_catalog_dropped'),
});

/**
 * Форма заполнена из строки предложения ИИ (доработки 25.12.2026, П15): до записи строка проверяется и
 * занимается, после — закрывается как принятая. Сам обработчик — `ai/cps/form-line.ts`: его передаёт модуль,
 * потому что виды предложений ИИ сами зовут этот файл.
 */
export type AiFormLine = (
  c: Context<AppEnv>,
  ref: AiLineRef,
) => Promise<(tx: Tx) => Promise<(created: ContractorCreated) => Promise<void>>>;

/** Кто и когда сохраняет контрагента: у метода API — из запроса, у предложения ИИ — тот, кто нажал «Принять». */
export interface ContractorWriter {
  orgId: string;
  userId: string;
  subject: AccessSubject;
  today: string;
  now: Date;
  t: Translate;
  texts: Awaited<ReturnType<typeof serverTexts>>;
}

export async function contractorWriter(
  deps: ApiDeps,
  who: { orgId: string; userId?: string | null; subject: AccessSubject },
): Promise<ContractorWriter> {
  return {
    orgId: who.orgId,
    userId: who.userId!,
    subject: who.subject,
    today: todayOf(deps),
    now: deps.clock.now(),
    t: await translateOf(deps),
    texts: await serverTexts(deps),
  };
}

/** Первое число месяца даты: с него действует первая ставка обслуживания (прототип: start.slice(0, 7)). */
const firstOf = (date: string) => `${date.slice(0, 7)}-01`;

export const createContractorRoute = createRoute({
  method: 'post',
  path: '/contractors',
  tags: ['contractors'],
  summary: 'Новый контрагент',
  middleware: [requirePermission('cpView'), requirePermission('createCp')] as const,
  request: {
    body: { required: true, content: { 'application/json': { schema: CreateContractorRequest } } },
  },
  responses: {
    201: {
      description:
        'Контрагент создан одним целым (с первой ставкой обслуживания, отчётами и историей); сколько отчётов создано',
      content: { 'application/json': { schema: ContractorCreated } },
    },
    400: {
      description:
        'Неверные данные: ИНН, телефон, поля, отключённые значения справочников, ГКЭД не подкласс, запрет режима по ГКЭД, нужен ответ на вопрос о праве на режим, нет ни одного отчёта, отчёт не подходит к режиму или неверная ставка',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: {
      description:
        'Нет права «Создавать и изменять контрагентов» или стоимость, день оплаты, первый неполный месяц без права «Видеть плату за обслуживание»',
      content: error,
    },
    409: {
      description:
        'Такой ИНН уже есть в организации (и в архиве); вид отчёта не подключён или отключён; в пакете нет свободных мест (`no_seats`)',
      content: error,
    },
  },
});

/**
 * «Обязательно требовать прикрепления при поступлении» и «… файл при оплате налога» формы создания
 * (прототип addCpDlg `nc-needf`, v194 `nc-needpf`): галочки есть у постоянного при «Учёте оплаты
 * налогов», вторая — ещё при «Файлах в карточках»; без них — не ставятся, как в прототипе.
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-146
async function createNeedFiles(
  tx: Parameters<typeof orgMenuSettings>[0],
  orgId: string,
  body: { kind: 'regular' | 'oneoff'; needReceiptFile: boolean; needPayFile: boolean },
): Promise<{ needReceiptFile: boolean; needPayFile: boolean }> {
  const { features } = await orgMenuSettings(tx, orgId);
  const on = body.kind === 'regular' && features.taxpay;
  return {
    needReceiptFile: on && body.needReceiptFile,
    needPayFile: on && features.files && body.needPayFile,
  };
}

/**
 * «Новый контрагент» (ТЗ «Регистрация контрагентов», «Обязательные поля»; прототип addCpDlg): всё —
 * одним целым в одной транзакции, вместе с отчётами; при сбое не создаётся ничего (экран показывает
 * «Не удалось сохранить контрагента, ничего не создано»). Стоимость обслуживания — первая запись
 * журнала тарифов: у постоянного контрагента обязательна тому, кто видит плату за обслуживание,
 * остальным недоступна.
 */
export function createContractorHandler(
  deps: ApiDeps,
  aiLine: AiFormLine,
): RouteHandler<typeof createContractorRoute, AppEnv> {
  return async (c) => {
    const body = c.req.valid('json');
    const ctx = orgContextOf(c);
    const who = await contractorWriter(deps, { ...ctx, subject: subjectOf(c) });
    const regdocs = body.regdocs ? await storedRegdocs(deps, c, body.regdocs.files) : [];
    const takeLine = body.aiLine && (await aiLine(c, body.aiLine));
    try {
      const { out, messages } = await withOrgContext(deps.db, ctx, async (tx) => {
        const done = await takeLine?.(tx);
        const rereg = body.rereg ? await openRereg(tx, body, who) : null;
        const created = await createContractorIn(tx, who, body, regdocs, rereg);
        await done?.(created);
        if (!rereg) return { out: created, messages: [] };
        const { done: closed, messages } = await finishRereg(deps, tx, rereg, created, who);
        const saved = await savedOut(tx, created.id, { ...who, notices: created.notices });
        return { out: { ...created, ...saved, rereg: closed }, messages };
      });
      await sendMoved(deps, { orgId: ctx.orgId, userId: ctx.userId ?? null }, messages);
      return c.json(out, 201);
    } catch (err) {
      await innRace(deps, c, err, body.inn, null);
      throw err;
    }
  };
}

/**
 * Создать контрагента внутри открытой транзакции: этим кодом пишут форма «Новый контрагент» и предложение ИИ
 * (доработки 25.12.2026, П15). `regdocs` — проверенные документы «Из свидетельства и выписки».
 */
export async function createContractorIn(
  tx: Tx,
  who: ContractorWriter,
  body: z.output<typeof CreateContractorRequest>,
  regdocs: readonly string[] = [],
  /** Перерегистрация (версия 223, П6): место в пакете одно на пару, ставка — старой карточки. */
  rereg: OpenRereg | null = null,
): Promise<ContractorCreated> {
  const { orgId, userId, subject, today, now, t, texts } = who;
  const fee = await feeVisible(tx, orgId, subject);
  if (!fee && (body.tariff || body.feeDay !== undefined || body.firstMonthMode !== undefined)) {
    forbidden(FEE_ONLY);
  }
  if (body.tariff && body.kind === 'oneoff') {
    apiFail(400, 'validation_failed', 'У разового контрагента нет тарифа', {
      field: 'tariff',
    });
  }
  if (!body.tariff && fee && body.kind === 'regular') {
    apiFail(400, 'tariff_required', CONTRACTOR_MESSAGES.tariff_required, {
      field: 'tariff',
    });
  }
  await checkResponsible(tx, body.responsibleEmployeeId);
  const fields: ContractorFields = {
    name: body.name,
    inn: body.inn,
    phone: body.phone,
    kind: body.kind,
    formCode: body.formCode,
    regimeCode: body.regimeCode,
    regime2Code: body.regime2Code,
    gked: body.gked,
    gkedExtra: [...new Set(body.gkedExtra)],
    taxOfficeCode: body.taxOfficeCode,
    bizSize: body.bizSize,
    benefits: uniqueBy(body.benefits ?? []),
    bases: [...new Set(body.bases)],
    responsibleEmployeeId: body.responsibleEmployeeId,
    head: body.head,
    contact: body.contact,
    contractNo: body.contractNo,
    contractDate: body.contractDate,
    note: body.note,
    registration: body.registration,
    startDate: body.startDate,
    // ОТКЛОНЕНИЕ: docs/deviations.md#А-1 — поле есть у того, кто видит плату, при ставке «в месяц»;
    // по умолчанию и без поля — «Полный месяц» (прототип v86, docs/deviations.md#О-78).
    firstMonthMode: body.firstMonthMode ?? 'full',
    feeDay: body.feeDay ?? rereg?.old.feeDay ?? DEFAULT_FEE_DAY,
    paysTo: rereg?.old.paysTo ?? body.paysTo,
    gkedConfirmation: null,
    socfundFlags: {},
    socfundTariff: null,
  };
  const sf = await socfundContext(tx, fields.gked, fields.formCode);
  // Статус СПиНО ставит тариф, а не окно «Льготы и особые статусы».
  fields.benefits = withSocfundStatus(fields.benefits, sf.dict, false);
  const office = await officeBenefitsOf(
    tx,
    body.benefits ? [] : fields.benefits,
    { from: null, to: fields.taxOfficeCode },
    t,
    body.benefits ? fields.benefits : undefined,
  );
  fields.benefits = office.benefits;
  const sfInput = socfundInputOf(body.socfund, {});
  const reportCodes = fields.kind === 'regular' ? (body.reports ?? []).map((r) => r.code) : [];
  const sfSubject = socfundSubjectOf(
    { ...fields, benefits: fields.benefits.map((b) => b.code), flags: sfInput.flags },
    sf.form,
    [...new Set(reportCodes)],
  );
  requireSocfundReason(sfSubject, sfInput, sf.dict, t);
  fields.gkedConfirmation = await checkContractor(tx, fields, {
    before: null,
    gkedConfirm: body.gkedConfirm ?? false,
    employeeId: subject.employeeId,
    ownEmployeeId: ownEmployeeOf(subject),
    today,
    t,
  });
  requireSocfundConfirm(sfSubject, null, sfInput, sf.dict, body.socfundConfirm ?? false, t);
  Object.assign(
    fields,
    socfundPatch({ ...sfSubject, flags: {} }, null, sfInput, sf.dict, fields.benefits),
  );
  // Без поля `reports` — без отчётов, как до формы 2.09 (docs/decisions.md п. А-5).
  const plan = body.reports
    ? await planNewReports(
        tx,
        fields,
        { reports: body.reports, forced: body.reportsForced },
        { today, t },
      )
    : null;
  // Пакет заполнен — новый контрагент не добавляется (доработки 20.11.2026, блок 3, пункт 1): после
  // проверки полей и ИНН, как прототип addCpDlg (повтор ИНН архивного — «Вернуть из архива»).
  if (!rereg) await requireSeats(tx, today, 1, subject, t);
  const tariff = body.tariff ?? rereg?.tariff ?? null;
  const id = await createContractor(
    tx,
    orgId,
    fields,
    tariff && {
      amount: tariff.amount,
      period: tariff.period,
      validFrom: firstOf(body.startDate),
      note: t('cp.tariff.first'),
    },
    {
      today,
      ...(body.regdocs?.recognized
        ? { reason: t(body.regdocs.ip ? 'cp.rd.reason_ip' : 'cp.rd.reason') }
        : {}),
      needFiles: await createNeedFiles(tx, orgId, body),
    },
  );
  if (regdocs.length) {
    // Документы окна «Из свидетельства и выписки» — к контрагенту, той же транзакцией.
    const files = await pendingRegdocs(tx, regdocs, userId, { lock: true });
    await attachRegdocs(
      tx,
      files.map((f) => f.id),
      id,
    );
  }
  await writeContractorNotes(tx, id, office.notes);
  if (body.siteAppealId) {
    await linkAppealContractor(tx, {
      appealId: body.siteAppealId,
      contractorId: id,
      contractorName: fields.name,
      userId: userId,
      subject,
      now: now,
    });
  }
  const reportsCreated = plan
    ? await createNewReports(tx, id, plan, {
        today,
        confirm: (await orgMenuSettings(tx, orgId)).reportConfirm,
        texts: assignmentTexts(texts),
      })
    : 0;
  return {
    ...(await savedOut(tx, id, {
      orgId: orgId,
      subject,
      today,
      t,
      notices: office.notes,
    })),
    reportsCreated,
    rereg: null,
  };
}

const FEE_ONLY =
  'Стоимость, день оплаты и первый неполный месяц задаёт тот, кто видит плату за обслуживание';

/**
 * Документы «Из свидетельства и выписки», которые прикрепятся к новому контрагенту (прототип addCpDlg:
 * `pre.files`): загруженные этим пользователем и ещё ни к кому не прикреплённые, которые дошли до
 * хранилища того размера и типа, что заявлены (PDF не больше 10 МБ). Остальные не прикрепляются — контрагент
 * создаётся без них, незаконченные загрузки убирает задача очистки.
 */
async function storedRegdocs(
  deps: ApiDeps,
  c: Context<AppEnv>,
  ids: readonly string[],
): Promise<string[]> {
  const ctx = orgContextOf(c);
  const files = await withOrgContext(deps.db, ctx, (tx) =>
    pendingRegdocs(tx, [...new Set(ids)], ctx.userId!),
  );
  const out: string[] = [];
  for (const f of files) {
    const stored = await deps.storage.stat(f.storageKey);
    if (
      stored &&
      stored.size === f.sizeBytes &&
      stored.size <= RD_MAX_BYTES &&
      stored.contentType === 'application/pdf'
    )
      out.push(f.id);
  }
  return out;
}

/**
 * Одновременное сохранение того же ИНН: уникальный ключ базы отклоняет второе, и оно получает тот же
 * ответ, что и при проверке.
 */
async function innRace(
  deps: ApiDeps,
  c: Context<AppEnv>,
  err: unknown,
  inn: string | undefined,
  exceptId: string | null,
): Promise<void> {
  if (!inn || uniqueViolation(err) !== 'contractors_org_inn_key') return;
  const found = await withOrgContext(deps.db, orgContextOf(c), (tx) =>
    findContractorByInn(tx, inn, exceptId ?? undefined),
  );
  if (found) duplicateFail(found, exceptId ? 'edit' : 'create', ownEmployeeOf(subjectOf(c)));
}

/** Льготы без повторов: у одной льготы — один срок (последний переданный). */
function uniqueBy(list: ContractorFields['benefits']): ContractorFields['benefits'] {
  return [...new Map(list.map((b) => [b.code, b])).values()];
}

export const updateContractorRoute = createRoute({
  method: 'patch',
  path: '/contractors/{id}',
  tags: ['contractors'],
  summary: 'Изменить контрагента',
  middleware: [requirePermission('cpView'), requirePermission('createCp')] as const,
  request: {
    params: z.object({ id: Uuid }),
    body: { required: true, content: { 'application/json': { schema: UpdateContractorRequest } } },
  },
  responses: {
    200: {
      description: 'Контрагент сохранён; изменения — в истории «было → стало»',
      content: { 'application/json': { schema: ContractorSaved } },
    },
    400: {
      description:
        'Неверные данные, отключённые значения справочников, запрет режима по ГКЭД, нужен ответ на вопрос о праве на режим или основное УГНС — район действующего места учёта',
      content: error,
    },
    401: { description: 'Нет входа', content: error },
    403: {
      description:
        'Нет права «Создавать и изменять контрагентов» или день оплаты без права «Видеть плату за обслуживание»',
      content: error,
    },
    ...versionedSaveResponses,
    404: { description: 'Нет такого контрагента или он вне области сотрудника', content: error },
    409: {
      description:
        'Запись изменена другим пользователем, такой ИНН уже есть или контрагент в архиве',
      content: error,
    },
  },
});

/**
 * «Изменить» (прототип editCpDlg): те же проверки, что при создании; неизменённое значение, которое
 * уже отключено в справочнике, сохраняется как есть, а основной ГКЭД у контрагента без него нужно
 * указать (ТЗ: «при следующем сохранении карточки поле нужно заполнить»). Архивного не меняют.
 */
export function updateContractorHandler(
  deps: ApiDeps,
): RouteHandler<typeof updateContractorRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const ctx = orgContextOf(c);
    const who = await contractorWriter(deps, { ...ctx, subject: subjectOf(c) });
    try {
      const out = await withOrgContext(deps.db, ctx, (tx) => updateContractorIn(tx, who, id, body));
      return c.json(out, 200);
    } catch (err) {
      await innRace(deps, c, err, body.inn, id);
      throw err;
    }
  };
}

/** Изменить контрагента внутри открытой транзакции: код «Изменить» карточки и предложения ИИ (П14). */
export async function updateContractorIn(
  tx: Tx,
  who: ContractorWriter,
  id: string,
  body: UpdateContractorRequest,
): Promise<ContractorSaved> {
  const { orgId, subject, today, t } = who;
  const {
    version,
    gkedConfirm,
    socfund,
    socfundConfirm,
    startDate,
    startReason,
    since,
    planId,
    ...patch
  } = body;
  const scope = scopeSqlOf(subject);
  const row = await lockContractor(tx, id, scope);
  if (!row) notFound();
  if (row.serviceStatus === 'archived') {
    apiFail(409, 'contractor_archived', 'Контрагент в архиве — сначала верните его из архива');
  }
  if (patch.feeDay !== undefined && !(await feeVisible(tx, orgId, subject))) {
    forbidden(FEE_ONLY);
  }
  // Дата начала обслуживания: та же дата — не правка; новая — только с причиной и если ей не
  // мешают период, оплаты обслуживания и сданные отчёты (прототип cpStartWhy).
  const start = startDate !== undefined && startDate !== row.startDate ? startDate : undefined;
  if (start) await checkStartDate(row, start, startReason);
  const before = await readContractorFields(tx, row);
  const next: ContractorFields = {
    ...before,
    ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
  };
  const [sf, types] = await Promise.all([
    socfundContext(tx, next.gked, next.formCode),
    activeReportTypes(tx, id),
  ]);
  if (patch.gkedExtra) next.gkedExtra = [...new Set(patch.gkedExtra)];
  // Основное УГНС — не район действующего места учёта (доработки 11.12.2026, места учёта, П1).
  if (next.taxOfficeCode && next.taxOfficeCode !== before.taxOfficeCode) {
    const open = (await placesOf(tx, [id])).get(id) ?? [];
    if (open.some((p) => p.taxOffice === next.taxOfficeCode && !placeClosed(p, today))) {
      apiFail(400, 'place_office_main', t('err.place_office_main'), {
        field: 'taxOfficeCode',
      });
    }
  }
  // Статус СПиНО ставит тариф, а не окно «Льготы и особые статусы»: до решения о тарифе — как был.
  if (patch.benefits) {
    next.benefits = withSocfundStatus(
      uniqueBy(patch.benefits),
      sf.dict,
      before.socfundTariff?.id === 'spino',
    );
  }
  if (patch.bases) next.bases = [...new Set(patch.bases)];
  const office = await officeBenefitsOf(
    tx,
    patch.benefits ? before.benefits : next.benefits,
    { from: before.taxOfficeCode, to: next.taxOfficeCode },
    t,
    patch.benefits ? next.benefits : undefined,
  );
  next.benefits = office.benefits;
  // «Действует с» (доработки 26.12.2026, П5): сведения — с выбранного месяца, остальное — сейчас.
  const info = infoDiff(infoOf(before), infoOf(next));
  const changed = Object.keys(info).length > 0;
  const mode = changed || planId ? sinceMode(since, monthOf(today)) : 'now';
  if (mode !== 'now') checkSince(since!, today, start ?? row.startDate, t);
  if (planId && !(await plannedChanges(tx, id)).some((p) => p.id === planId)) {
    apiFail(409, 'planned_change_done', t('err.planned_change_done'));
  }
  if (mode === 'plan' && changed) {
    // Сведения будущего месяца проверяются сразу, как у формы; право на режим подтверждают тоже сейчас.
    await checkContractor(tx, next, {
      before: { id, fields: before },
      gkedConfirm: gkedConfirm ?? false,
      employeeId: subject.employeeId,
      ownEmployeeId: ownEmployeeOf(subject),
      today,
      t,
    });
    const rest = Object.fromEntries(
      Object.entries(body).filter(
        ([k]) =>
          k !== 'since' &&
          k !== 'planId' &&
          !(CONTRACTOR_INFO_FIELDS as readonly string[]).includes(k),
      ),
    ) as UpdateContractorRequest;
    const saved = await updateContractorIn(tx, who, id, rest);
    const plan = await planInfo(tx, id, infoOf(before), info, since!, { edit: planId ?? null, t });
    return {
      ...saved,
      since: await sinceSaved(tx, id, subject, {
        mode,
        month: since!,
        planId: row.kind === 'regular' ? plan.id : null,
        t,
      }),
    };
  }
  const past = mode === 'past' && changed ? since! : null;
  const note = past ? await pastNote(tx, id, infoOf(before), info, past, t) : null;
  const sfInput = socfundInputOf(socfund, before.socfundFlags ?? {});
  const sfSubject = socfundSubjectOf(
    { ...next, benefits: next.benefits.map((b) => b.code), flags: sfInput.flags },
    sf.form,
    types,
  );
  requireSocfundReason(sfSubject, sfInput, sf.dict, t);
  const confirmation = await checkContractor(tx, next, {
    before: { id, fields: before },
    gkedConfirm: gkedConfirm ?? false,
    employeeId: subject.employeeId,
    ownEmployeeId: ownEmployeeOf(subject),
    today,
    t,
  });
  requireSocfundConfirm(
    sfSubject,
    before.socfundTariff ?? null,
    sfInput,
    sf.dict,
    socfundConfirm ?? false,
    t,
  );
  const sfPatch = socfundPatch(
    { ...sfSubject, flags: before.socfundFlags ?? {} },
    before.socfundTariff ?? null,
    sfInput,
    sf.dict,
    next.benefits,
  );
  if (past) await setInfoMonth(tx, past);
  const { redued } = await updateContractor(
    tx,
    orgId,
    id,
    version,
    {
      ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
      ...(patch.gkedExtra ? { gkedExtra: next.gkedExtra } : {}),
      ...(patch.benefits || office.notes.length || sfPatch.benefits !== next.benefits
        ? { benefits: sfPatch.benefits }
        : {}),
      ...(patch.bases ? { bases: next.bases } : {}),
      gkedConfirmation: confirmation,
      socfundFlags: sfPatch.socfundFlags,
      socfundTariff: sfPatch.socfundTariff,
      ...(start ? { startDate: start, startReason } : {}),
    },
    scope,
    // С прошлого месяца — уже созданные отчёты не меняются, их проверяют сами.
    past ? undefined : { today, texts: redueTexts(t) },
    today,
    note ? { changes: [infoNote(note)] } : {},
  );
  if (past) {
    await flushInfoLog(tx);
    await setInfoMonth(tx, null);
  }
  if (planId) await decidePlanned(tx, [planId], 'cancelled');
  // Начало было в будущем, а стало в прошлом — «Обслуживается» сразу, а не со следующей сверкой.
  if (start && row.kind === 'regular') {
    await syncServiceStatuses(tx, { today, texts: serviceTextsOf(t), ids: [id] });
  }
  await writeContractorNotes(tx, id, office.notes);
  const saved = await savedOut(tx, id, {
    orgId: orgId,
    subject,
    today,
    t,
    notices: office.notes,
    redued,
  });
  return past
    ? {
        ...saved,
        since: await sinceSaved(tx, id, subject, { mode: 'past', month: past, planId: null, t }),
      }
    : saved;

  /** Отказ в новой дате начала — у поля даты, без причины — у поля причины. */
  async function checkStartDate(
    row: { responsibleEmployeeId: string | null },
    start: IsoDate,
    reason: string | undefined,
  ) {
    const facts = await startDateFacts(tx, id, start, today, t);
    const problem = startDateProblem(start, facts);
    // Месяц оплаты и сданный отчёт называем только тому, кто их видит (плата — право и функция, отчёт —
    // право и область «Отчётов для сдачи»); остальным — только до какой даты можно, без того, что мешает.
    // ОТКЛОНЕНИЕ: docs/deviations.md#О-73 — прототип называет месяц оплаты и отчёт любому, кто меняет контрагента.
    if (problem?.code === 'paid' && !(await feeVisible(tx, orgId, subject))) {
      const month = monthLabel(problem.month);
      apiFail(400, 'start_limit', t('err.start_limit.month', { month }), {
        field: 'startDate',
        variant: 'month',
        month,
      });
    }
    if (problem?.code === 'report' && !reportVisible(row, facts.reportResponsibleId)) {
      const date = formatDateRu(problem.date);
      apiFail(400, 'start_limit', t('err.start_limit.date', { date }), {
        field: 'startDate',
        variant: 'date',
        date,
      });
    }
    if (problem) {
      const params: Record<string, string> =
        problem.code === 'period' || problem.code === 'paid'
          ? { month: monthLabel(problem.month) }
          : problem.code === 'report'
            ? { name: problem.name, date: formatDateRu(problem.date) }
            : {};
      apiFail(400, `start_${problem.code}`, t(`err.start_${problem.code}`, params), {
        field: 'startDate',
        ...params,
      });
    }
    if (!reason) apiFail(400, 'start_reason', t('err.start_reason'), { field: 'startReason' });
  }

  /** Виден ли сотруднику отчёт контрагента: право и область, как в списке отчётов (п. А-2). */
  function reportVisible(
    row: { responsibleEmployeeId: string | null },
    reportResponsibleId: string | null,
  ) {
    if (!hasPermission(subject, 'repView')) return false;
    return (
      ownReportsEmployeeOf(subject) === null ||
      isMineOf(subject, row.responsibleEmployeeId) ||
      isMineOf(subject, reportResponsibleId)
    );
  }
}

export const deleteContractorRoute = createRoute({
  method: 'delete',
  path: '/contractors/{id}',
  tags: ['contractors'],
  summary: 'Удалить контрагента без отчётов, денег и проектов',
  middleware: [requirePermission('cpView'), requirePermission('cpArchive')] as const,
  request: { params: z.object({ id: Uuid }) },
  responses: {
    204: { description: 'Контрагент удалён вместе с дочерними записями; история осталась' },
    401: { description: 'Нет входа', content: error },
    403: {
      description: 'Нет права «Отправлять в архив и удалять контрагентов»',
      content: error,
    },
    404: { description: 'Нет такого контрагента или он вне области сотрудника', content: error },
    409: {
      description:
        'По контрагенту есть отчёты, деньги или проекты — его можно только отправить в архив; контрагент в архиве',
      content: error,
    },
  },
});

/**
 * «Удалить» (ТЗ «Контрагента нельзя удалить, если по нему есть отчёты»; прототип cpActions): только
 * без отчётов, денег и проектов, иначе — отказ с причиной (`details.variant`: has_reports, has_money,
 * has_projects; текст — `err.contractor_in_use.<вариант>`).
 */
export function deleteContractorHandler(
  deps: ApiDeps,
): RouteHandler<typeof deleteContractorRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const keys = await withOrgContext(deps.db, orgContextOf(c), async (tx) => {
      const row = await lockContractor(tx, id, scopeSqlOf(subject));
      if (!row) notFound();
      // «Удалить» у архивного нет (прототип cpActions): сначала вернуть из архива.
      if (row.serviceStatus === 'archived') {
        apiFail(409, 'contractor_archived', 'Контрагент в архиве — сначала верните его из архива');
      }
      const refusal = contractorDeleteRefusal(await contractorUsage(tx, id));
      if (refusal) {
        apiFail(409, 'contractor_in_use', CONTRACTOR_DELETE_MESSAGES[refusal], {
          variant: refusal,
        });
      }
      // Файлы контрагента удаляются вместе с ним, а не становятся общими файлами организации.
      const fileKeys = await deleteContractorFiles(tx, id);
      await deleteContractor(tx, row);
      return fileKeys;
    });
    await dropObjects(deps, keys);
    return c.body(null, 204);
  };
}
