import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import { ipSelfDict, reportIpSelfSource, socfundDict, withOrgContext } from '@buhuchet/db';
import {
  formatText,
  IP_SELF_PATENT_REGIME,
  ipSelfCalc,
  ipSelfCheckedByDefault,
  ipSelfShown,
  reportTaxMonths,
  type Translate,
} from '@buhuchet/domain';
import { ReportIdParam, ReportIpSelf } from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { orgContextOf, requirePermission } from '../../middleware/access';
import { subjectOf } from '../contractors/common';
import { serverTexts } from '../l10n/texts';
import { error, reportScopeOf } from './common';

/*
 * Строка «Взнос ИП за себя» окон «Сумма к уплате» и «Сдан» (доработки 04.12.2026, ТЗ «Доработки
 * 04.12.2026: взнос ИП за себя…», П1–П4; прототип v192 modules/kpi-tax.js: ipsOn, ipsCalc, ipsHtml).
 * От показателей не зависит: видит тот, кто видит отчёт (право «Просматривать отчёты» и область группы
 * «Отчеты для сдачи»). Метод только читает; сумму подставляет окно, сохраняет — метод суммы отчёта.
 */

export const reportIpSelfRoute = createRoute({
  method: 'get',
  path: '/reports/{id}/ip-self',
  tags: ['reports'],
  summary: '«Взнос ИП за себя» отчёта «Соцфонд» или «Взносы ИП (полис)»',
  middleware: [requirePermission('repView')] as const,
  request: { params: ReportIdParam },
  responses: {
    200: {
      description:
        'Расчёт взноса ИП за себя по месяцам отчёта или причина, почему его нет; `ips: null` — строки у отчёта нет',
      content: { 'application/json': { schema: ReportIpSelf } },
    },
    401: { description: 'Нет входа', content: error },
    403: { description: 'Нет права «Просматривать отчёты»', content: error },
    404: { description: 'Нет такого отчёта или он вне области сотрудника', content: error },
  },
});

/** Статус «резидент ПВТ или ПКИ» (прототип: статусы тарифа `pvtpki` справочника Соцфонда). */
const RESIDENT_TARIFF = 'pvtpki';

export function reportIpSelfHandler(deps: ApiDeps): RouteHandler<typeof reportIpSelfRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const subject = subjectOf(c);
    const texts = await serverTexts(deps);
    const t: Translate = (key, params) => formatText(texts(key), params);
    const body = await withOrgContext(
      deps.db,
      orgContextOf(c),
      async (tx): Promise<ReportIpSelf | null> => {
        const source = await reportIpSelfSource(tx, id, reportScopeOf(subject), t);
        if (!source) return null;
        const months = reportTaxMonths(source.period, source.periodStart);
        if (!ipSelfShown({ ...source, months })) return { ips: null };
        const [{ wages, rates }, { dict }] = await Promise.all([
          ipSelfDict(tx),
          socfundDict(tx, []),
        ]);
        const residents = dict.tariffs.find((x) => x.id === RESIDENT_TARIFF)?.statuses ?? [];
        const result = ipSelfCalc({
          months,
          office: source.office,
          resident: source.benefits.some((b) => residents.includes(b)),
          wages,
          rates,
        });
        // «Подставить в сумму» у «Соцфонда»: строки платежей «Подоходный налог» и «Страховые взносы».
        const payments = source.lineDefs.filter((d) => d.kind === 'payment');
        const incomeKey = payments.find((d) => /подоходн/i.test(d.label))?.key ?? null;
        const contributionsKey = payments.find((d) => /взнос/i.test(d.label))?.key ?? null;
        const both = incomeKey !== null && contributionsKey !== null;
        return {
          ips: {
            typeCode: source.typeCode as 'soc' | 'socip',
            checked: ipSelfCheckedByDefault(source.typeCode, source.polis),
            polis: source.polis,
            patent: source.regimes.includes(IP_SELF_PATENT_REGIME),
            employees: source.bases.includes('employees'),
            incomeKey: both ? incomeKey : null,
            contributionsKey: both ? contributionsKey : null,
            result,
          },
        };
      },
    );
    if (!body) return apiFail(404, 'report_not_found', 'Отчёт не найден');
    return c.json(body, 200);
  };
}
