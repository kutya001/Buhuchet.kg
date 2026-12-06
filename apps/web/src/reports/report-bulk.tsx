'use client';

import { ReportBulkResult, type ReportRow } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  Field,
  Icon,
  inputClass,
  linkButtonClass,
  Modal,
  Note,
  useToast,
  type IconName,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import {
  BULK_SKIP_SHOWN,
  bulkDoneText,
  bulkWhyText,
  reportsCount,
  reportsGen,
  type BulkSplit,
} from './report-bulk-model';
import { responsibleOptionsQuery } from './reports-data';

/** Окно массового действия: подходящие и пропущенные, как снять галочки и обновить список. */
export interface BulkDialogProps {
  split: BulkSplit<ReportRow>;
  open: boolean;
  onClose: () => void;
  /** После ответа сервера (успех или отказ): снять галочки и перечитать списки. */
  onDone: () => void;
}

/** Строка пропущенного (прототип `nm`): «Контрагент · Отчёт · Период — причина». */
const rowName = (r: ReportRow) => `${r.contractor.name} · ${r.type.shortName} · ${r.periodLabel}`;

/** «Пропускаются · N» с причиной у каждого (прототип: до 40 строк и «и ещё N»). */
function SkippedBox({ t, split }: { t: Translate; split: BulkSplit<ReportRow> }) {
  const n = split.skipped.length;
  if (!n) return null;
  return (
    <div data-report-bulk-skipped="">
      <Box title={t('report.bulk.skipped', { n })}>
        <ul className="m-0 flex flex-col gap-1 pl-5 text-[13px]">
          {split.skipped.slice(0, BULK_SKIP_SHOWN).map(({ row, why }) => (
            <li key={row.id}>
              {rowName(row)} — {bulkWhyText(t, why)}
            </li>
          ))}
          {n > BULK_SKIP_SHOWN ? (
            <li className="text-muted">{t('report.bulk.more', { n: n - BULK_SKIP_SHOWN })}</li>
          ) : null}
        </ul>
      </Box>
    </div>
  );
}

function BulkFooter({
  t,
  onClose,
  label,
  icon,
  busy,
  onOk,
}: {
  t: Translate;
  onClose: () => void;
  label: string;
  icon: IconName;
  busy: boolean;
  onOk: () => void;
}) {
  return (
    <>
      <button type="button" className={buttonClass('ghost')} onClick={onClose}>
        {t('btn.cancel')}
      </button>
      <button
        type="button"
        data-report-ok=""
        className={buttonClass('cta')}
        disabled={busy}
        onClick={onOk}
      >
        <Icon name={icon} size="sm" />
        {label}
      </button>
    </>
  );
}

const items = (rows: ReportRow[]) => rows.map((r) => ({ id: r.id, version: r.version }));

/** Массовое «Не требуется» (прототип v195 `repNaDlg`). */
export function ReportBulkNaDialog({ split, open, onClose, onDone }: BulkDialogProps) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const n = split.ok.length;

  const submit = async () => {
    setBusy(true);
    const res = await callApi(() =>
      api.api.reports['not-required'].$post({ json: { items: items(split.ok) } }),
    );
    setBusy(false);
    const out = res.ok ? ReportBulkResult.safeParse(res.data) : null;
    onDone();
    if (!res.ok) return void toast(errorText(res.error), { bad: true });
    if (!out?.success) return void toast(t('err.unknown'), { bad: true });
    onClose();
    const skipped = out.data.skipped + split.skipped.length;
    if (!out.data.done) return void toast(t('report.bulk.na_none'), { bad: true, icon: 'alert' });
    toast(bulkDoneText(t, 'na', out.data.done, skipped), { icon: 'ban' });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="message"
      size="mid"
      title={t('report.bulk.na_title', { n: reportsCount(t, n) })}
      footer={
        <BulkFooter
          t={t}
          onClose={onClose}
          label={t('report.not_required.ok')}
          icon="ban"
          busy={busy}
          onOk={() => void submit()}
        />
      }
    >
      <div className="flex flex-col gap-3" data-report-bulk="na">
        <p className="m-0">{t('report.bulk.na_text')}</p>
        <SkippedBox t={t} split={split} />
      </div>
    </Modal>
  );
}

/** Массово «Сменить ответственного» (прототип v195 `repRespDlg`; ТЗ ed311, П9). */
export function ReportBulkRespDialog({ split, open, onClose, onDone }: BulkDialogProps) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const failText = useFailText();
  const id = useId();
  const people = useQuery(responsibleOptionsQuery);
  // Один и тот же ответственный у всех подходящих — он и выбран (прототип `one`).
  const same = new Set(split.ok.map((r) => r.responsible?.id ?? ''));
  const one = same.size === 1 ? [...same][0]! : '';
  const [picked, setPicked] = useState(one);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const n = split.ok.length;
  const employees = people.data?.employees ?? [];

  const submit = async () => {
    const to = employees.find((e) => e.id === picked);
    if (!to) return setError(t('report.bulk.resp_pick'));
    setBusy(true);
    const res = await callApi(() =>
      api.api.reports.responsible.$post({
        json: { items: items(split.ok), responsibleEmployeeId: to.id },
      }),
    );
    setBusy(false);
    const out = res.ok ? ReportBulkResult.safeParse(res.data) : null;
    onDone();
    if (!res.ok) return void toast(errorText(res.error), { bad: true });
    if (!out?.success) return void toast(t('err.unknown'), { bad: true });
    onClose();
    toast(bulkDoneText(t, 'resp', out.data.done, out.data.skipped + split.skipped.length), {
      icon: 'user',
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      dirty={picked !== one}
      title={t('report.bulk.resp_title', { n: reportsGen(t, n) })}
      footer={
        <BulkFooter
          t={t}
          onClose={onClose}
          label={t('report.bulk.resp_ok')}
          icon="user"
          busy={busy || !people.data}
          onOk={() => void submit()}
        />
      }
    >
      <div className="flex flex-col gap-3" data-report-bulk="resp">
        <Field id={`${id}-emp`} label={t('report.bulk.resp_field')} required error={error}>
          {(control) => (
            <select
              {...control}
              data-report-bulk-emp=""
              className={`${inputClass()} cursor-pointer`}
              value={picked}
              onChange={(e) => {
                setPicked(e.target.value);
                setError('');
              }}
            >
              <option value="" />
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.shortName}
                </option>
              ))}
            </select>
          )}
        </Field>
        {people.isError ? (
          // Список сотрудников не загрузился — «Повторить», иначе кнопка недоступна до перезагрузки
          // страницы (аудит 06.12, Н-16). ОТКЛОНЕНИЕ: docs/deviations.md#Э-2
          <Note tone="bad">
            {failText(people.error)}{' '}
            <button
              type="button"
              data-report-bulk-retry=""
              className={linkButtonClass()}
              disabled={people.isFetching}
              onClick={() => void people.refetch()}
            >
              {t('grid.retry')}
            </button>
          </Note>
        ) : null}
        <Note>{t('report.bulk.resp_note')}</Note>
        <SkippedBox t={t} split={split} />
      </div>
    </Modal>
  );
}
