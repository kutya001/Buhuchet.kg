'use client';

import { formatDateRu, formatMomentRu, formatSom, monthLabel } from '@buhuchet/domain';
import {
  isRecordChanged,
  type ClosingMoveForm,
  ClosingMoved,
  type ClosingRow,
  type ClosingTab,
} from '@buhuchet/shared';
import {
  buttonClass,
  CheckRow,
  Field,
  FormFooter,
  FormGrid,
  Hint,
  inputClass,
  MiniTable,
  Modal,
  Note,
  RecordChangedNotice,
  useToast,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useErrorText, useFailText, useT } from '../../l10n/provider';
import { closingHistoryQuery, moveTasks, reopenMonth, setClosingAccess } from './close-data';
import { monthCap, sectionName, TOTAL_VIEW } from './close-texts';

type MonthSection = ClosingRow['open'][number];
const REASON_MAX = 300;

/** Окно с обязательной причиной: «Открыть декабрь 2026» и «Открыть доступ: Отчёты» (прототип `mcOpenDlg`, `mcAccSet`). */
export function ReasonDialog({
  open,
  onClose,
  onDone,
  doc,
  section,
}: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  doc: { id: string; month: string; version: number };
  /** Раздел; не задан — месяц целиком. */
  section: MonthSection | null;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = section ? sectionName(t, section) : '';

  const save = async () => {
    const why = reason.trim();
    if (!why) return setError(t('mac.reason_bad'));
    setBusy(true);
    const res = section
      ? await setClosingAccess(doc.id, { version: doc.version, section, open: true, reason: why })
      : await reopenMonth(doc.id, doc.version, why);
    setBusy(false);
    if (!res.ok) {
      if (isRecordChanged(res.error)) return setChanged(true);
      return setError(errorText(res.error));
    }
    onClose();
    onDone();
    toast(section ? t('mac.access_opened', { name }) : t('mac.opened'), { icon: 'edit' });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      dirty={reason !== ''}
      title={
        section
          ? t('mac.access_title', { name })
          : t('mac.open_title', { month: monthLabel(doc.month) })
      }
      sub={section ? monthCap(doc.month) : undefined}
      footer={
        <FormFooter
          cancel={t('mac.cancel')}
          okAttr="data-mac-reason-ok"
          label={t(section ? 'mac.access_ok' : 'mac.open_ok')}
          busy={busy || changed}
          onClose={onClose}
          onOk={save}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-mac-reason-form="">
        {changed ? (
          <RecordChangedNotice
            message={t('err.record_changed')}
            reloadLabel={t('form.reload')}
            onReload={() => {
              onClose();
              onDone();
            }}
          />
        ) : null}
        <FormGrid>
          <Field id={`${id}-why`} label={t('mac.reason')} required full error={error}>
            {(control) => (
              <input
                {...control}
                data-mac-reason=""
                maxLength={REASON_MAX}
                placeholder={t('mac.reason_ph')}
                className={inputClass()}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setError(undefined);
                }}
              />
            )}
          </Field>
        </FormGrid>
        <Note>
          {section
            ? t('mac.access_note', { hint: t(`mac.sec.${section}_hint`) })
            : t('mac.open_note')}
        </Note>
      </div>
    </Modal>
  );
}

/** «Перенести задачи» (прототип `mcMoveDlg`): один срок для отмеченных; сделанные заранее не отмечены. */
export function MoveDialog({
  open,
  onClose,
  onDone,
  id: closingId,
  form,
}: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  id: string;
  form: ClosingMoveForm;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const [to, setTo] = useState(form.by);
  const [on, setOn] = useState<ReadonlySet<string>>(
    () => new Set(form.tasks.filter((x) => !x.pending).map((x) => x.id)),
  );
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!to) return setError(t('mac.move.date_bad'));
    if (to < form.min) return setError(t('mac.move.date_min', { date: formatDateRu(form.min) }));
    if (!on.size) return toast(t('mac.move.none'), { icon: 'alert', bad: true });
    setBusy(true);
    const res = await moveTasks(closingId, { to, ids: [...on] });
    setBusy(false);
    if (!res.ok) return setError(errorText(res.error));
    onClose();
    onDone();
    toast(t('mac.move.done', { n: ClosingMoved.parse(res.data).moved }), { icon: 'calendar' });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      title={t('mac.move')}
      sub={t('mac.move.sub', { n: form.tasks.length })}
      footer={
        <FormFooter
          cancel={t('mac.cancel')}
          okAttr="data-mac-move-ok"
          label={t('mac.move.ok')}
          busy={busy}
          onClose={onClose}
          onOk={save}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-mac-move="">
        <FormGrid>
          <Field
            id={`${id}-to`}
            label={t('mac.move.date')}
            hint={t('mac.move.date_hint')}
            required
            full
            error={error}
          >
            {(control) => (
              <input
                {...control}
                type="date"
                data-mac-move-to=""
                min={form.min}
                className={inputClass()}
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setError(undefined);
                }}
              />
            )}
          </Field>
        </FormGrid>
        <div>
          {form.tasks.map((x) => (
            <CheckRow
              key={x.id}
              kind="check"
              checked={on.has(x.id)}
              data-mac-move-task={x.id}
              onChange={(v) =>
                setOn((prev) => {
                  const next = new Set(prev);
                  if (v) next.add(x.id);
                  else next.delete(x.id);
                  return next;
                })
              }
              label={<b>{x.title}</b>}
            >
              <Hint>
                {[
                  x.executor,
                  t('mac.move.due', { date: formatDateRu(x.dueDate) }),
                  x.pending ? t('mac.move.pending') : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Hint>
            </CheckRow>
          ))}
        </div>
        {form.tasks.some((x) => x.pending) ? <Note>{t('mac.move.pending_note')}</Note> : null}
      </div>
    </Modal>
  );
}

/** «История документа» (прототип `mcHistDlg`). */
export function HistoryDialog({
  open,
  onClose,
  doc,
}: {
  open: boolean;
  onClose: () => void;
  doc: { id: string; month: string };
}) {
  const t = useT();
  const failText = useFailText();
  const { data, error } = useQuery(closingHistoryQuery(doc.id));
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={t('mac.hist_title', { month: monthLabel(doc.month) })}
      footer={
        <button type="button" className={buttonClass('cta')} onClick={onClose}>
          {t('mac.done')}
        </button>
      }
    >
      {error ? <Note tone="bad">{failText(error)}</Note> : null}
      {data ? (
        <MiniTable
          label={t('mac.history')}
          empty="—"
          columns={[
            { key: 'at', label: t('mac.hist.when') },
            { key: 'what', label: t('mac.hist.what') },
            { key: 'by', label: t('mac.hist.who') },
            { key: 'why', label: t('mac.hist.why') },
          ]}
          rows={data.items.map((x) => {
            const why =
              x.reason ||
              x.diff
                .map((d) => {
                  const [key, money] = TOTAL_VIEW[d.key as keyof typeof TOTAL_VIEW];
                  const f = (v: number) => (money ? formatSom(v) : String(v));
                  return t('mac.hist.diff', { name: t(key), from: f(d.from), to: f(d.to) });
                })
                .join('; ');
            return {
              key: x.id,
              wide: ['why'],
              cells: {
                at: formatMomentRu(new Date(x.at)),
                what: t(`mac.hist.${x.kind}`, {
                  name: x.section ? sectionName(t, x.section) : '',
                }),
                by: x.by ?? '—',
                why: why || '—',
              },
            };
          })}
        />
      ) : null}
    </Modal>
  );
}

type ExpLine = Extract<ClosingTab, { tab: 'exp' }>['expenses'][number];

/** Из чего сложилась сумма статьи или вида дохода (прототип `maListDlg`). */
export function LineDialog({
  open,
  onClose,
  month,
  line,
}: {
  open: boolean;
  onClose: () => void;
  month: string;
  line: ExpLine;
}) {
  const t = useT();
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={line.name}
      sub={monthCap(month)}
      footer={
        <button type="button" className={buttonClass('cta')} onClick={onClose}>
          {t('mac.done')}
        </button>
      }
    >
      <MiniTable
        label={line.name}
        empty="—"
        columns={[
          { key: 'title', label: t('mac.ops.group') },
          { key: 'date', label: t('mac.ops.date'), width: 110 },
          { key: 'sum', label: t('mac.ops.sum'), numeric: true, width: 130 },
        ]}
        rows={line.rows.map((x, i) => ({
          key: String(i),
          blank: x.date ? [] : ['date'],
          cells: {
            title: x.title,
            date: x.date ? formatDateRu(x.date) : '—',
            sum: formatSom(x.sum),
          },
        }))}
      />
    </Modal>
  );
}
