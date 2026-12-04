'use client';

import {
  formatDateRu,
  formatSomWithUnit,
  IP_SELF_REPORT_TYPES,
  IP_SELF_SOCFUND_TYPE,
  ipSelfFillMode,
  ipSelfRateText,
  reportTaxMonths,
} from '@buhuchet/domain';
import type { ReportCard } from '@buhuchet/shared';
import { buttonClass, CheckRow, Hint, Icon, useToast } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { monthName } from '../kpi/kpi-format';
import {
  ReportTaxBox,
  Rich,
  strong,
  TAX_BOX_CLASS,
  type useReportTaxBox,
} from '../kpi/kpi-tax-box';
import { useT } from '../l10n/provider';
import { ipSelfAdd, ipSelfFill, type IpSelfData } from './ip-self-model';
import type { TaxFill } from './report-amount';
import { reportIpSelfQuery } from './reports-data';

/*
 * «Взнос ИП за себя» в окнах «Сумма к уплате» и «Сдан» отчётов «Соцфонд» и «Взносы ИП (полис)» у ИП
 * (доработки 04.12.2026, ТЗ «Доработки 04.12.2026: взнос ИП за себя…», П1–П4; прототип v192
 * modules/kpi-tax.js: ipsOn, ipsChk, ipsHtml, ipsTxt, ipsNotes, kTaxBind `data-ips-chk` и `data-ktx-go="ips"`).
 * Считает сервер (`GET /api/reports/{id}/ip-self`), окно только показывает и подставляет сумму. Часть
 * стоит в блоке «Расчёт по показателям» под ним, а без расчёта — своим блоком в той же рамке.
 */

type Ips = IpSelfData;

/**
 * Часть отчёта: `wide` — окну нужна средняя ширина (часть есть или ещё грузится), `ips` — данные (null —
 * строки нет), `checked` — галочка «Учитывать взнос ИП за себя» в этом окне (прототип IPS_CHK: живёт,
 * пока окно открыто).
 */
export function useReportIpSelf(card: Pick<ReportCard, 'id' | 'type' | 'period' | 'periodStart'>) {
  const on =
    IP_SELF_REPORT_TYPES.includes(card.type.code) &&
    reportTaxMonths(card.period, card.periodStart).length > 0;
  const query = useQuery({ ...reportIpSelfQuery(card.id), enabled: on });
  const ips = on ? (query.data?.ips ?? null) : null;
  const [own, setOwn] = useState<boolean | null>(null);
  return {
    wide: on && (query.isPending || ips !== null),
    ips,
    checked: own ?? ips?.checked ?? false,
    setChecked: setOwn,
  };
}

function IpSelfPart({
  ips,
  checked,
  onCheck,
  period,
  employeesCalc,
  onFill,
}: {
  ips: Ips;
  checked: boolean;
  onCheck: (checked: boolean) => void;
  period: string;
  /** У «Соцфонда» посчитан расчёт по показателям «Сотрудники»: взнос подставляет его кнопка. */
  employeesCalc: boolean;
  onFill: (fill: TaxFill) => boolean;
}) {
  const t = useT();
  const toast = useToast();
  const soc = ips.typeCode === IP_SELF_SOCFUND_TYPE;
  const { result } = ips;
  const head = (
    <div className="flex flex-wrap items-center gap-2">
      <Icon name="user" size="sm" />
      <b>{t(soc ? 'ips.head.soc' : 'ips.head.polis')}</b>
      <Hint>{period}</Hint>
    </div>
  );
  const top: ReactNode = soc ? (
    <>
      {head}
      <CheckRow
        kind="check"
        checked={checked}
        onChange={onCheck}
        label={t('ips.check')}
        plain
        compact
        data-ips-check=""
      />
      {ips.polis ? <Hint>{t('ips.polis_hint')}</Hint> : null}
    </>
  ) : (
    head
  );

  let body: ReactNode;
  if (result.kind !== 'ok') {
    const text =
      result.kind === 'no_wage'
        ? t('ips.err.no_wage', { place: result.place, month: monthName(t, result.month) })
        : result.kind === 'no_rate'
          ? t('ips.err.no_rate', { month: monthName(t, result.month) })
          : t(`ips.err.${result.kind}`);
    body = (
      <div
        className="flex items-center gap-2 text-[11.5px] text-faint"
        data-ips-error={result.kind}
      >
        <Icon name="alert" size="sm" className="flex-none" />
        <span>{text}</span>
      </div>
    );
  } else {
    const mode = ipSelfFillMode({
      typeCode: ips.typeCode,
      checked,
      employeesCalc,
      employees: ips.employees,
    });
    const groups = result.groups
      .map((g) => {
        const group = t('ips.group', {
          rate: ipSelfRateText(g.rate),
          wage: formatSomWithUnit(g.wage),
          place: g.place,
          date: formatDateRu(g.from),
        });
        return result.months > 1 ? t('ips.group_months', { group, n: g.months }) : group;
      })
      .join('; ');
    const notes = [
      ...(result.old ? [t('ips.old', result.old)] : []),
      ...(ips.patent ? [t('ips.patent')] : []),
    ];
    body = (
      <>
        <div
          className={`flex flex-wrap items-center gap-2 ${soc && !checked ? 'text-faint' : ''}`}
          data-ips-row=""
        >
          <span className="min-w-[200px]">
            <Rich text={t('ips.row', { sum: strong(formatSomWithUnit(result.amount)) })} />
            <Hint>
              {groups}
              {result.verify ? t('ips.verify') : ''}
            </Hint>
          </span>
          {mode === 'fill' ? (
            <button
              type="button"
              className={buttonClass('default', 'sm')}
              data-ips-fill=""
              onClick={() => {
                if (onFill(ipSelfFill(ips, result.amount)))
                  toast(t('ips.filled'), { icon: 'gauge' });
                else toast(t('kpi.tax.no_field'), { bad: true });
              }}
            >
              <Icon name="download" size="sm" />
              {t('kpi.tax.to_sum')}
            </button>
          ) : null}
        </div>
        {notes.map((n) => (
          <Hint key={n}>
            <span className="inline-flex items-center gap-1" data-ips-note="">
              <Icon name="alert" size="sm" className="flex-none" />
              {n}
            </span>
          </Hint>
        ))}
        {mode === 'tip' ? (
          <Hint>
            <span data-ips-tip="">{t('ips.tip')}</span>
          </Hint>
        ) : null}
        <Hint>{t('ips.exempt')}</Hint>
      </>
    );
  }

  return (
    <div className="flex flex-col gap-1.5" data-ips-box={ips.typeCode}>
      {top}
      {body}
    </div>
  );
}

/**
 * «Расчёт по показателям» и «Взнос ИП за себя» окна отчёта (прототип kTaxFld: один блок `.ktx`).
 * `tax` и `ips` — хуки окна (`useReportTaxBox`, `useReportIpSelf`): от них же ширина окна и подпись
 * «Дополнительно».
 */
export function ReportCalcBox({
  card,
  tax,
  ips,
  onFill,
}: {
  card: Pick<ReportCard, 'id' | 'periodFull' | 'type'>;
  tax: ReturnType<typeof useReportTaxBox>;
  ips: ReturnType<typeof useReportIpSelf>;
  onFill: (fill: TaxFill) => boolean;
}) {
  const data = ips.ips;
  const part = data ? (
    <IpSelfPart
      ips={data}
      checked={ips.checked}
      onCheck={ips.setChecked}
      period={card.periodFull}
      employeesCalc={tax.box?.result.kind === 'socfund'}
      onFill={onFill}
    />
  ) : null;
  if (tax.box) {
    // Взнос прибавляется к страховым взносам, когда галочка отмечена и он посчитан (прототип ipA).
    const add = ipSelfAdd(data, ips.checked);
    return (
      <ReportTaxBox
        reportId={card.id}
        box={tax.box}
        period={card.periodFull}
        typeShort={card.type.shortName}
        onFill={onFill}
        ips={data ? { add, part } : undefined}
      />
    );
  }
  return part ? (
    <div data-field="" className={TAX_BOX_CLASS}>
      {part}
    </div>
  ) : null;
}
