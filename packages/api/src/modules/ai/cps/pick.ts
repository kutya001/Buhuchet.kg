import {
  aiAssignments,
  aiPickFields,
  connectedReportTypes,
  contractorGkedDicts,
  listOwnershipForms,
  listTaxOffices,
  listTaxRegimes,
  reportPickDict,
  type AiAssignment,
  type AiContractorRow,
  type PickFields,
  type ReportTypeRecord,
  type Tx,
} from '@buhuchet/db';
import {
  activeSingleTax,
  defaultSingleTaxRates,
  gkedCheck,
  reportPick,
  reportPickAuto,
  typeIncompatibility,
  type GkedCheck,
  type GkedConfirmation,
  type IsoDate,
  type PickSubject,
  type Translate,
} from '@buhuchet/domain';

/**
 * «Подбор отчётов» сразу для многих контрагентов (доработки 25.12.2026, П14–П16): правила — `reportPick` окна
 * подбора, справочники читаются один раз на запрос ИИ, а не на каждого контрагента.
 */
export interface CpPicker {
  /** Обязательные виды (отмечены заранее), подключённые в организации (прототип `pkAuto`). */
  required(f: PickFields): string[];
  /** Обязательные, которых нет среди назначенных (прототип `aiMissReps`). */
  missing(f: PickFields, assigned: readonly string[]): string[];
  /** Назначенные, которые контрагенту не подходят (прототип `compatible`). */
  extra(f: PickFields, assigned: readonly string[]): string[];
  gked(f: PickFields, confirmed?: GkedConfirmation | null): GkedCheck;
  types: ReadonlyMap<string, ReportTypeRecord>;
  connected: ReadonlySet<string>;
  /** Краткие названия без повторов: «НДС, Соцфонд». */
  shorts(codes: readonly string[]): string;
}

export async function cpPicker(
  tx: Tx,
  fields: Iterable<PickFields>,
  ctx: { today: IsoDate; t: Translate },
): Promise<CpPicker> {
  const codes = [
    ...new Set(
      [...fields].flatMap((f) => [f.gked, ...f.gkedExtra]).filter((c): c is string => !!c),
    ),
  ];
  const forms = await listOwnershipForms(tx, { all: true });
  const regimes = await listTaxRegimes(tx, { all: true });
  const offices = await listTaxOffices(tx, { all: true });
  const gkDicts = await contractorGkedDicts(tx, codes);
  const dict = await reportPickDict(tx, codes);
  const connected = await connectedReportTypes(tx);
  const types = new Map(dict.types.map((x) => [x.code, x]));
  const on = new Set(connected);

  const subject = (f: PickFields): PickSubject => {
    const form = forms.find((x) => x.code === f.formCode);
    const region = offices.find((x) => x.code === f.taxOfficeCode)?.region ?? '';
    const benefits = f.benefits.map((b) => b.code);
    return {
      form: form ? { code: form.code, name: form.name, declarationFor: form.declarationFor } : null,
      regimes: [f.regimeCode, f.regime2Code].flatMap((code) => {
        const r = regimes.find((x) => x.code === code);
        return r ? [{ code: r.code, name: r.name }] : [];
      }),
      singleTax: f.singleTax,
      benefits,
      bases: f.bases,
      bizSize: f.bizSize,
      gked: f.gked,
      gkedExtra: f.gkedExtra,
      enCodes: (f.enRates.length
        ? f.enRates
        : defaultSingleTaxRates(
            {
              gked: f.gked,
              gkedExtra: f.gkedExtra,
              benefits,
              place: [region, f.address].filter(Boolean).join(' '),
            },
            gkDicts.rates,
            gkDicts.index,
          )
      ).map((e) => e.code),
      connected,
    };
  };
  const fits = (s: PickSubject, code: string) => {
    const type = types.get(code);
    return !!type && !typeIncompatibility(type, s, dict.rates, ctx.today, ctx.t);
  };
  const required = (s: PickSubject) =>
    reportPickAuto(reportPick(s, dict, ctx.today, ctx.t)).filter((c) => on.has(c) && fits(s, c));
  return {
    required: (f) => required(subject(f)),
    missing: (f, assigned) => required(subject(f)).filter((c) => !assigned.includes(c)),
    extra(f, assigned) {
      const s = subject(f);
      return assigned.filter((c) => !fits(s, c));
    },
    gked(f, confirmed = null) {
      const s = subject(f);
      return gkedCheck(
        {
          gked: f.gked,
          gkedExtra: f.gkedExtra,
          form: s.form,
          regimes: s.regimes.map((r) => r.code),
          benefits: s.benefits,
        },
        gkDicts,
        confirmed,
        [],
      );
    },
    types,
    connected: on,
    shorts: (list) => [...new Set(list.map((c) => types.get(c)?.shortName ?? c))].join(', '),
  };
}

/** Поля подбора и действующие назначения контрагентов одним запросом на всех. */
export async function picksOf(
  tx: Tx,
  rows: readonly AiContractorRow[],
): Promise<Map<string, { fields: PickFields; assigned: AiAssignment[] }>> {
  const fields = await aiPickFields(tx, rows);
  const assigned = await aiAssignments(
    tx,
    rows.map((r) => r.id),
  );
  return new Map(
    rows.map((r) => {
      const list = assigned.get(r.id)!;
      const singleTax = activeSingleTax(list.map((a) => ({ ...a, endedOn: null })));
      return [
        r.id,
        { fields: { ...fields.get(r.id)!, enRates: singleTax, singleTax }, assigned: list },
      ];
    }),
  );
}
