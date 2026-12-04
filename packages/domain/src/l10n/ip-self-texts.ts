import type { UiTextDefault } from './texts';

const S = 'Отчеты для сдачи';

/**
 * Тексты строки «Взнос ИП за себя» в окнах «Сумма к уплате» и «Сдан» отчётов «Соцфонд» и «Взносы ИП
 * (полис)» у ИП и части «Сотрудники» расчёта по показателям рядом с ней (доработки 04.12.2026, ТЗ
 * «Доработки 04.12.2026: взнос ИП за себя…», П1–П4; прототип v192 modules/kpi-tax.js: ipsHtml, ipsCalc,
 * ipsTxt, ipsNotes, kTaxHtml0).
 */
export const IP_SELF_TEXTS = {
  'ips.head.soc': { ru: 'ИП за себя', section: S },
  'ips.head.polis': { ru: 'Взнос ИП за себя', section: S },
  'ips.check': { ru: 'Учитывать взнос ИП за себя', section: S },
  'ips.polis_hint': { ru: 'Взнос ИП за себя ведётся в отчёте «Взносы ИП (полис)»', section: S },
  'ips.row': { ru: 'Взнос ИП за себя ≈ {sum}', section: S },
  'ips.group': { ru: '{rate} % от {wage}, {place}, с {date}', section: S },
  'ips.group_months': { ru: '{group} × {n} мес.', section: S },
  'ips.verify': { ru: ' · значение из справочника с пометкой «сверить»', section: S },
  'ips.old': {
    ru: 'Значение на {year} год не задано — посчитано по значению {from} года, проверьте',
    section: S,
  },
  'ips.patent': {
    ru: 'У ИП на патенте полис берётся на срок каждого патента: месячная сумма / 30 × дни — сумму проверьте',
    section: S,
  },
  'ips.tip': {
    ru: 'Взносы и подоходный налог по сотрудникам впишите сами и прибавьте взнос ИП к страховым взносам',
    section: S,
  },
  'ips.exempt': {
    ru: 'Освобождения (пенсионеры, инвалидность I–II группы) и ставка 3 % для торговых мест на рынках не учтены',
    section: S,
  },
  'ips.err.resident': {
    ru: 'У резидентов ПВТ и ПКИ взнос считается иначе — сумму впишите сами',
    section: S,
  },
  'ips.err.no_office': {
    ru: 'Укажите УГНС в карточке контрагента — тогда появится расчёт взноса ИП',
    section: S,
  },
  'ips.err.no_wage': {
    ru: 'Нет среднемесячной зарплаты для «{place}» на {month} — сумму впишите сами',
    section: S,
  },
  'ips.err.no_rate': {
    ru: 'Нет ставки взноса ИП за себя на {month} — сумму впишите сами',
    section: S,
  },
  'ips.filled': { ru: 'Подставлен взнос ИП за себя — проверьте и сохраните', section: S },
  'report.submit.more_ips': { ru: 'Взнос ИП за себя и другое', section: S },

  // Часть «Сотрудники» расчёта по показателям у «Соцфонда» ИП (прототип kTaxHtml0, `ipS`).
  'kpi.tax.staff': { ru: 'Сотрудники', section: 'Показатели' },
  'kpi.tax.contrib_staff': { ru: ' — только по сотрудникам', section: 'Показатели' },
  'kpi.tax.missing_edit_staff': {
    ru: 'Нет значения «{name}» за {months} — внесите выше, появится расчёт по сотрудникам.',
    section: 'Показатели',
  },
  'kpi.tax.to_sum_ips': { ru: 'Подставить в сумму вместе со взносом ИП', section: 'Показатели' },
} as const satisfies Record<string, UiTextDefault>;
