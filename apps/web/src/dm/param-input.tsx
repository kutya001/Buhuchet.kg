'use client';

import { bishkekDate, monthTitle, REPORT_STATUSES } from '@buhuchet/domain';
import type { DmParam } from '@buhuchet/shared';
import { inputClass, MonthInput, type FieldControl } from '@buhuchet/ui';
import type { Translate } from '../l10n/translate';
import { outYearOptions } from './param-model';

/** Месяцы года: «01»–«12». */
const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));

/** Поле параметра по типу (прототип `dmParHtml`): дата, месяц, год, статус, «Да / Нет», иначе текст. */
export function ParamInput({
  t,
  param,
  control,
  value,
  onChange,
}: {
  t: Translate;
  param: DmParam;
  control: FieldControl;
  value: string;
  onChange: (v: string) => void;
}) {
  const props = {
    ...control,
    className: inputClass(),
    value,
    'data-dm-par': param.code,
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
  };
  switch (param.type) {
    case 'date':
      return <input type="date" {...props} />;
    case 'month':
      return (
        <MonthInput
          {...control}
          className={inputClass()}
          value={value}
          data-dm-par={param.code}
          onChange={onChange}
        />
      );
    case 'year':
      return (
        <select {...props}>
          {outYearOptions(bishkekDate(new Date()), value).map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      );
    case 'list:status':
      return (
        <select {...props}>
          <option value="">{t('dm.par.all_status')}</option>
          {REPORT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.report.${s}`)}
            </option>
          ))}
        </select>
      );
    case 'list:mon':
      return (
        <select {...props}>
          <option value="">{t('dm.par.whole_year')}</option>
          {MONTHS.map((m) => (
            <option key={m} value={m}>
              {monthTitle(`2027-${m}`).split(' ')[0]}
            </option>
          ))}
        </select>
      );
    case 'bool':
      return (
        <select {...props}>
          <option value="">{t('dm.par.any')}</option>
          <option value="1">{t('dm.out.yes')}</option>
          <option value="0">{t('dm.out.no')}</option>
        </select>
      );
    default:
      return <input type="text" {...props} />;
  }
}
