import { IP_SELF_SOCFUND_TYPE, type Tyiyn } from '@buhuchet/domain';
import type { ReportIpSelf } from '@buhuchet/shared';
import type { TaxFill } from './report-amount';

/*
 * Чистые правила части «Взнос ИП за себя» окон «Сумма к уплате» и «Сдан» (доработки 04.12.2026, ТЗ
 * «Доработки 04.12.2026: взнос ИП за себя…», П3–П4; прототип v192 modules/kpi-tax.js: ipA,
 * `data-ktx-go="ips"`).
 */

export type IpSelfData = NonNullable<ReportIpSelf['ips']>;

/** «Подставить в сумму»: у «Соцфонда» со строками платежей — 0 в подоходный налог и взнос в страховые взносы. */
export function ipSelfFill(ips: IpSelfData, amount: Tyiyn): TaxFill {
  return ips.typeCode === IP_SELF_SOCFUND_TYPE && ips.incomeKey && ips.contributionsKey
    ? {
        kind: 'parts',
        parts: [
          { key: ips.incomeKey, tax: 0 },
          { key: ips.contributionsKey, tax: amount },
        ],
      }
    : { kind: 'amount', amount };
}

/**
 * Что кнопка расчёта по сотрудникам «Соцфонда» прибавляет к страховым взносам (прототип ipA): взнос,
 * когда он посчитан и галочка «Учитывать взнос ИП за себя» отмечена; иначе null.
 */
export function ipSelfAdd(ips: IpSelfData | null, checked: boolean): Tyiyn | null {
  return ips?.typeCode === IP_SELF_SOCFUND_TYPE && ips.result.kind === 'ok' && checked
    ? ips.result.amount
    : null;
}
