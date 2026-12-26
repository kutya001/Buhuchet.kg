import {
  contractorDictValues,
  contractorImportData,
  findContractorByInn,
  gkedNames,
  listOwnershipForms,
  listReportBases,
  listTaxBenefits,
  listTaxOffices,
  listTaxRegimes,
  officeBenefits,
  setAiLineData,
  uniqueViolation,
  type AiProposalLineInput,
  type AiProposalLineRow,
  type PickFields,
  type Tx,
} from '@buhuchet/db';
import {
  BIZ_SIZES,
  CONTRACTOR_TEXT_MAX,
  importPhone,
  innProblem,
  seatsShort,
  START_DATE_MIN,
  type Translate,
  type AccessSubject,
} from '@buhuchet/domain';
import {
  AiContractorDraft,
  CreateContractorRequest,
  type AiContractorForm,
  type AiContractorLine,
} from '@buhuchet/shared';
import { z } from 'zod';
import { apiFail } from '../../../errors';
import {
  currentSeats,
  duplicateFail,
  feeVisible,
  ownEmployeeOf,
  ownsContractor,
} from '../../contractors/common';
import { contractorWriter, createContractorIn } from '../../contractors/save';
import {
  inCallerContext,
  propose,
  type AiKindContext,
  type AiLineCheck,
  type AiProposalKind,
} from '../proposals';
import { AiRefusal, defineAiTool, type AiToolAnswer, type AiToolContext, type Tr } from '../tool';
import { aiText, sameName } from '../tools/propose-common';
import { CP_LINES_MAX, OK, openCp, refusalWords } from './common';
import { cpPicker, type CpPicker } from './pick';

/*
 * «Создать контрагента» из свидетельства или списка (П14, П15; прототип v221 `AI_ROW.cp_new`, `aiCpForm`): ИИ
 * заполняет поля, человек проверяет их в обычной форме. Одного контрагента создаёт «Сохранить» формы, несколько —
 * «Принять» таблицы: неполную строку сначала дополняют в той же форме. Создаёт всегда `createContractorIn` — код
 * формы с её проверками, отчётами и историей.
 */

interface NewLine {
  draft: AiContractorDraft;
  /** Строка таблицы, а не один контрагент. */
  many: boolean;
  /** Дополнено в форме: что создать по «Принять». */
  request?: AiContractorLine;
}

const lineOf = (l: Pick<AiProposalLineRow, 'after'>) => l.after as unknown as NewLine;

const pickOf = (d: AiContractorDraft): PickFields => ({
  formCode: d.formCode ?? '',
  regimeCode: d.regimeCode,
  regime2Code: d.regime2Code,
  gked: d.gked?.code ?? null,
  gkedExtra: d.gkedExtra.map((g) => g.code),
  taxOfficeCode: d.taxOfficeCode,
  address: d.registration.address ?? '',
  bizSize: d.bizSize,
  benefits: d.benefits,
  bases: d.bases,
  enRates: [],
  singleTax: [],
});

/** Чего не хватает, чтобы создать без формы (прототип `aiCpMiss`): ключи `ai.cps.miss.*`. */
function missOf(d: AiContractorDraft, picker: CpPicker, fee: boolean): string[] {
  const f = pickOf(d);
  const gked = picker.gked(f);
  return [
    !d.name && 'name',
    innProblem(d.inn) && 'inn',
    !d.phone && 'phone',
    !d.gked && 'gked',
    !d.formCode && 'form',
    !picker.required(f).length && 'types',
    (gked.block.length || gked.confirm.length || gked.benefits.length) && 'regime',
    !d.responsibleEmployeeId && 'responsible',
    fee && 'fee',
  ].filter((k) => typeof k === 'string');
}
const missText = (miss: readonly string[], t: Tr) =>
  miss.map((k) => t(`ai.cps.miss.${k}`)).join(', ');

const pickerOf = (tx: Tx, drafts: readonly AiContractorDraft[], today: string, t: Tr) =>
  cpPicker(tx, drafts.map(pickOf), { today, t: t as Translate });

/** Полная строка создаётся без формы: виды отчётов и ставки — те же, что предложила бы форма. */
const requestOf = (
  d: AiContractorDraft,
  picker: CpPicker,
): z.input<typeof CreateContractorRequest> => ({
  ...d,
  kind: 'regular',
  formCode: d.formCode!,
  responsibleEmployeeId: d.responsibleEmployeeId!,
  gked: d.gked!.code,
  gkedExtra: d.gkedExtra.map((g) => g.code),
  reports: picker.required(pickOf(d)).map((code) => ({ code })),
});

/** «Такой ИНН уже есть»: чужой контрагент при «Своих» — без названия. */
async function dupOf(tx: Tx, inn: string, subject: AccessSubject) {
  const found = inn ? await findContractorByInn(tx, inn) : null;
  return found && { ...found, seen: ownsContractor(subject, found.responsibleEmployeeId) };
}
const dupWhy = (d: { name: string; archived: boolean; seen: boolean }, t: Tr) =>
  !d.seen
    ? t('ai.cps.why.inn_other')
    : t(d.archived ? 'ai.cps.why.inn_archived' : 'ai.cps.why.inn', { кто: d.name });

/** Тот же ИНН завели в ту же секунду: отказ словами, как у `POST /contractors`, а не сбой базы. */
async function innTaken(tx: Tx, err: unknown, inn: string, own: string | null): Promise<void> {
  if (uniqueViolation(err) !== 'contractors_org_inn_key') return;
  const found = await findContractorByInn(tx, inn);
  if (found) duplicateFail(found, 'create', own);
}

/** Ячейки строки после формы: что сохранили, а не что предлагал ИИ. */
export const newLineCells = (
  v: { name: string; inn: string; regime: string | null | undefined },
  last: string,
  t: Tr,
) => [v.name, v.inn, v.regime ?? t('ai.cps.v.none_m'), last];

/** Контрагент создан: строка показывает его, черновик с телефоном больше не нужен. */
export async function closeNewLine(
  tx: Tx,
  line: Pick<AiProposalLineRow, 'id' | 'cells'>,
  created: { name: string; inn: string; regime: { name: string } | null },
): Promise<void> {
  line.cells.splice(
    0,
    line.cells.length,
    created.name,
    created.inn,
    created.regime?.name ?? '—',
    '—',
  );
  await setAiLineData(tx, line, { draft: null, request: null, cells: line.cells });
}

export const cpNewKind: AiProposalKind = {
  code: 'cp_new',
  who: 'staff',
  act: 'cp_new',
  section: 'cps',
  bell: 'other',
  head: ['ai.col.cp', 'ai.cps.col.inn', 'ai.cps.col.regime', 'ai.cps.col.miss'],
  made({ title, lines }, t) {
    if (lines.length > 1) {
      return { text: t('ai.cps.new.made_many', { что: title }), link: 'ai.prop.link' };
    }
    const [кто, инн, , что] = lines[0]!.cells as [string, string, string, string];
    const full = что === t('ai.cps.new.all');
    return {
      text: t(full ? 'ai.cps.new.made' : 'ai.cps.new.made_miss', {
        кто,
        инн,
        ...(full ? {} : { что }),
      }),
      link: 'ai.cps.new.link',
    };
  },
  async check({ tx, caller, t, today }, lines) {
    const { subject } = caller.access!;
    const own = ownEmployeeOf(subject);
    const seats = await currentSeats(tx, today);
    const full = seatsShort(seats, 1)
      ? t('ai.cps.why.seats', { занято: seats!.used, всего: seats!.limit })
      : null;
    const fee = await feeVisible(tx, caller.orgId!, subject);
    const picker = await pickerOf(
      tx,
      lines.map((l) => lineOf(l).draft),
      today,
      t,
    );
    const out: AiLineCheck[] = [];
    for (const l of lines) {
      const { draft, many, request } = lineOf(l);
      const dup = await dupOf(tx, request?.inn ?? draft.inn, subject);
      if (dup || full) {
        out.push({ why: dup ? dupWhy(dup, t) : full });
        continue;
      }
      const miss = request ? [] : missOf(draft, picker, fee);
      out.push(
        many && !miss.length
          ? OK
          : {
              why: null,
              need: {
                button: t('ai.cps.new.btn'),
                text: missText(miss, t),
                form: { draft, many } satisfies AiContractorForm,
              },
            },
      );
    }
    return out;
  },
  async apply({ deps, tx, caller, t, today }, line) {
    const { draft, request } = lineOf(line);
    const { subject } = caller.access!;
    const own = ownEmployeeOf(subject);
    const who = await contractorWriter(deps, {
      orgId: caller.orgId!,
      userId: caller.userId,
      subject,
    });
    const body = CreateContractorRequest.parse(
      request ?? requestOf(draft, await pickerOf(tx, [draft], today, t)),
    );
    let created: Awaited<ReturnType<typeof createContractorIn>> | null = null;
    const no = await refusalWords(async () => {
      try {
        // Точка сохранения: после отказа базы по ИНН транзакция работает дальше.
        created = await tx.transaction((inner) => createContractorIn(inner, who, body));
      } catch (err) {
        await innTaken(tx, err, body.inn, own);
        throw err;
      }
    });
    if (no) {
      // Текст отказа — со значениями («занято 5 из 5»), чужого контрагента с этим ИНН не называем.
      const dup = no.code === 'inn_duplicate' && (await dupOf(tx, body.inn, subject));
      apiFail(409, 'ai_line_refused', dup ? dupWhy(dup, t) : no.message);
    }
    await closeNewLine(tx, line, created!);
    return { resultId: created!.id };
  },
  async hints({ tx, t, today }, lines) {
    const seats = await currentSeats(tx, today);
    return seats && seats.free > 0 && seatsShort(seats, lines.length)
      ? [t('ai.cps.new.few_seats', { мест: seats.free })]
      : [];
  },
  open: (l) => openCp({ entityId: l.resultId }),
};

/** Строка дополнена в форме: проверяется настоящим созданием, которое тут же откатывается. */
class DryRun extends Error {}
export async function keepNewLine(
  { deps, tx, caller, t }: AiKindContext,
  line: AiProposalLineRow,
  body: z.output<typeof CreateContractorRequest>,
): Promise<void> {
  const { subject } = caller.access!;
  const who = await contractorWriter(deps, {
    orgId: caller.orgId!,
    userId: caller.userId,
    subject,
  });
  let regime: string | undefined;
  try {
    await tx.transaction(async (inner) => {
      regime = (await createContractorIn(inner, who, body)).regime?.name;
      throw new DryRun();
    });
  } catch (err) {
    if (!(err instanceof DryRun)) {
      await innTaken(tx, err, body.inn, ownEmployeeOf(subject));
      throw err;
    }
  }
  await setAiLineData(tx, line, {
    request: body,
    cells: newLineCells({ ...body, regime }, t('ai.cps.new.all'), t),
  });
}
export const newLineState = (line: AiProposalLineRow) => ({
  many: lineOf(line).many,
  ready: !!lineOf(line).request,
});

const short = (max: number, what: string) => aiText(max).optional().describe(what);
const day = (what: string) => z.iso.date().optional().describe(`${what}, ГГГГ-ММ-ДД`);
const names = (what: string) => z.array(aiText(300).min(1)).max(30).optional().describe(what);

const Row = z.strictObject({
  name: short(
    CONTRACTOR_TEXT_MAX.name,
    'Название с формой собственности: ОсОО «Ромашка», ИП Асанов А. А.',
  ),
  inn: aiText(30).describe('ИНН, 14 цифр строкой, с нулём впереди; не прочитан — пустая строка'),
  phone: short(40, 'Телефон клиента: +996555100200'),
  form: short(300, 'Форма собственности как в справочнике платформы: ОсОО, ИП'),
  regime: short(300, 'Режим налогообложения как в справочнике платформы'),
  regime2: short(300, 'Дополнительный режим'),
  bizSize: z.enum(BIZ_SIZES).optional().describe('Размер бизнеса; не знаешь — не передавай'),
  statuses: names('Льготы и особые статусы как в справочнике платформы'),
  bases: names('Основания для отчётов как в справочнике платформы'),
  gked: short(20, 'Основной ГКЭД: код подкласса, 47.11.0'),
  gkedExtra: names('Дополнительные ГКЭД: коды'),
  taxOffice: short(300, 'Налоговый орган: код или название'),
  responsible: short(200, 'Ответственный сотрудник: краткое ФИО'),
  startDate: day('С какого дня обслуживается; не знаешь — не передавай'),
  head: short(CONTRACTOR_TEXT_MAX.person, 'Руководитель'),
  contact: short(CONTRACTOR_TEXT_MAX.person, 'Контактное лицо'),
  contractNo: short(CONTRACTOR_TEXT_MAX.contractNo, 'Номер договора обслуживания'),
  contractDate: day('Дата договора'),
  note: short(CONTRACTOR_TEXT_MAX.note, 'Примечание'),
  fullName: short(CONTRACTOR_TEXT_MAX.registration, 'Полное наименование из свидетельства'),
  regNo: short(100, 'Регистрационный номер'),
  okpo: z
    .string()
    .trim()
    .regex(/^\d{8}$/)
    .optional()
    .describe('Код ОКПО, 8 цифр'),
  address: short(CONTRACTOR_TEXT_MAX.registration, 'Юридический адрес'),
  email: z.email().max(200).optional().describe('Почта'),
  regDate: day('Дата регистрации'),
});
type Row = z.infer<typeof Row>;

/** Справочники и сотрудники для строк ИИ: названия — в коды, чего нет — в примечание. */
async function readRows(tx: Tx, rows: readonly Row[], ctx: AiToolContext) {
  const { caller, t, today } = ctx;
  const { subject } = caller.access!;
  const forms = await listOwnershipForms(tx);
  const regimes = await listTaxRegimes(tx);
  const benefits = await listTaxBenefits(tx);
  const bases = await listReportBases(tx);
  const offices = await listTaxOffices(tx);
  const { employees, phoneCodes } = await contractorImportData(tx);
  const codes = [
    ...new Set(rows.flatMap((r) => [r.gked, ...(r.gkedExtra ?? [])]).filter((c) => !!c)),
  ];
  const { gked } = await contractorDictValues(tx, {
    forms: [],
    regimes: [],
    benefits: [],
    bases: [],
    taxOffices: [],
    gked: codes as string[],
  });
  const gkedText = await gkedNames(tx, [...gked.keys()]);
  // Ответственный по умолчанию — сам бухгалтер, как в форме у сотрудника «Своих» контрагентов.
  const me = employees.find((e) => e.id === subject.employeeId);
  const self = me && (me.accountant || ownEmployeeOf(subject)) ? me.id : null;

  const drafts: AiContractorDraft[] = [];
  const notes: string[] = [];
  for (const r of rows) {
    const dropped: string[] = [];
    const find = <T extends { code: string; name: string }>(
      list: readonly T[],
      what: string | undefined,
      also: (x: T) => (string | null)[] = () => [],
    ): string | null => {
      if (!what) return null;
      const hit = list.find((x) =>
        [x.code, x.name, ...also(x)].some((name) => name && sameName(name, what)),
      );
      if (!hit) dropped.push(`«${what}»`);
      return hit?.code ?? null;
    };
    const gkedOf = (code: string | undefined) => {
      if (!code) return [];
      const node = gked.get(code);
      if (node?.active && node.level === 'subclass') {
        return [{ code, name: gkedText.get(code) ?? '' }];
      }
      dropped.push(`«${code}»`);
      return [];
    };
    const phone = r.phone ? importPhone(r.phone, phoneCodes) : null;
    if (phone && 'problem' in phone) dropped.push(t('ai.cps.miss.phone'));
    const people = r.responsible
      ? employees.filter(
          (e) => sameName(e.shortName, r.responsible!) || sameName(e.fullName, r.responsible!),
        )
      : [];
    if (r.responsible && people.length !== 1) dropped.push(`«${r.responsible}»`);
    const taxOfficeCode = find(offices, r.taxOffice, (x) => [x.shortName, x.gnsCode]);
    const picked = (r.statuses ?? []).flatMap((x) => find(benefits, x) ?? []);
    const byOffice = (await officeBenefits(tx, taxOfficeCode)).map((b) => b.code);
    const regimeCode = find(regimes, r.regime, (x) => [x.fullName]);
    const main = gkedOf(r.gked)[0] ?? null;
    const registration = {
      ...(r.fullName ? { fullName: r.fullName } : {}),
      ...(r.regNo ? { regNo: r.regNo } : {}),
      ...(r.okpo ? { okpo: r.okpo } : {}),
      ...(r.address ? { address: r.address } : {}),
      ...(r.email ? { email: r.email } : {}),
      ...(r.regDate ? { regDate: r.regDate } : {}),
    };
    const inn = r.inn.replace(/\D/g, '').slice(0, 14);
    drafts.push({
      name: r.name ?? '',
      inn,
      phone: phone && 'phone' in phone ? phone.phone : '',
      formCode: find(forms, r.form, (x) => [x.fullName, x.shortName]),
      regimeCode,
      regime2Code: regimeCode && find(regimes, r.regime2, (x) => [x.fullName]),
      gked: main,
      gkedExtra: [...new Set(r.gkedExtra)].filter((c) => c !== main?.code).flatMap(gkedOf),
      taxOfficeCode,
      bizSize: r.bizSize ?? 'small',
      benefits: [...new Set([...picked, ...byOffice])].map((code) => ({
        code,
        validFrom: null,
        validTo: null,
      })),
      bases: [...new Set((r.bases ?? []).flatMap((x) => find(bases, x) ?? []))],
      responsibleEmployeeId: people.length === 1 ? people[0]!.id : self,
      head: r.head ?? '',
      contact: r.contact ?? '',
      contractNo: r.contractNo ?? '',
      contractDate: r.contractDate ?? null,
      note: r.note ?? '',
      registration,
      startDate: r.startDate && r.startDate >= START_DATE_MIN ? r.startDate : today,
    });
    if (dropped.length) {
      const кто = r.name || inn || t('ai.cps.new.no_name');
      notes.push(t('ai.cps.new.dropped', { кто, что: dropped.join(', ') }));
    }
  }
  return { drafts, notes };
}

export const proposeNewContractorsTool = defineAiTool({
  name: 'propose_new_contractors',
  who: 'staff',
  section: 'cps',
  act: 'cp_new',
  title: 'ai.tool.propose_new_contractors',
  description:
    'Предложить новых контрагентов: из свидетельства, списка в файле или из слов сотрудника. Передавай только то, что прочитал: чего нет, не придумывай — платформа скажет, чего не хватает. Режим, форму, статусы и налоговый орган называй, как в справочниках платформы (инструмент dictionary). Один контрагент: сотрудник откроет заполненную форму, дополнит её и сохранит. Несколько: таблица, где неполные строки дополняют в форме. Стоимость обслуживания ИИ не ставит. Файл из чата на платформу не попадает: сотрудник прикрепит его сам.',
  input: z.strictObject({ rows: z.array(Row).min(1).max(CP_LINES_MAX) }),
  describe: (a, t) =>
    a.rows.length === 1
      ? t('ai.args.inn', { инн: a.rows[0]!.inn || '—' })
      : t('ai.args.rows', { n: a.rows.length }),
  async run({ rows }, ctx) {
    const { deps, caller, t, today } = ctx;
    const { subject } = caller.access!;
    const found = await inCallerContext(deps, caller, async (tx) => {
      const seats = await currentSeats(tx, today);
      if (seatsShort(seats, 1)) {
        throw new AiRefusal(t('ai.cps.new.no_seats', { занято: seats!.used, всего: seats!.limit }));
      }
      const { drafts, notes } = await readRows(tx, rows, ctx);
      const own = ownEmployeeOf(subject);
      const dups = [];
      for (const d of drafts) dups.push(await dupOf(tx, d.inn, subject));
      if (drafts.length === 1 && dups[0]) return { one: dups[0], inn: drafts[0]!.inn };

      const fee = await feeVisible(tx, caller.orgId!, subject);
      const picker = await pickerOf(tx, drafts, today, t);
      const regimes = await listTaxRegimes(tx, { all: true });
      const lines: AiProposalLineInput[] = [];
      const skipped: string[] = [];
      const seen = new Set<string>();
      for (const [i, draft] of drafts.entries()) {
        const кто = draft.name || draft.inn || t('ai.cps.new.no_name');
        if (dups[i]) {
          skipped.push(t('ai.cps.skip.cp', { кто, почему: dupWhy(dups[i], t) }));
          continue;
        }
        if (draft.inn && seen.has(draft.inn)) {
          skipped.push(t('ai.cps.skip.twice', { кто }));
          continue;
        }
        seen.add(draft.inn);
        const cells = newLineCells(
          {
            name: draft.name || t('ai.cps.new.no_name'),
            inn: draft.inn || '—',
            regime: regimes.find((r) => r.code === draft.regimeCode)?.name,
          },
          missText(missOf(draft, picker, fee), t) || t('ai.cps.new.all'),
          t,
        );
        lines.push({
          entity: 'contractor',
          entityId: null,
          cells,
          after: { draft: AiContractorDraft.parse(draft) },
        });
      }
      // Из списка осталась одна строка — это один контрагент: форма сразу, без таблицы (прототип `aiCpForm`).
      for (const l of lines) l.after.many = lines.length > 1;
      return { lines, skipped, notes, dups: dups.filter(Boolean).length };
    });
    if (found.one) return dupAnswer(found.one, found.inn, ctx);
    const { lines, skipped, notes, dups } = found;
    if (!lines.length && dups) return { answer: { t: t('ai.cps.new.dup_all') }, rows: 0 };
    return propose(ctx, cpNewKind, {
      title:
        lines.length > 1
          ? t('ai.cps.title.cp_new_n', { n: lines.length })
          : (lines[0]?.cells[0] ?? ''),
      lines,
      skipped,
      note: [dups ? t('ai.cps.new.dup_note') : '', ...notes].filter(Boolean).join('\n'),
    });
  },
});

/** ИНН уже есть: второго нет, своего можно открыть, о чужом — только что он есть. */
function dupAnswer(
  dup: { id: string; name: string; archived: boolean; seen: boolean },
  инн: string,
  { t, link }: AiToolContext,
): AiToolAnswer {
  if (!dup.seen) return { answer: { t: t('ai.cps.new.dup_other', { инн }) }, rows: 1 };
  return {
    answer: {
      t: t(dup.archived ? 'ai.cps.new.dup_archived' : 'ai.cps.new.dup', { инн, кто: dup.name }),
    },
    rows: 1,
    links: [{ label: t('ai.cps.new.dup_link'), url: link(`/app/cps/all?contractor=${dup.id}`) }],
    open: { k: 'cp', id: dup.id },
  };
}
