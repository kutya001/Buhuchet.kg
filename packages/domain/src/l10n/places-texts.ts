import type { UiTextDefault } from './texts';

const C = 'Контрагенты: карточка';
const H = 'Контрагенты: история';
const E = 'Ошибки';
const R = 'Отчёты';

/**
 * Места учёта контрагента (доработки 11.12.2026, места учёта, П1–П4; прототип v208–v209 `cp-places.js`,
 * `report-card.js`, `contractor-form.js`): строка «Места учёта (УГНС)» карточки, окно места, история, ошибки,
 * метка района у отчёта.
 */
export const PLACES_TEXTS = {
  'cp.pl.row': { ru: 'Места учёта (УГНС)', section: C },
  'cp.pl.tip': {
    ru: 'Основное — УГНС по месту регистрации. Дополнительное — обособленное подразделение в другом районе: учётная регистрация в УГНС этого района с тем же ИНН (НК КР ст. 114). Отчёты отмеченных видов (Соцфонд, налог с продаж, единый налог и другие) сдаются там отдельно.',
    section: C,
  },
  'cp.pl.main': { ru: 'основное', section: C },
  'cp.pl.closed': { ru: 'закрыто', section: C },
  'cp.pl.since': { ru: 'с {from}', section: C },
  'cp.pl.until': { ru: 'по {to}', section: C },
  'cp.pl.types': { ru: 'Сдаёт здесь: {types}', section: C },
  'cp.pl.types_none': { ru: 'нет', section: C },
  'cp.pl.edit': { ru: 'изменить', section: C },
  'cp.pl.add': { ru: 'Добавить место учёта', section: C },
  'cp.pl.dlg.new': { ru: 'Добавить место учёта', section: C },
  'cp.pl.dlg.edit': { ru: 'Место учёта', section: C },
  'cp.pl.dlg.sub': { ru: '{name} · ИНН {inn}', section: C },
  'cp.pl.f.office': { ru: 'Налоговый орган (УГНС)', section: C },
  'cp.pl.f.office_hint': {
    ru: 'Район обособленного подразделения: там оно стоит на учётной регистрации с тем же ИНН',
    section: C,
  },
  'cp.pl.f.office_pick': { ru: '— выберите —', section: C },
  'cp.pl.f.name': { ru: 'Название', section: C },
  'cp.pl.f.name_ph': { ru: 'Например: магазин, Жибек Жолу 100', section: C },
  'cp.pl.f.from': { ru: 'С месяца', section: C },
  'cp.pl.f.to': { ru: 'По месяц', section: C },
  'cp.pl.f.to_hint': {
    ru: 'Пусто — действует. Укажите месяц, когда подразделение закрыто: отчёты после него получат «Не требуется»',
    section: C,
  },
  'cp.pl.f.types': { ru: 'Какие отчёты сдаются здесь', section: C },
  'cp.pl.f.opt': { ru: 'по выбору', section: C },
  'cp.pl.f.types_none': {
    ru: 'У контрагента нет назначенных видов, которые сдаются по месту учёта (Соцфонд, налог с продаж, единый налог, роялти, налог на имущество). Сначала назначьте их во вкладке «Подбор отчётов».',
    section: C,
  },
  'cp.pl.note': {
    ru: 'Отчёты отмеченных видов создаются по этому месту отдельно: своя сумма, срок, статус и файлы. НДС, налог на прибыль и единая декларация сдаются только по основному УГНС. Подписка платформы не меняется.',
    section: C,
  },
  'cp.pl.cancel': { ru: 'Отмена', section: C },
  'cp.pl.save': { ru: 'Сохранить', section: C },
  'cp.pl.added': { ru: 'Место учёта добавлено', section: C },
  'cp.pl.saved': { ru: 'Место учёта сохранено', section: C },
  'cp.pl.created': { ru: 'Создано отчётов: {n}', section: C },
  'cp.pl.off': { ru: '«Не требуется»: {n}', section: C },
  // Форма контрагента (прототип v209): районы действующих мест в списке основного УГНС не показываются.
  'cp.pl.form_hint': {
    ru: 'Районов действующих мест учёта в списке нет: сначала закройте место учёта в этом районе',
    section: C,
  },
  'cp.pl.hist.added': {
    ru: 'Добавлено место учёта: {place} с {from}; сдаёт: {types}',
    section: H,
  },
  'cp.pl.hist.changed': { ru: 'Место учёта {area}: {changes}', section: H },
  'cp.pl.hist.office': { ru: 'УГНС: {office}', section: H },
  'cp.pl.hist.name': { ru: 'название', section: H },
  'cp.pl.hist.from': { ru: 'с {month}', section: H },
  'cp.pl.hist.to': { ru: 'по {month}', section: H },
  'cp.pl.hist.open': { ru: 'действует', section: H },
  'cp.pl.hist.types': { ru: 'сдаёт: {types}', section: H },
  'cp.pl.hist.off': { ru: 'отчётов «Не требуется»: {n}', section: H },
  'cp.pl.off_range': { ru: 'место учёта {area}: вне срока действия', section: R },
  'cp.pl.off_dropped': { ru: 'место учёта {area}: вид снят', section: R },
  // Окно отчёта (прототип v208 report-card.js): строка «Место учёта».
  'rep.card.place': { ru: 'Место учёта', section: R },
  'rep.card.place_tip': {
    ru: 'Отчёт обособленного подразделения: сдаётся в УГНС этого района отдельно от основного места (НК КР ст. 100 ч. 6, ст. 114)',
    section: R,
  },
  'rep.card.place_main': { ru: 'Основное: {office}', section: R },
  // «Кто что сдаёт» по районам (доработки 11.12.2026, места учёта, П4; прототип v210 `mxPlChip`, `mxPlPop`).
  'report.matrix.pl_tip': { ru: 'Отчёты по районам: {n} — нажмите, чтобы увидеть', section: R },
  'report.matrix.pl_tip_over': {
    ru: 'Отчёты по районам: {n}, есть просроченный — нажмите, чтобы увидеть',
    section: R,
  },
  'report.matrix.pl_head': { ru: '{type} · {cp}', section: R },
  'report.matrix.pl_count': { ru: 'Отчёты по районам: {n}', section: R },
  'report.matrix.pl_due': { ru: '{period} · срок {due}', section: R },
  'report.matrix.pl_overdue': { ru: 'просрочен', section: R },
  'report.matrix.pl_none': { ru: 'отчёта ещё нет', section: R },
  'report.matrix.pl_no_office': { ru: 'УГНС не указан', section: R },
  // Окно места: «Прошлые периоды» (доработки 11.12.2026, места учёта, П3; прототип v210 `plPastBox`).
  'cp.pl.past.title': { ru: 'Прошлые периоды', section: C },
  'cp.pl.past.check': { ru: 'Создать отчёты и за прошлые периоды: {n}', section: C },
  'cp.pl.past.item': { ru: '{type} {period} — срок {due}', section: C },
  'cp.pl.past.overdue': { ru: '(просрочен)', section: C },
  'cp.pl.past.reason': { ru: 'Создан за прошлый период по месту учёта {area}', section: R },
  'err.place_office_required': { ru: 'Выберите УГНС', section: E },
  'err.place_office_unknown': { ru: 'Выберите УГНС из списка', section: E },
  'err.place_office_taken': { ru: 'Это УГНС уже есть у контрагента', section: E },
  'err.place_from_required': { ru: 'Укажите месяц', section: E },
  'err.place_to_before_from': { ru: 'Раньше месяца начала', section: E },
  'err.place_name_too_long': { ru: 'Название — до 80 знаков', section: E },
  'err.place_types_required': { ru: 'Отметьте хотя бы один вид', section: E },
  'err.place_type_not_allowed': {
    ru: 'Этот вид не назначен контрагенту или не сдаётся по месту учёта',
    section: E,
  },
  'err.place_oneoff': {
    ru: 'У разового контрагента мест учёта нет: только разовые услуги и проекты',
    section: E,
  },
  'err.place_office_main': { ru: 'Сначала закройте место учёта в этом районе', section: E },
} as const satisfies Record<string, UiTextDefault>;
