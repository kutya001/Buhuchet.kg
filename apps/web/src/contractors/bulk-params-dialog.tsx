'use client';

import {
  bishkekDate,
  CP_PARAMS_MAX,
  cpPauseDefault,
  pluralForm,
  type CpParam,
} from '@buhuchet/domain';
import { CpBulkParamsResult } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  Field,
  FormGrid,
  Hint,
  inputClass,
  Modal,
  Note,
  useToast,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import { responsibleOptionsQuery } from '../reports/reports-data';
import { useShell } from '../shell/context';
import {
  contractorsText,
  EMPTY_PARAMS_DRAFT,
  PARAM_OPTIONS,
  paramLabel,
  paramNeed,
  paramsDoneText,
  paramsValues,
  paramValueText,
  shownParams,
  skippedLines,
  type ParamsDraft,
} from './bulk-params-model';
import { formOptionsQuery, useContractorsRefresh } from './contractor-data';

/*
 * «Изменить параметры» у выбранных контрагентов (доработки 03.12.2026, часть Б, П2; прототип v189
 * `cpParamsDlg`): шаг 1 — что изменить (у каждого поля «Не менять», поле без своего права закрыто с
 * «Нужно право «…»», параметра выключенной функции нет), шаг 2 — «Что изменится» и «Пропускаются» по
 * ответу сервера, «Применить» — одним запросом; сервер ещё раз проверяет права, область и функции и
 * считает изменения заново по свежим данным.
 */

const HINT: Partial<Record<CpParam, 'cp.params.hint.svc' | 'cp.params.hint.page'>> = {
  svc: 'cp.params.hint.svc',
  page: 'cp.params.hint.page',
};

export function BulkParamsDialog({
  rows,
  open,
  onClose,
  onDone,
}: {
  rows: readonly { id: string; name: string }[];
  open: boolean;
  onClose: () => void;
  /** После «Применить»: снять галочки списка. */
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useContractorsRefresh();
  const { access } = useShell();
  const id = useId();
  const current = bishkekDate(new Date()).slice(0, 7);
  const [draft, setDraft] = useState<ParamsDraft>(EMPTY_PARAMS_DRAFT);
  const [month, setMonth] = useState(cpPauseDefault(current));
  const [plan, setPlan] = useState<CpBulkParamsResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const shown = shownParams((f) => access.feature(f));
  const need = (p: CpParam) => paramNeed(t, p, (perm) => access.can(perm));
  const open_ = shown.filter((p) => !need(p));
  const values = paramsValues(draft, open_);
  const chosen = open_.filter((p) => draft[p]);
  // Сотрудники для «Ответственного»: форма контрагента — по праву «Создавать и изменять контрагентов»,
  // иначе список для «Назначать отчёты контрагентам» (хватит одного из прав).
  const respOpen = open_.includes('resp');
  const formOptions = useQuery({
    ...formOptionsQuery,
    enabled: respOpen && access.can('createCp'),
  });
  const respOptions = useQuery({
    ...responsibleOptionsQuery,
    enabled: respOpen && !access.can('createCp'),
  });
  const employees = (formOptions.data ?? respOptions.data)?.employees ?? [];
  const n = rows.length;
  // Сервер принимает не больше CP_PARAMS_MAX строк за раз (страница «Все» может дать больше).
  const tooMany = n > CP_PARAMS_MAX;
  const title = t(`cp.params.title.${pluralForm(n)}`, { n });

  /** Запрос окна: без `apply` — «Что изменится», с `apply` — запись. */
  const send = async (apply: boolean) => {
    setBusy(true);
    setError(undefined);
    const res = await callApi(() =>
      api.api.contractors['bulk-params'].$post({
        json: {
          ids: rows.map((r) => r.id),
          values,
          ...(values.svc === 'pause' ? { month } : {}),
          apply,
        },
      }),
    );
    setBusy(false);
    if (!res.ok) {
      setError(errorText(res.error));
      return null;
    }
    return CpBulkParamsResult.parse(res.data);
  };
  const next = async () => {
    const out = await send(false);
    if (out) setPlan(out);
  };
  const apply = async () => {
    const out = await send(true);
    if (!out) return;
    refresh();
    onDone();
    onClose();
    toast(paramsDoneText(t, out));
  };

  if (plan) {
    const skipped = skippedLines(t, plan.skipped);
    return (
      <Modal
        open={open}
        onClose={onClose}
        kind="form"
        size="mid"
        dirty
        title={title}
        sub={t('cp.params.sub_check')}
        footer={
          <>
            <button
              type="button"
              className={buttonClass('ghost')}
              data-cp-params-back=""
              onClick={() => {
                setPlan(null);
                setError(undefined);
              }}
            >
              {t('cp.params.back')}
            </button>
            <div className="flex-1" />
            <button
              type="button"
              className={buttonClass('cta')}
              data-cp-params-apply=""
              disabled={busy || plan.changed === 0}
              onClick={() => void apply()}
            >
              {t('cp.params.apply', { n: plan.changed })}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3" data-cp-params-plan="">
          <Note>{t('cp.params.note')}</Note>
          <Box title={t('cp.params.changes')}>
            <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px]">
              {plan.counts.map((c) => (
                <li key={c.param} data-cp-params-change={c.param}>
                  <b>{paramLabel(t, c.param)}</b>
                  {`: ${paramValueText(t, c.param, draft, month, employees)} — ${contractorsText(t, c.n)}`}
                </li>
              ))}
            </ul>
          </Box>
          {plan.skipped.length ? (
            <Box title={t('cp.params.skipped', { n: plan.skipped.length })}>
              <ul
                className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px]"
                data-cp-params-skipped=""
              >
                {skipped.lines.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
                {skipped.more ? (
                  <li className="text-faint">{t('cp.params.skipped_more', { n: skipped.more })}</li>
                ) : null}
              </ul>
            </Box>
          ) : null}
          {error ? (
            <Note tone="bad" alert>
              {error}
            </Note>
          ) : null}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      dirty={chosen.length > 0}
      title={title}
      sub={t('cp.params.sub')}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <div className="flex-1" />
          <button
            type="button"
            className={buttonClass('cta')}
            data-cp-params-next=""
            disabled={busy || chosen.length === 0 || tooMany}
            onClick={() => void next()}
          >
            {t('cp.params.next')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-cp-params-form="">
        <FormGrid>
          {shown.map((p) => {
            const why = need(p);
            const hint = HINT[p];
            return (
              <Field
                key={p}
                id={`${id}-${p}`}
                label={paramLabel(t, p)}
                full
                hint={why ?? (hint ? t(hint) : undefined)}
              >
                {(c) => (
                  <div className="flex flex-col gap-1.5">
                    <select
                      {...c}
                      data-cp-params={p}
                      disabled={!!why}
                      value={why ? '' : draft[p]}
                      onChange={(e) => {
                        setDraft({ ...draft, [p]: e.target.value });
                        setError(undefined);
                      }}
                      className={`${inputClass()} cursor-pointer`}
                    >
                      <option value="">{t('cp.params.keep')}</option>
                      {p === 'resp'
                        ? employees.map((e) => (
                            <option key={e.id} value={e.id}>
                              {e.shortName}
                            </option>
                          ))
                        : PARAM_OPTIONS[p].map(([v, key]) => (
                            <option key={v} value={v}>
                              {t(key)}
                            </option>
                          ))}
                    </select>
                    {p === 'svc' && draft.svc === 'pause' && !why ? (
                      <input
                        type="month"
                        min={current}
                        aria-label={t('cp.params.opt.svc.pause')}
                        data-cp-params-month=""
                        value={month}
                        onChange={(e) => {
                          // Как в прототипе: прошлый месяц не принимается, остаётся прежний.
                          if (e.target.value >= current) setMonth(e.target.value);
                        }}
                        className={inputClass()}
                      />
                    ) : null}
                  </div>
                )}
              </Field>
            );
          })}
        </FormGrid>
        <Hint>{t('cp.params.hint')}</Hint>
        {tooMany ? (
          <Note tone="warn" data-cp-params-too-many="">
            {t('cp.params.too_many', { max: CP_PARAMS_MAX })}
          </Note>
        ) : null}
        {error ? (
          <Note tone="bad" alert>
            {error}
          </Note>
        ) : null}
      </div>
    </Modal>
  );
}
