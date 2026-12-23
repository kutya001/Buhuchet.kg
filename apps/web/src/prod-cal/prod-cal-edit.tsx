'use client';

import {
  CALENDAR_EDIT_KINDS,
  CALENDAR_NAME_MAX,
  calendarEditKindOf,
  calendarNeedsName,
  calendarPut,
  calendarPutProblems,
  isIsoDate,
  type CalendarEditKind,
  type CalendarPutProblem,
  type IsoDate,
  type UiTextKey,
} from '@buhuchet/domain';
import {
  AdminCalendarChanged,
  AdminCalendarDayForm,
  type ProductionCalendarState,
} from '@buhuchet/shared';
import { buttonClass, Field, FormGrid, inputClass, Modal, Note, useToast } from '@buhuchet/ui';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import { duesNote, duesShown, spreadText, useDuesPreview } from '../platform-dicts/dues-preview';
import { dayText, useProdCalRefresh, viewOf } from './prod-cal-data';
import { setProdCal } from './prod-cal-store';

const calendar = api.api.admin['platform-dicts'].calendar;

type FieldName = 'date' | 'kind' | 'name';
/** Поле окна и текст по коду отказа — один и тот же до отправки и в ответе сервера. */
const PROBLEM: Readonly<Record<CalendarPutProblem, [FieldName, UiTextKey]>> = {
  date_year: ['date', 'prodcal.err.year'],
  not_saturday: ['kind', 'prodcal.err.saturday'],
  name_required: ['name', 'prodcal.err.name'],
};

/**
 * «Изменить день календаря» (прототип v215 pcalEditDlg): любой из семи видов дня на одну дату текущего
 * или следующего года; сколько несданных отчётов получат новый срок — видно до сохранения.
 */
export function DayEditDialog({
  state,
  date: initial,
  kind: preset,
  open,
  onClose,
  onSaved,
}: {
  state: ProductionCalendarState;
  date: IsoDate;
  /** Сразу выбранный вид («Сделать обычным днём»). */
  kind?: CalendarEditKind;
  open: boolean;
  onClose: () => void;
  /** Сохранено: каким стал день («Нерабочий праздничный день, Нооруз»). */
  onSaved?: (date: IsoDate, text: string) => void;
}) {
  const t = useT();
  const id = useId();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useProdCalRefresh();
  const view = useMemo(() => viewOf(state), [state]);
  const year = Number(state.today.slice(0, 4));
  const years = { y: year, next: year + 1 };
  const valid = (d: string) => isIsoDate(d) && [year, year + 1].includes(Number(d.slice(0, 4)));
  const nameOf = (d: IsoDate) => (view.kind(d) === 'work' ? '' : view.name(d));
  const [date, setDate] = useState<string>(initial);
  const [kind, setKind] = useState<CalendarEditKind>(
    () => preset ?? calendarEditKindOf(view, initial),
  );
  const [name, setName] = useState(() => nameOf(initial));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const ok = valid(date);
  const needName = calendarNeedsName(kind);

  // Предпросмотр сроков: название на срок не влияет — пока его нет, уходит вид дня.
  const probe = AdminCalendarDayForm.safeParse({
    date,
    kind,
    name: needName ? name.trim() || t(`prodcal.kind.${kind}` as UiTextKey) : '',
  });
  const problems = (n: string) =>
    ok ? calendarPutProblems({ date, kind, name: n }, [year, year + 1]) : (['date_year'] as const);
  const previewable = probe.success && !problems(probe.data.name).length;
  const dues = useDuesPreview(
    'calendar:day',
    previewable ? probe.data : null,
    (json, signal) => calendar.day['dues-preview'].$post({ json }, { init: { signal } }),
    previewable ? [date, kind] : null,
  );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const value = { date, kind, name: needName ? name.trim() : '' };
    const found = problems(value.name);
    if (found.length) {
      setErrors(Object.fromEntries(found.map((p) => [PROBLEM[p][0], t(PROBLEM[p][1], years)])));
      return;
    }
    setBusy(true);
    const res = await callApi(() => calendar.day.$post({ json: value }));
    setBusy(false);
    if (!res.ok) {
      const code = res.error.code.replace(/^calendar_/, '') as CalendarPutProblem;
      const known = PROBLEM[code];
      if (known) return setErrors({ [known[0]]: t(known[1], years) });
      return toast(errorText(res.error), { bad: true });
    }
    const { recalculated, pending } = AdminCalendarChanged.parse(res.data);
    refresh();
    setProdCal({ day: date, year: Number(date.slice(0, 4)) });
    const spread =
      recalculated && dues.dues?.reports === recalculated
        ? t('prodcal.toast.dues', { spread: spreadText(t, dues.dues) })
        : recalculated
          ? t('prodcal.toast.dues_n', { n: recalculated })
          : '';
    toast(`${t('prodcal.toast.saved')}${spread}${pending ? `. ${t('pdicts.dues.pending')}` : ''}`, {
      icon: 'calendar',
    });
    onSaved?.(date, dayText(t, viewOf({ ...state, ...asState(state, value) }), date));
    onClose();
  };
  const formId = `${id}-form`;
  const change = (field: FieldName) => {
    setDirty(true);
    if (Object.keys(errors).length) setErrors((e) => ({ ...e, [field]: undefined }));
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      dirty={dirty}
      title={t('prodcal.edit.title')}
      sub={ok ? t('prodcal.edit.now', { now: dayText(t, view, date) }) : undefined}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="submit"
            form={formId}
            data-pcal-save=""
            className={buttonClass('cta')}
            disabled={busy}
          >
            {t('btn.save')}
          </button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={(e) => void submit(e)} data-pcal-edit-form="">
        <FormGrid>
          <Field id={`${id}-d`} label={t('prodcal.edit.date')} required error={errors.date}>
            {(c) => (
              <input
                {...c}
                type="date"
                className={inputClass()}
                min={`${year}-01-01`}
                max={`${year + 1}-12-31`}
                value={date}
                onChange={(e) => {
                  const d = e.target.value;
                  setDate(d);
                  change('date');
                  if (!valid(d)) return;
                  setKind(calendarEditKindOf(view, d));
                  setName(nameOf(d));
                }}
              />
            )}
          </Field>
          <Field id={`${id}-k`} label={t('prodcal.edit.kind')} required error={errors.kind}>
            {(c) => (
              <select
                {...c}
                className={`${inputClass()} cursor-pointer`}
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as CalendarEditKind);
                  change('kind');
                }}
              >
                {CALENDAR_EDIT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`prodcal.edit.kind.${k}`)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {needName ? (
            <Field id={`${id}-n`} label={t('prodcal.edit.name')} required full error={errors.name}>
              {(c) => (
                <input
                  {...c}
                  className={inputClass()}
                  maxLength={CALENDAR_NAME_MAX}
                  placeholder={t('prodcal.edit.name_ph')}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    change('name');
                  }}
                />
              )}
            </Field>
          ) : null}
        </FormGrid>
        <div className="mt-3 flex flex-col gap-2" data-pcal-dues-note="">
          <Note tone={previewable && duesShown(dues) ? 'warn' : 'info'} icon="info">
            {!ok
              ? t('prodcal.edit.need_date')
              : !previewable
                ? t('pdicts.dues.later')
                : duesShown(dues)
                  ? duesNote(t, dues, 'pdicts.cal.dues')
                  : t('prodcal.dues.none')}
          </Note>
          <div className="text-[12px] text-faint">{t('prodcal.edit.hint')}</div>
        </div>
      </form>
    </Modal>
  );
}

/** Календарь после правки — каким его увидят после перечитывания. */
function asState(
  state: ProductionCalendarState,
  v: { date: IsoDate; kind: CalendarEditKind; name: string },
): Pick<ProductionCalendarState, 'entries' | 'years'> {
  const after = calendarPut(state, v.date, v.kind, v.name);
  return { entries: [...after.entries], years: [...after.years] };
}
