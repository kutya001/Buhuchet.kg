'use client';

import {
  addMonths,
  bishkekDate,
  formatSomWithUnit,
  monthLabel,
  monthLabelGen,
  monthOf,
  reregAtOnce,
  reregWithFrom,
  REREG_MONTHS_AHEAD,
  REREG_REASON_MAX,
  type YearMonth,
} from '@buhuchet/domain';
import { ReregPreview, type Contractor, type ReregLink } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CheckRow,
  ConfirmDialog,
  Field,
  FormGrid,
  Icon,
  inputClass,
  linkButtonClass,
  MonthInput,
  Note,
  useToast,
} from '@buhuchet/ui';
import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, apiFailure, callApi } from '../api-client';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { useShell } from '../shell/context';
import { openContractorCard } from './card-store';
import { useContractorsRefresh } from './contractor-data';
import {
  reregErrors,
  reregNeedsReason,
  type ReregField,
  type ReregState,
} from './contractor-rereg-model';
import { useSeatGuard } from './seat-dialog';
import { ServiceImpactBox } from './service-impact';
import { contractorInfoQuery } from './since';

/*
 * «Перерегистрация (новый ИНН)» (доработки 26.12.2026, П6; прототип modules/rereg.js): блок «Старая карточка» над
 * формой нового контрагента и плашки «Теперь», «Раньше», «в архив после …» в карточке. Что изменится у старой
 * карточки, считает сервер.
 */

const reregPreviewQuery = (id: string, till: YearMonth | null) =>
  queryOptions({
    // Не под ключом «contractors»: после сохранения списки обновляются, а расчёт закрытого окна — нет.
    queryKey: ['rereg-preview', id, till],
    queryFn: async () => {
      const res = await api.api.contractors[':id']['rereg-preview'].$post({
        param: { id },
        json: { till },
      });
      if (!res.ok) throw await apiFailure(res);
      return ReregPreview.parse(await res.json());
    },
    placeholderData: keepPreviousData,
    staleTime: 0,
    retry: false,
  });

/** Правила месяцев старой карточки и расчёт сервера; `old` null — форма обычного нового контрагента. */
export function useRereg(old: Contractor | null, state: ReregState | null) {
  const t = useT();
  const { access } = useShell();
  const current = monthOf(bishkekDate(new Date()));
  const start = useQuery({
    ...reregPreviewQuery(old?.id ?? '', null),
    enabled: !!old,
  }).data?.start;
  const cx = {
    current,
    start: start ?? (old ? monthOf(old.startDate) : current),
    oneOff: old?.kind === 'oneoff',
    past: access.can('tariff'),
  };
  const errors = state ? reregErrors(state, cx, t) : {};
  const preview = useQuery({
    ...reregPreviewQuery(old?.id ?? '', errors.till || !state ? null : state.till),
    enabled: !!old,
  });
  return { cx, errors, preview };
}

/** «Последний месяц обслуживания: …» и остальные строки «Что изменится у старой карточки». */
function impactLines(
  t: Translate,
  till: YearMonth,
  x: NonNullable<ReregPreview['impact']>,
): string[] {
  const money = (amount: number) => ({ amount: formatSomWithUnit(amount) });
  return [
    `${t('rereg.i.last', { month: monthLabel(till) })}, ${t(x.archived ? 'rereg.i.last_now' : 'rereg.i.last_later')}`,
    ...(x.reports ? [t('rereg.i.reports', { n: x.reports })] : []),
    ...(x.debt > 0 ? [t('rereg.i.debt', money(x.debt))] : []),
    ...(x.advance > 0 ? [t('rereg.i.advance', money(x.advance))] : []),
    ...(x.tax > 0 ? [t('rereg.i.tax', money(x.tax))] : []),
    t('rereg.i.not_moved'),
  ];
}

/** Блок «Старая карточка» в форме (прототип `reregBox`). */
export function ReregBox({
  old,
  state,
  cx,
  preview,
  invalid,
  errors,
  fieldId,
  onChange,
  onRegdocs,
}: {
  old: Contractor;
  state: ReregState;
  cx: ReturnType<typeof useRereg>['cx'];
  preview: ReturnType<typeof useRereg>['preview'];
  /** Месяц старой карточки не подходит: вместо расчёта — «Укажите месяц». */
  invalid: boolean;
  /** Ошибки после «Сохранить» и ответы сервера. */
  errors: Partial<Record<ReregField, string>>;
  fieldId: (field: ReregField) => string;
  onChange: (patch: Partial<ReregState>, field: ReregField) => void;
  /** «Заполнить из свидетельства»; нет — форма уже заполнена из документов. */
  onRegdocs: (() => void) | undefined;
}) {
  const t = useT();
  const failText = useFailText();
  const { from, till } = state;
  const max = addMonths(cx.current, REREG_MONTHS_AHEAD);
  const chats = preview.data?.chats ?? [];
  const impact = invalid ? null : preview.data?.impact;
  const service = impact?.service;
  const changes =
    service &&
    (service.refusal ||
      service.notRequired ||
      service.submitted.length ||
      service.fee?.rows.length);
  return (
    <div className="mb-[18px]" data-rereg="">
      <Box
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 grow">{t('rereg.old', { name: old.name })}</span>
            {onRegdocs ? (
              <button
                type="button"
                className={`${buttonClass('default', 'sm')} max-md:min-h-11`}
                data-rereg-docs=""
                onClick={onRegdocs}
              >
                <Icon name="upload" size="sm" />
                {t('rereg.regdocs')}
              </button>
            ) : null}
          </span>
        }
      >
        <FormGrid>
          <Field
            id={fieldId('rereg.from')}
            label={t(cx.oneOff ? 'rereg.from_oneoff' : 'rereg.from')}
            required
            hint={t('rereg.from_hint')}
            error={errors['rereg.from']}
          >
            {(control) => (
              <MonthInput
                {...control}
                data-rereg-from=""
                className={inputClass()}
                value={from}
                min={cx.past ? cx.start : cx.current}
                max={max}
                onChange={(v) => onChange(v ? reregWithFrom(state, v) : { from: v }, 'rereg.from')}
              />
            )}
          </Field>
          <Field
            id={fieldId('till')}
            label={t('rereg.till')}
            required
            hint={t(till && reregAtOnce(till, cx.current) ? 'rereg.till_now' : 'rereg.till_later')}
            error={errors.till}
          >
            {(control) => (
              <MonthInput
                {...control}
                data-rereg-till=""
                className={inputClass()}
                value={till}
                max={max}
                onChange={(v) => onChange({ till: v }, 'till')}
              />
            )}
          </Field>
          {reregNeedsReason(state, cx) ? (
            <Field
              id={fieldId('reregReason')}
              label={t('rereg.reason')}
              required
              full
              hint={t('rereg.reason_hint')}
              error={errors.reregReason}
            >
              {(control) => (
                <input
                  {...control}
                  data-rereg-reason=""
                  className={inputClass()}
                  value={state.reason}
                  maxLength={REREG_REASON_MAX}
                  placeholder={t('rereg.reason_ph')}
                  onChange={(e) => onChange({ reason: e.target.value }, 'reregReason')}
                />
              )}
            </Field>
          ) : null}
          {from && till && from <= till ? (
            <div className="col-span-full" data-rereg-overlap="">
              <Note tone="warn" icon="alert">
                {t('rereg.overlap', {
                  months:
                    from === till ? monthLabel(from) : `${monthLabel(from)} – ${monthLabel(till)}`,
                })}
              </Note>
            </div>
          ) : null}
          {chats.length ? (
            <div className="col-span-full" data-rereg-chat="">
              <CheckRow
                checked={state.moveChat}
                onChange={(on) => onChange({ moveChat: on }, 'till')}
                label={t('rereg.chat')}
              >
                {t('rereg.chat_hint', { names: chats.join(', ') })}
              </CheckRow>
            </div>
          ) : null}
        </FormGrid>
        <details open className="group mt-3" data-rereg-impact="">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[13px] font-semibold max-md:min-h-11 [&::-webkit-details-marker]:hidden">
            <Icon name="right" size="sm" className="transition-transform group-open:rotate-90" />
            {t('rereg.impact')}
          </summary>
          {invalid ? (
            <span className="text-faint">{t('rereg.impact_month')}</span>
          ) : preview.error ? (
            <span className="text-[12.5px] text-danger">{failText(preview.error)}</span>
          ) : impact ? (
            <div className="mt-1.5 flex flex-col gap-3">
              <ul className="m-0 list-disc space-y-1 pl-4 text-[13px]">
                {impactLines(t, till, impact).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {changes ? <ServiceImpactBox items={[service]} failed={false} /> : null}
            </div>
          ) : null}
        </details>
      </Box>
    </div>
  );
}

/** Плашки перерегистрации карточки (прототип `reregHtml`): ссылку видит тот, кому доступна вторая карточка. */
export function ReregPlates({ c }: { c: Contractor }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useContractorsRefresh();
  const seat = useSeatGuard();
  const { access } = useShell();
  const rereg = useQuery(contractorInfoQuery(c.id)).data?.rereg;
  const [ask, setAsk] = useState(false);
  if (!rereg) return null;
  const { previous, next, closingMonth } = rereg;
  const waits = closingMonth !== null && c.serviceStatus !== 'archived';
  const link = (label: 'rereg.next' | 'rereg.previous', x: ReregLink) => (
    <span>
      {t(label)}:{' '}
      <button
        type="button"
        className={linkButtonClass()}
        data-rereg-go={x.id}
        onClick={() => openContractorCard({ id: x.id })}
      >
        {x.name}
      </button>
      {x.archived ? <span className="text-faint"> {t('rereg.archived')}</span> : null}
    </span>
  );
  const keep = async () => {
    const res = await callApi(() =>
      api.api.contractors[':id']['rereg-keep'].$post({ param: { id: c.id } }),
    );
    refresh();
    if (res.ok) return toast(t('rereg.kept'));
    if (seat.fromError(res.error)) return;
    toast(errorText(res.error), { icon: 'alert', bad: true });
  };
  return (
    <>
      {waits ? (
        <div data-rereg-plate="">
          <Note icon="repeat">
            <b>{t('rereg.plate', { month: monthLabelGen(closingMonth) })}</b>
            {next ? <div>{link('rereg.next', next)}</div> : null}
            {access.can('cpArchive') && access.can('createCp') ? (
              <div className="mt-2">
                <button
                  type="button"
                  className={`${buttonClass('default', 'sm')} max-md:min-h-11`}
                  data-rereg-keep=""
                  onClick={() => setAsk(true)}
                >
                  {t('rereg.keep')}
                </button>
              </div>
            ) : null}
          </Note>
        </div>
      ) : next ? (
        <Note icon="repeat">{link('rereg.next', next)}</Note>
      ) : null}
      {previous ? <Note icon="repeat">{link('rereg.previous', previous)}</Note> : null}
      <ConfirmDialog
        open={ask}
        onClose={() => setAsk(false)}
        title={t('rereg.keep_title')}
        text={t('rereg.keep_text', {
          name: c.name,
          month: closingMonth ? monthLabelGen(closingMonth) : '',
        })}
        ok={t('rereg.keep')}
        onConfirm={() => void keep()}
      />
      {seat.node}
    </>
  );
}
