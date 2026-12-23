'use client';

import {
  CALENDAR_FILE_NAME_MAX,
  CALENDAR_ORDER_NO_MAX,
  CALENDAR_TEXT_MAX,
  calendarFileChanges,
  calendarSum,
  formatDateRu,
  parseCalendarFile,
  type CalendarFile,
  type CalendarFileChange,
  type CalendarFileWarning,
} from '@buhuchet/domain';
import { AdminCalendarChanged, type ProductionCalendarState } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  Field,
  FormGrid,
  Icon,
  inputClass,
  linkButtonClass,
  Modal,
  Note,
  Plate,
  Plates,
  Timeline,
  useToast,
} from '@buhuchet/ui';
import { useId, useState, type DragEvent } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { duesNote, duesShown, spreadText, useDuesPreview } from '../platform-dicts/dues-preview';
import { PDF_MAX_BYTES, pdfText, PdfTextError } from './pdf-text';
import { loadedYear, monthName, numText, useProdCalRefresh, viewOf } from './prod-cal-data';
import { setProdCal } from './prod-cal-store';

const calendar = api.api.admin['platform-dicts'].calendar;

/** Прочитанный приказ: текст уходит на сервер, сравнение показано с календарём `stamp`. */
interface Parsed {
  text: string;
  fileName: string;
  file: CalendarFile;
  changes: CalendarFileChange[];
  stamp: string;
}

function warningText(t: Translate, w: CalendarFileWarning): string {
  if (w.code === 'norm_totals')
    return t('prodcal.file.warn.norm_totals', {
      rows: w.keys.map((k) => t(`prodcal.file.norm.${k}`)).join('; '),
    });
  if (w.code === 'days_mismatch')
    return t('prodcal.file.warn.days_mismatch', {
      months: w.months
        .map((m) =>
          t('prodcal.file.warn.month', {
            m: monthName(t, m.month),
            list: m.list,
            table: m.table,
          }),
        )
        .join('; '),
    });
  return t(`prodcal.file.warn.${w.code}`);
}

/**
 * «Загрузить файл года» (прототип v215 pcalFileDlg): приказ Министерства труда в PDF или его текст,
 * сравнение с нынешним календарём, сколько несданных отчётов получат новый срок, «Загрузить 2027 год».
 * Сам PDF читает браузер и никуда не отправляет; сервер получает текст и разбирает его заново.
 */
export function YearFileDialog({
  state,
  open,
  onClose,
}: {
  state: ProductionCalendarState;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useProdCalRefresh();
  const year = Number(state.today.slice(0, 4));
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [over, setOver] = useState(false);
  const [manual, setManual] = useState(false);
  const [text, setText] = useState('');
  const [orderNo, setOrderNo] = useState('');
  const [orderDate, setOrderDate] = useState('');
  const [busy, setBusy] = useState(false);
  const dues = useDuesPreview(
    'calendar:file',
    parsed ? { text: parsed.text } : null,
    (json, signal) => calendar.file['dues-preview'].$post({ json }, { init: { signal } }),
    parsed ? [parsed.stamp, parsed.file.year, parsed.text.length] : null,
  );

  const take = (raw: string, fileName: string) => {
    if (raw.length > CALENDAR_TEXT_MAX) return setError(t('prodcal.file.err.long'));
    // Управляющие знаки из PDF серверу не нужны; `\f` — граница страниц, для разбора это пробел.
    const clean = raw.replaceAll('\0', '');
    const result = parseCalendarFile(clean);
    if (!result.ok)
      return setError(
        result.error.code === 'no_holidays'
          ? t('prodcal.file.err.no_holidays', { y: result.error.year })
          : t(`prodcal.file.err.${result.error.code}`),
      );
    const { file } = result;
    if (file.year !== year && file.year !== year + 1)
      return setError(t('prodcal.file.err.year', { year: file.year, y: year, next: year + 1 }));
    setError('');
    setParsed({
      text: clean,
      fileName: fileName.slice(0, CALENDAR_FILE_NAME_MAX),
      file,
      changes: calendarFileChanges(state, file),
      stamp: state.admin?.stamp ?? '',
    });
  };

  const read = async (file: File | undefined) => {
    if (!file || reading) return;
    setError('');
    if (file.size > PDF_MAX_BYTES) return setError(t('prodcal.file.err.big'));
    setReading(true);
    try {
      take(await pdfText(await file.arrayBuffer()), file.name);
    } catch (err) {
      setError(t(`prodcal.file.err.${err instanceof PdfTextError ? err.code : 'unreadable'}`));
    } finally {
      setReading(false);
    }
  };

  const back = (message = '') => {
    setParsed(null);
    setError(message);
  };

  const save = async () => {
    if (!parsed || busy) return;
    // Календарь перечитан и стал другим: показанное сравнение уже неверно.
    if (parsed.stamp !== state.admin?.stamp) return back(t('prodcal.file.err.changed'));
    setBusy(true);
    const res = await callApi(() =>
      calendar.file.$post({
        json: {
          text: parsed.text,
          fileName: parsed.fileName,
          orderNo: orderNo.trim(),
          orderDate: orderNo.trim() && orderDate ? orderDate : null,
          stamp: parsed.stamp,
        },
      }),
    );
    setBusy(false);
    if (!res.ok) {
      if (res.error.code === 'calendar_file_changed') {
        refresh();
        return back(t('prodcal.file.err.changed'));
      }
      return toast(errorText(res.error), { bad: true });
    }
    const { recalculated, pending } = AdminCalendarChanged.parse(res.data);
    refresh();
    setProdCal({ year: parsed.file.year, day: null });
    const spread =
      recalculated && dues.dues?.reports === recalculated
        ? t('prodcal.toast.dues', { spread: spreadText(t, dues.dues) })
        : recalculated
          ? t('prodcal.toast.dues_n', { n: recalculated })
          : '';
    toast(
      `${t('prodcal.toast.loaded', { y: parsed.file.year })}${spread}${pending ? `. ${t('pdicts.dues.pending')}` : ''}`,
      { icon: 'calendar' },
    );
    onClose();
  };

  const cancel = (
    <button type="button" className={buttonClass('ghost')} onClick={onClose}>
      {t('btn.cancel')}
    </button>
  );

  if (!parsed) {
    const drop = (e: DragEvent<HTMLLabelElement>) => {
      e.preventDefault();
      setOver(false);
      void read(e.dataTransfer.files[0]);
    };
    return (
      <Modal
        open={open}
        onClose={onClose}
        size="mid"
        dirty={text.trim() !== ''}
        title={t('prodcal.file.title')}
        sub={t('prodcal.file.sub')}
        footer={
          <>
            <div className="flex-1" />
            {cancel}
          </>
        }
      >
        <div className="flex flex-col gap-3" data-pcal-file="">
          {error ? (
            <Note tone="bad" alert>
              {error}
            </Note>
          ) : null}
          <label
            className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-lg border-[1.5px] border-dashed px-4 py-[22px] text-center text-muted focus-within:border-accent hover:border-accent ${over ? 'border-accent bg-row-hover' : 'border-line bg-pane-alt'}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={drop}
          >
            <Icon name="upload" size="lg" />
            <b className="text-ink">{t(reading ? 'prodcal.file.reading' : 'prodcal.file.drop')}</b>
            <span>{t('prodcal.file.drop_hint')}</span>
            <input
              type="file"
              accept=".pdf,application/pdf"
              className="sr-only"
              data-pcal-file-input=""
              disabled={reading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                void read(file);
                e.target.value = '';
              }}
            />
          </label>
          {manual ? (
            <>
              <Field
                id={`${id}-t`}
                label={t('prodcal.file.text')}
                hint={t('prodcal.file.text_hint')}
                full
              >
                {(c) => (
                  <textarea
                    {...c}
                    className={`${inputClass({ multiline: true })} min-h-40`}
                    maxLength={CALENDAR_TEXT_MAX}
                    placeholder={t('prodcal.file.text_ph', { y: year + 1 })}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                  />
                )}
              </Field>
              <button
                type="button"
                data-pcal-read-text=""
                className={`${buttonClass('default')} self-start`}
                onClick={() => take(text, '')}
              >
                {t('prodcal.file.read_text')}
              </button>
            </>
          ) : (
            <button
              type="button"
              data-pcal-paste=""
              className={`${linkButtonClass()} self-start`}
              onClick={() => setManual(true)}
            >
              {t('prodcal.file.paste')}
            </button>
          )}
        </div>
      </Modal>
    );
  }

  const { file, changes } = parsed;
  const total = calendarSum(file.counted);
  const norm = (k: 'd5' | 'h40') => file.norm?.[k].reduce((a, b) => a + b, 0) ?? total[k];
  const reload = !!loadedYear(viewOf(state), file.year);
  const matches = file.norm && !file.warnings.some((w) => w.code === 'days_mismatch');
  const order = file.orderNo
    ? file.orderDate
      ? t('prodcal.file.order_date', { no: file.orderNo, date: formatDateRu(file.orderDate) })
      : t('prodcal.file.order', { no: file.orderNo })
    : '';
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      dirty
      title={t('prodcal.file.year', { y: file.year })}
      sub={
        order
          ? order + (file.replaces ? t('prodcal.file.replaces', { order: file.replaces }) : '')
          : t('prodcal.file.no_order')
      }
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={() => back()}>
            <Icon name="left" size="sm" />
            {t('prodcal.file.back')}
          </button>
          <div className="flex-1" />
          {cancel}
          <button
            type="button"
            data-pcal-file-ok=""
            className={buttonClass('cta')}
            disabled={busy}
            onClick={() => void save()}
          >
            {t('prodcal.file.ok', { y: file.year })}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-pcal-file-preview={file.year}>
        <Plates static>
          <Plate
            id="pcal-file-work"
            icon="briefcase"
            color="green"
            label={t('prodcal.plate.work')}
            value={numText(norm('d5'))}
          />
          <Plate
            id="pcal-file-hol"
            icon="star"
            color="red"
            label={t('prodcal.file.holidays')}
            value={numText(Object.keys(file.holidays).length)}
          />
          <Plate
            id="pcal-file-short"
            icon="clock"
            color="yellow"
            label={t('prodcal.plate.short')}
            value={numText(file.short.length)}
          />
          <Plate
            id="pcal-file-hours"
            icon="gauge"
            color="blue"
            label={t('prodcal.plate.hours')}
            value={numText(Math.round(norm('h40') * 10) / 10)}
          />
        </Plates>
        {file.warnings.map((w) => (
          <Note key={w.code} tone="warn">
            {warningText(t, w)}
          </Note>
        ))}
        {matches ? <Note icon="check">{t('prodcal.file.match')}</Note> : null}
        {file.orderNo ? null : (
          <FormGrid>
            <Field id={`${id}-no`} label={t('prodcal.file.no')} hint={t('prodcal.file.optional')}>
              {(c) => (
                <input
                  {...c}
                  className={inputClass()}
                  maxLength={CALENDAR_ORDER_NO_MAX}
                  value={orderNo}
                  onChange={(e) => setOrderNo(e.target.value)}
                />
              )}
            </Field>
            <Field id={`${id}-dt`} label={t('prodcal.file.date')} hint={t('prodcal.file.optional')}>
              {(c) => (
                <input
                  {...c}
                  type="date"
                  className={inputClass()}
                  value={orderDate}
                  onChange={(e) => setOrderDate(e.target.value)}
                />
              )}
            </Field>
          </FormGrid>
        )}
        <div data-pcal-dues-note="">
          <Note tone={duesShown(dues) ? 'warn' : 'info'} icon="info">
            {duesShown(dues) ? duesNote(t, dues, 'pdicts.cal.dues') : t('prodcal.dues.none')}
          </Note>
        </div>
        <Box title={t('prodcal.file.changes', { n: changes.length })}>
          {changes.length ? (
            <div className="max-h-[260px] overflow-auto">
              <Timeline
                label={t('prodcal.file.changes', { n: changes.length })}
                items={changes.map((c) => ({
                  id: c.date,
                  date: formatDateRu(c.date),
                  time: '',
                  text: c.name,
                  who: c.soft
                    ? t('prodcal.file.change.soft')
                    : t('prodcal.file.change', {
                        from: t(`prodcal.kind.${c.from}`),
                        to: t(`prodcal.kind.${c.to}`),
                      }),
                }))}
              />
            </div>
          ) : (
            <span className="text-faint">
              {t(reload ? 'prodcal.file.same' : 'prodcal.file.same_new')}
            </span>
          )}
        </Box>
        <div className="text-[12px] text-faint">
          {t('prodcal.file.lunar')}
          {reload ? ` ${t('prodcal.file.replace', { y: file.year })}` : ''}
        </div>
      </div>
    </Modal>
  );
}
