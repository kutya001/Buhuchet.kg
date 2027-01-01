'use client';

import type { FirmAccountKey } from '@buhuchet/shared';
import { Field, inputClass } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { ApiFailure } from '../../api-client';
import { useErrorText, useT } from '../../l10n/provider';
import { useShell } from '../../shell/context';
import { firmPayAccountsQuery } from '../money-data';

/*
 * «Куда поступили» в окнах оплаты разовой услуги и проекта и «С какого счёта выдали» в «Списать бонус»
 * (доработки 01.01.2027, И4; прототип v229 maAccFld): только когда включён «Управленческий учёт».
 */

export interface PayAccount {
  value: string;
  set: (key: string) => void;
  /** Часть запроса: счёт или ничего. */
  body: { account?: FirmAccountKey };
  shown: boolean;
  items: readonly { key: string; name: string }[];
  empty: boolean;
  /** Счета ещё не пришли: сохранять рано — оплата молча осталась бы «Без счёта». */
  pending: boolean;
  error: unknown;
}

/** `empty` — можно не указывать счёт (бонус); `start: 'none'` — сначала не указан. */
export function usePayAccount(o: { empty?: boolean; start?: 'main' | 'none' } = {}): PayAccount {
  const shown = useShell().access.feature('mgmt');
  const { data, error } = useQuery({ ...firmPayAccountsQuery, enabled: shown });
  const [chosen, setChosen] = useState<string | null>(null);
  const value = chosen ?? (o.start === 'none' ? '' : (data?.main ?? ''));
  return {
    value,
    set: setChosen,
    body: shown && value ? { account: value as FirmAccountKey } : {},
    shown: shown && (data !== undefined || error !== null),
    items: data?.items ?? [],
    empty: o.empty ?? false,
    pending: shown && data === undefined,
    error: data ? null : error,
  };
}

export function PayAccountField({ account, out }: { account: PayAccount; out?: boolean }) {
  const t = useT();
  const id = useId();
  const errorText = useErrorText();
  if (!account.shown) return null;
  return (
    <Field
      id={`${id}-account`}
      label={t(out ? 'ma.from.label' : 'ma.to.label')}
      hint={out ? t('ma.from.hint') : undefined}
      full
      error={
        account.error
          ? errorText(
              account.error instanceof ApiFailure
                ? account.error.error
                : { code: 'unknown', message: '' },
            )
          : undefined
      }
    >
      {(control) => (
        <select
          {...control}
          data-pay-account=""
          className={inputClass()}
          value={account.value}
          onChange={(e) => account.set(e.target.value)}
        >
          {account.empty ? <option value="">{t('ma.from.none')}</option> : null}
          {account.items.map((a) => (
            <option key={a.key} value={a.key}>
              {a.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
