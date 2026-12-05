'use client';

import { REPORT_DROP_DEFAULT, type ReportDrop, type ReportDropCounts } from '@buhuchet/shared';
import { buttonClass, CheckRow, Hint, Modal } from '@buhuchet/ui';
import { useState, type ReactNode } from 'react';
import { useT } from '../l10n/provider';

/*
 * Снятие отчёта у контрагента и уже созданные отчёты (ТЗ «Доработки 05.12.2026», П1–П5; прототип v193
 * `pkDropBox`, `pkConfirm`, `unassignDlg`): одно окно-подтверждение с блоком «Что сделать с уже созданными
 * отчётами» для «Подбора отчётов», «По статусу … не нужны» → «Снять» и «Снять назначение». Числа считает
 * сервер (`ReportDropCounts`), удаляет — тоже он, по правилу на момент сохранения (П8).
 */

type Translate = ReturnType<typeof useT>;

/** Сколько останется «с движением» при отмеченных галочках (прототип: `keep` в `pkDropBox`). */
export const dropKept = (counts: ReportDropCounts, drop: ReportDrop) =>
  (drop.cur ? counts.keepCur : 0) + (drop.past ? counts.keepPast : 0);

/** «НДС — 2, Соцфонд — 1» под галочкой (прототип `pkByT`): только когда снимается несколько видов. */
export function dropByType(
  counts: ReportDropCounts,
  part: 'cur' | 'past',
  name: (code: string) => string,
  t: Translate,
): string {
  if (counts.byType.length < 2) return '';
  return counts.byType
    .filter((x) => x[part] > 0)
    .map((x) => t('report.drop.by_type', { type: name(x.code), n: x[part] }))
    .join(', ');
}

/** «удалено отчётов «К сдаче»: 3, из них за прошлые периоды: 1» (прототип `pkDelTxt`); 0 — пусто. */
export function droppedText(t: Translate, deleted: number, past: number): string {
  if (!deleted) return '';
  return (
    t('report.drop.deleted', { n: deleted }) +
    (past ? t('report.drop.deleted_past', { m: past }) : '')
  );
}

/**
 * Блок «Что сделать с уже созданными отчётами» (прототип `pkDropBox`): галочка с числом 0 не
 * показывается; нечего убирать — «Созданных отчётов, которые можно убрать, нет»; «Остаются N» — по
 * отмеченным галочкам.
 */
export function ReportDropBox({
  counts,
  drop,
  onChange,
  name,
}: {
  counts: ReportDropCounts;
  drop: ReportDrop;
  onChange: (drop: ReportDrop) => void;
  /** Короткое название вида по коду — для разбивки по видам. */
  name: (code: string) => string;
}) {
  const t = useT();
  const kept = dropKept(counts, drop);
  const row = (part: 'cur' | 'past', label: string) => {
    if (!counts[part]) return null;
    const byType = dropByType(counts, part, name, t);
    return (
      <CheckRow
        kind="check"
        checked={drop[part]}
        onChange={(on) => onChange({ ...drop, [part]: on })}
        label={label}
        data-report-drop={part}
      >
        {byType ? <Hint>{byType}</Hint> : null}
      </CheckRow>
    );
  };
  return (
    // Прототип: `box flat pk-drop` — рамка на фоне `--pane-alt`.
    <section
      className="flex min-w-0 flex-col gap-1 rounded-xl border border-line bg-pane-alt px-4 py-3.5"
      data-report-drop-box=""
    >
      <p className="m-0 mb-1 text-ink">
        <b>{t('report.drop.title')}</b>
      </p>
      {counts.cur || counts.past ? (
        <div className="flex flex-col">
          {row('cur', t('report.drop.cur', { n: counts.cur }))}
          {row('past', t('report.drop.past', { n: counts.past }))}
        </div>
      ) : (
        <Hint>{t('report.drop.none')}</Hint>
      )}
      {!drop.cur && counts.cur ? (
        <div className="mt-1" data-report-drop-cur-off="">
          <Hint>{t('report.drop.cur_off')}</Hint>
        </div>
      ) : null}
      {kept ? (
        <div className="mt-1" data-report-drop-kept={kept}>
          <Hint>{t('report.drop.kept', { n: kept })}</Hint>
        </div>
      ) : null}
    </section>
  );
}

/**
 * Окно-подтверждение с блоком «Что сделать с уже созданными отчётами» (прототип `pkConfirm`,
 * `unassignDlg`: `openModal` с `noMax`). Галочки — свои у каждого открытия (по умолчанию — текущий и
 * будущие периоды, П1); без `counts` (снимать нечего) — только текст.
 */
export function DropConfirmDialog({
  open,
  onClose,
  title,
  text,
  counts,
  name,
  ok,
  danger,
  onConfirm,
  ...data
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  text: ReactNode;
  counts: ReportDropCounts | null;
  name: (code: string) => string;
  ok: string;
  danger: boolean;
  onConfirm: (drop: ReportDrop) => void;
} & { [attr: `data-${string}`]: string | undefined }) {
  const t = useT();
  const [drop, setDrop] = useState<ReportDrop>(REPORT_DROP_DEFAULT);
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="message"
      quick
      title={title}
      footer={
        <>
          <button type="button" onClick={onClose} className={buttonClass('ghost')}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            data-report-drop-ok=""
            className={buttonClass(danger ? 'danger' : 'cta')}
            onClick={() => {
              onClose();
              onConfirm(drop);
            }}
          >
            {ok}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3" {...data}>
        <div className="m-0 leading-[1.55] text-muted">{text}</div>
        {counts ? (
          <ReportDropBox counts={counts} drop={drop} onChange={setDrop} name={name} />
        ) : null}
      </div>
    </Modal>
  );
}
