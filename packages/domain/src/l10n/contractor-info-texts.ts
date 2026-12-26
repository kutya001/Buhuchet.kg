import type { UiTextDefault } from './texts';

const F = 'Контрагенты: форма';
const C = 'Контрагенты: карточка';
const H = 'Контрагенты: история';
const R = 'Отчёты: карточка';
const E = 'Сообщения';

/** «Действует с» для сведений контрагента (доработки 26.12.2026, П5; прототип modules/cp-plan.js). */
export const CONTRACTOR_INFO_TEXTS = {
  'since.kind.regime': { ru: 'Режим', section: C },
  'since.kind.form': { ru: 'Форма собственности', section: C },
  'since.kind.office': { ru: 'Налоговый орган (УГНС)', section: C },
  'since.kind.size': { ru: 'Размер бизнеса', section: C },
  'since.kind.benefits': { ru: 'Льготы и статусы', section: C },
  'since.none': { ru: 'не указан', section: C },
  'since.none_f': { ru: 'не указана', section: C },
  'since.none_n': { ru: 'нет', section: C },
  'since.benefit_to': { ru: ' до {date}', section: C },
  // ── Поле «Действует с» ──
  'since.label': { ru: 'Действует с', section: F },
  'since.now': { ru: 'Сейчас · {month}', section: F },
  'since.month': { ru: 'С другого месяца', section: F },
  'since.month_label': { ru: 'Месяц, с которого действует', section: F },
  'since.hint': {
    ru: 'Прошлый или будущий месяц. Одно на режим, форму, УГНС, размер бизнеса и льготы',
    section: F,
  },
  'since.hint_short': { ru: 'Прошлый, текущий или будущий месяц', section: F },
  'since.err.empty': { ru: 'Укажите месяц', section: F },
  'since.dlg.title': { ru: 'С какого месяца действует', section: F },
  'since.what_now': { ru: 'Что изменится сейчас', section: F },
  'since.what_from': { ru: 'Что изменится с {month}', section: F },
  'since.repl': { ru: '(вместо запланированного с {month}: {value})', section: F },
  'since.keep': { ru: '(с {month} останется запланированное: {value})', section: F },
  'since.note_plan': {
    ru: 'До {month} действуют прежние сведения. После сохранения выберите отчёты: их снимут и назначат с того же месяца.',
    section: F,
  },
  'since.note_made': {
    ru: 'Уже созданные отчёты с {month} не изменятся: {n}. После сохранения откроется их список, проверьте каждый.',
    section: F,
  },
  'since.note_none': { ru: 'Созданных отчётов с {month} нет.', section: F },
  'since.note_inside': {
    ru: 'Перемена попала внутрь периода, отчёт останется по прежним сведениям, проверьте его: {names}.',
    section: F,
  },
  'since.saved_plan': { ru: 'Начнёт действовать с {month}', section: F },
  'since.pick_other': {
    ru: 'Отчёты для этой перемены выберет сотрудник с правом назначать отчёты',
    section: F,
  },
  // ── «Проверьте отчёты» ──
  'since.check.title': { ru: 'Проверьте отчёты', section: C },
  'since.check.sub': { ru: '{name} · с {month}', section: C },
  'since.check.text': {
    ru: 'Сведения изменены. Созданные отчёты остались как есть: проверьте, подходят ли они.',
    section: C,
  },
  'since.check.inside': { ru: 'Перемена попала внутрь периода: {names}', section: C },
  'since.check.due': { ru: 'срок {date}', section: C },
  'since.check.none': { ru: 'Созданных отчётов нет', section: C },
  'since.check.hidden': { ru: 'Ещё отчётов, которые вам не видны: {n}', section: C },
  'since.check.pick': { ru: 'Подбор отчётов', section: C },
  'since.check.done': { ru: 'Готово', section: C },
  // ── Плашки карточки ──
  'since.plan.line': { ru: 'С {month}: {what}', section: C },
  'since.plan.item': { ru: '{kind} — {value}', section: C },
  'since.plan.bad': { ru: 'Не применилось: {why}', section: C },
  'since.plan.reports': { ru: 'Отчёты: {text}', section: C },
  'since.plan.none': { ru: 'Отчёты не выбраны', section: C },
  'since.plan.pick': { ru: 'Выбрать', section: C },
  'since.plan.picked': { ru: 'Отчёты', section: C },
  'since.plan.edit': { ru: 'Изменить', section: C },
  'since.plan.cancel': { ru: 'Отменить', section: C },
  'since.plan.cancel_title': { ru: 'Отменить изменение?', section: C },
  'since.plan.cancel_text': {
    ru: 'С {month} ничего не изменится: {what}. Сейчас действуют прежние сведения.',
    section: C,
  },
  'since.plan.cancel_ok': { ru: 'Отменить изменение', section: C },
  'since.plan.cancelled': { ru: 'Изменение отменено', section: C },
  'since.wait.text': {
    ru: 'Сведения изменились с {month}, назначенные отчёты остались прежними',
    section: C,
  },
  'since.wait.keep': { ru: 'Менять не нужно', section: C },
  'since.wait.kept': { ru: 'Отчёты оставлены прежними', section: C },
  'since.pick.title': { ru: '{name} · с {month}', section: C },
  'since.pick.saved': { ru: 'Отчёты выбраны: сменятся с {month}', section: C },
  'since.reports.add': { ru: 'назначить {names}', section: C },
  'since.reports.remove': { ru: 'снять {names}', section: C },
  'since.reports.same': { ru: 'без изменений', section: C },
  // ── «Сведения по месяцам» ──
  'since.log.title': { ru: 'Сведения по месяцам · {n}', section: C },
  'since.log.month': { ru: 'С месяца', section: C },
  'since.log.what': { ru: 'Что', section: C },
  'since.log.was': { ru: 'Было', section: C },
  'since.log.now': { ru: 'Стало', section: C },
  'since.log.by': { ru: 'Кто изменил', section: C },
  'since.log.system': { ru: 'Система', section: C },
  // ── Карточка отчёта ──
  'since.report': { ru: 'Сведения контрагента за {period}: {list}', section: R },
  'since.report.item': { ru: '{kind} — {was}, сейчас {now}', section: R },
  // ── «Изменить параметры» ──
  'cp.params.label.regime': { ru: 'Режим налогообложения', section: F },
  'cp.params.label.form': { ru: 'Форма собственности', section: F },
  'cp.params.label.office': { ru: 'Налоговый орган (УГНС)', section: F },
  'cp.params.label.size': { ru: 'Размер бизнеса', section: F },
  'cp.params.label.benOn': { ru: 'Отметить льготу или статус', section: F },
  'cp.params.label.benOff': { ru: 'Снять льготу или статус', section: F },
  'cp.params.since_value': { ru: '{text}, с {month}', section: F },
  'cp.params.since_hint': {
    ru: 'Для режима, формы, УГНС, размера бизнеса и льгот. Прошлый или будущий месяц; отчёты каждому выбираются в его карточке',
    section: F,
  },
  'cp.params.opt.regime.none': { ru: 'Не указан', section: F },
  'cp.params.skip.blocked': { ru: '{text}', section: F },
  'cp.params.skip.since_start': { ru: 'Не раньше начала обслуживания: {month}', section: F },
  // ── История ──
  'since.hist.planned': { ru: 'Запланировано с {month}: {what}', section: H },
  'since.hist.replanned': { ru: 'Изменено запланированное с {month}: {what}', section: H },
  'since.hist.past': { ru: 'Действует с {month}: {what}', section: H },
  'since.hist.bulk': { ru: '{text} · массовое изменение', section: H },
  'since.hist.picked': { ru: 'Отчёты с {month}: {text}', section: H },
  'since.hist.applied': { ru: 'Наступил {month}, изменения применены: {what}', section: H },
  'since.hist.applied_reports': { ru: 'отчёты: {text}', section: H },
  'since.hist.applied_deleted': { ru: ', убрано «К сдаче»: {n}', section: H },
  'since.hist.removed': { ru: 'сменились сведения с {month}', section: H },
  'since.hist.cancelled': { ru: 'Отменено запланированное с {month}: {what}', section: H },
  'since.hist.archived': { ru: 'Контрагент в архиве', section: H },
  'since.hist.bad': { ru: 'Не применилось запланированное с {month}: {what}. {why}', section: H },
  'since.hist.kept': { ru: 'После смены сведений отчёты оставлены прежними', section: H },
  // ── Почему не применилось ──
  'since.why.regime': { ru: 'Режим «{name}» выключен в справочнике', section: H },
  'since.why.form': { ru: 'Вид формы собственности «{name}» выключен в справочнике', section: H },
  'since.why.office': { ru: 'УГНС «{name}» выключен в справочнике', section: H },
  'since.why.benefit': { ru: 'Статус «{name}» выключен в справочнике', section: H },
  'since.why.type': { ru: 'Вид отчёта «{name}» выключен', section: H },
  'since.why.place': { ru: 'Новый налоговый орган уже указан местом учёта', section: H },
  'since.why.other': { ru: 'Не удалось применить, проверьте сведения в карточке', section: H },
  'since.soon.no_reports': {
    ru: 'Отчёты для этого изменения не выбраны, выберите их в карточке.',
    section: E,
  },
  'err.since_before_start': { ru: 'Не раньше начала обслуживания: {month}', section: E },
  'err.since_too_far': { ru: 'Не дальше двух лет вперёд', section: E },
  'err.planned_change_done': {
    ru: 'Это изменение уже применено или отменено. Обновите карточку',
    section: E,
  },
} as const satisfies Record<string, UiTextDefault>;
