import type { UiTextDefault } from './texts';

const S = 'Подключение ИИ';

/**
 * Действия ИИ с отчётами и «Мой план на день» (доработки 25.12.2026, П14, П16; прототип v222 `AI_ROW.rep_*`,
 * `aiTools.day`).
 */
export const AI_REPORTS_TEXTS = {
  // Виды предложений — в колокольчике и в «Ждут моих действий».
  'ai.prop.kind.rep_work': { ru: 'статус отчёта', section: S },
  'ai.prop.kind.rep_done': { ru: 'отметка «Сдан»', section: S },
  'ai.prop.kind.rep_none': { ru: 'отметка «Не требуется»', section: S },
  'ai.prop.kind.rep_due': { ru: 'срок отчёта', section: S },
  'ai.prop.kind.rep_resp': { ru: 'ответственный за отчёт', section: S },
  'ai.prop.kind.rep_make': { ru: 'новый отчёт', section: S },
  // Столбцы.
  'ai.rep.col.date': { ru: 'Дата сдачи', section: S },
  'ai.rep.col.sum': { ru: 'Сумма к уплате', section: S },
  'ai.rep.col.why': { ru: 'Причина', section: S },
  'ai.rep.col.make': { ru: 'Что создать', section: S },
  'ai.rep.no_sum': { ru: 'без суммы', section: S },
  'ai.rep.extra': { ru: 'разовый', section: S },
  'ai.rep.revision': { ru: 'уточнённый, версия {n}', section: S },
  'ai.rep.name.place': { ru: '{отчёт} · {район}', section: S },
  'ai.rep.name.revision': { ru: '{отчёт} ({версия})', section: S },
  // Заголовки предложений.
  'ai.rep.title.in_progress': { ru: 'В работе: {что}', section: S },
  'ai.rep.title.needs_fix': { ru: 'Требует исправления: {что}', section: S },
  'ai.rep.title.work': { ru: 'Статус отчётов: {n}', section: S },
  'ai.rep.title.done': { ru: 'Отметить «Сдан»: {n}', section: S },
  'ai.rep.n.one': { ru: '{n} отчёт', section: S },
  'ai.rep.n.few': { ru: '{n} отчёта', section: S },
  'ai.rep.n.many': { ru: '{n} отчётов', section: S },
  'ai.rep.title.none': { ru: 'Не требуется: {что}', section: S },
  'ai.rep.title.none_n': { ru: 'Не требуется: {n}', section: S },
  'ai.rep.title.due': { ru: 'Срок: {что}', section: S },
  'ai.rep.title.due_n': { ru: 'Сроки отчётов: {n}', section: S },
  'ai.rep.title.resp': { ru: 'Ответственный: {что}', section: S },
  'ai.rep.title.resp_n': { ru: 'Ответственные за отчёты: {n}', section: S },
  'ai.rep.title.revision': { ru: 'Уточнённый отчёт: {что}', section: S },
  'ai.rep.title.extra': { ru: 'Разовый отчёт: {что}', section: S },
  'ai.rep.title.make_n': { ru: 'Новые отчёты: {n}', section: S },
  'ai.rep.note.revision': { ru: 'Прежняя версия останется в истории.', section: S },
  // Почему строку не записать.
  'ai.rep.why.archived': { ru: 'Контрагент в архиве', section: S },
  'ai.rep.why.from_todo': { ru: 'Взять в работу можно только из «К сдаче»', section: S },
  'ai.rep.why.work_off': {
    ru: 'Статус «В работе» выключен в учётной политике',
    section: S,
  },
  'ai.rep.why.fix': { ru: '«Требует исправления» ставится сданному отчёту', section: S },
  'ai.rep.why.pay_only': { ru: 'Этот вид только оплачивается', section: S },
  'ai.rep.why.future': { ru: 'Дата сдачи позже сегодняшней', section: S },
  'ai.rep.why.submitted': { ru: 'Отчёт сдан', section: S },
  'ai.rep.why.money': { ru: 'По отчёту есть оплата: отметьте в карточке', section: S },
  'ai.rep.why.superseded': { ru: 'Это прежняя версия отчёта', section: S },
  'ai.rep.why.person': { ru: 'Сотрудник не работает', section: S },
  'ai.rep.why.revision': { ru: 'Уточнённый создаётся к сданному отчёту', section: S },
  'ai.rep.why.type': { ru: 'Вид отчёта не подключён в справочнике', section: S },
  'ai.rep.why.event': {
    ru: 'Нужна дата события: создайте в «Разовый отчёт»',
    section: S,
  },
  'ai.rep.why.exists': { ru: 'Такой отчёт уже есть', section: S },
  // Чего не хватает: сдают в обычном окне.
  'ai.rep.need.btn': { ru: 'Открыть отчёт', section: S },
  'ai.rep.need.file': { ru: 'нужен файл или квитанция', section: S },
  'ai.rep.need.sum': { ru: 'нужна сумма к уплате', section: S },
  'ai.rep.need.changed': { ru: 'сумма изменилась: сейчас {сумма}', section: S },
  'ai.rep.need.refund': { ru: 'возврат переплаты проверяете вы', section: S },
  'ai.rep.hint.done': {
    ru: '«Сдан» — отметка в платформе: в налоговую ИИ ничего не отправляет.',
    section: S,
  },
  'ai.rep.hint.confirm': {
    ru: 'После «Принять» отчёт ждёт подтверждения сдачи.',
    section: S,
  },
  // «Не вошло».
  'ai.rep.skip.none': { ru: '{кто}: подходящего отчёта нет', section: S },
  'ai.rep.skip.why': { ru: '{кто}: {что} — {почему}', section: S },
  'ai.rep.skip.same_due': { ru: 'срок уже такой', section: S },
  'ai.rep.skip.same_resp': { ru: 'ответственный уже этот сотрудник', section: S },
  'ai.rep.skip.sum': {
    ru: 'на платформе другая сумма, сначала измените сумму к уплате',
    section: S,
  },
  'ai.rep.skip.person': { ru: 'сотрудника «{кто}» нет среди действующих', section: S },
  'ai.rep.skip.person_many': {
    ru: 'сотрудников «{кто}» несколько: назначьте в карточке отчёта',
    section: S,
  },
  'ai.rep.skip.reason': {
    ru: 'в справочнике нет причины «{что}»: есть {список}',
    section: S,
  },
  'ai.rep.skip.due': { ru: 'укажите срок', section: S },
  'ai.rep.skip.month': { ru: 'укажите месяц', section: S },
  'ai.rep.skip.repeat': { ru: 'указан дважды', section: S },
  // Инструменты: «Что запросил».
  'ai.tool.propose_report_status': { ru: 'Изменить статус отчёта', section: S },
  'ai.tool.propose_report_submitted': { ru: 'Отметить «Сдан»', section: S },
  'ai.tool.propose_report_not_required': { ru: 'Отметить «Не требуется»', section: S },
  'ai.tool.propose_report_due': { ru: 'Изменить срок отчёта', section: S },
  'ai.tool.propose_report_responsible': { ru: 'Сменить ответственного за отчёт', section: S },
  'ai.tool.propose_new_reports': { ru: 'Создать отчёт', section: S },
  // «Мой план на день».
  'ai.tool.my_day_plan': { ru: 'Мой план на день', section: S },
  'ai.log.sec.day': { ru: 'Мой план на день', section: S },
  'ai.ask.day.t': { ru: 'Мой план на день', section: S },
  'ai.ask.day.q': { ru: 'Составь мой план на день', section: S },
  'ai.args.day': { ru: 'Сегодня и ещё {n} дней', section: S },
  'ai.day.found': { ru: 'План на {дата}: дел — {n}.', section: S },
  'ai.day.none': { ru: 'На сегодня дел нет.', section: S },
  'ai.day.col.about': { ru: 'Подробно', section: S },
  'ai.day.col.when': { ru: 'Срок или сумма', section: S },
  'ai.day.late': { ru: 'Просрочен', section: S },
  'ai.day.no_sum': { ru: 'Нет суммы', section: S },
  'ai.day.submit': { ru: 'Сдать', section: S },
  'ai.day.task': { ru: 'Задача', section: S },
  'ai.day.debt': { ru: 'Долг', section: S },
  'ai.day.part.rep': { ru: 'Отчёты', section: S },
  'ai.day.part.tasks': { ru: 'Задачи', section: S },
  'ai.day.part.fee': { ru: 'Долги', section: S },
  'ai.day.hidden': { ru: 'Не показываю: {что}.', section: S },
  // Отказы.
  'err.ai_line_report': { ru: 'Это предложение про другой отчёт', section: 'Ошибки' },
} as const satisfies Record<string, UiTextDefault>;
