/*
 * «Действует с» (доработки 26.12.2026, П5): сведения контрагента, от которых зависят отчёты, меняются с
 * выбранного месяца. Ключи — поля карточки; ими подписаны запланированные перемены и журнал «Сведения по
 * месяцам» (`contractor_planned_changes.fields`, `contractor_info_months.fields`).
 */
export const CONTRACTOR_INFO_FIELDS = [
  'regimeCode',
  'regime2Code',
  'formCode',
  'taxOfficeCode',
  'bizSize',
  'benefits',
] as const;
export type ContractorInfoField = (typeof CONTRACTOR_INFO_FIELDS)[number];

/** Льгота в журнале и в запланированной перемене: код и срок действия. */
export interface ContractorInfoBenefit {
  code: string;
  from: string | null;
  to: string | null;
}

/** Значения сведений: только изменённые поля. */
export interface ContractorInfoValues {
  regimeCode?: string | null;
  regime2Code?: string | null;
  formCode?: string;
  taxOfficeCode?: string | null;
  bizSize?: string;
  benefits?: ContractorInfoBenefit[];
}

/** Ждёт своего месяца — применена — отменена — не вышло (причина в карточке и сообщении). */
export const PLANNED_CHANGE_STATUSES = ['waiting', 'applied', 'cancelled', 'failed'] as const;
export type PlannedChangeStatus = (typeof PLANNED_CHANGE_STATUSES)[number];
