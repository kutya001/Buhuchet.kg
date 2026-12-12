'use client';

import { bishkekDate, formatDateRu, monthLabel, monthLabelGen } from '@buhuchet/domain';
import {
  ContractorPlacePast,
  ContractorPlaceSaved,
  isRecordChanged,
  type Contractor,
  type ContractorPlace,
  type TaxOffice,
} from '@buhuchet/shared';
import {
  CheckRow,
  Field,
  FormFooter,
  FormGrid,
  inputClass,
  linkButtonClass,
  Modal,
  MonthInput,
  Note,
  RecordChangedNotice,
  Tag,
  useToast,
} from '@buhuchet/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { api, apiFailure, callApi } from '../api-client';
import { valueDictsQuery } from '../dicts/dicts-data';
import { InfoTip } from '../kpi/kpi-table';
import { useErrorText, useT } from '../l10n/provider';
import { useReportsRefresh } from '../reports/reports-data';
import { useContractorsRefresh } from './contractor-data';

/*
 * Места учёта контрагента (доработки 11.12.2026, места учёта, П1; прототип v208 modules/cp-places.js — `plKv`,
 * `plDlg`): строка «Налоговый орган (УГНС)» / «Места учёта (УГНС)» во вкладке «Основное» с «изменить» и
 * «Добавить место учёта», окно места. Проверки окна повторяет сервер; отчёты места создаёт и закрывает он.
 */

const linkClass = `${linkButtonClass()} text-[12px]`;
const officeText = (o: Pick<TaxOffice, 'gnsCode' | 'name'>) =>
  o.gnsCode ? `${o.gnsCode} · ${o.name}` : o.name;

/** Строка «Места учёта (УГНС)» (прототип `plKv`, хук: тексты словаря): основное с меткой, дополнительные — со сроком и видами. */
export function usePlacesRow({
  c,
  edit,
  onOpen,
}: {
  c: Contractor;
  edit: boolean;
  onOpen: (place: ContractorPlace | null) => void;
}): { label: string; value: ReactNode } {
  const t = useT();
  const places = c.places ?? [];
  const can = edit && c.kind !== 'oneoff';
  const label = t(places.length ? 'cp.pl.row' : 'cp.card.office');
  const value = (
    <span className="flex flex-col gap-1.5" data-cp-places="">
      <span>
        {c.taxOffice ? c.taxOffice.name : t('cp.card.office_none')}
        {places.length ? (
          <>
            {' '}
            <Tag>{t('cp.pl.main')}</Tag> <InfoTip label={t('cp.pl.row')} text={t('cp.pl.tip')} />
          </>
        ) : null}
      </span>
      {places.map((p) => (
        <span key={p.id} data-cp-place={p.id} className={`block${p.closed ? ' text-faint' : ''}`}>
          <span>
            {p.taxOffice.name}
            {p.name ? ` · ${p.name}` : ''}
          </span>{' '}
          <span className="text-faint">
            {t('cp.pl.since', { from: monthLabelGen(p.from) })}
            {p.to ? ` ${t('cp.pl.until', { to: monthLabel(p.to).toLowerCase() })}` : ''}
          </span>
          {p.closed ? (
            <>
              {' '}
              <Tag>{t('cp.pl.closed')}</Tag>
            </>
          ) : null}
          <span className="block text-[12px] text-muted">
            {t('cp.pl.types', { types: p.typesText || t('cp.pl.types_none') })}
          </span>
          {can ? (
            <button
              type="button"
              data-cp-place-edit={p.id}
              className={linkClass}
              onClick={() => onOpen(p)}
            >
              {t('cp.pl.edit')}
            </button>
          ) : null}
        </span>
      ))}
      {can ? (
        <span>
          <button
            type="button"
            data-cp-place-add=""
            className={linkClass}
            onClick={() => onOpen(null)}
          >
            + {t('cp.pl.add')}
          </button>
        </span>
      ) : null}
    </span>
  );
  return { label, value };
}

type Errors = Partial<Record<'taxOffice' | 'name' | 'from' | 'to' | 'types', string>>;

/** Окно «Добавить место учёта» / «Место учёта» (прототип `plDlg`). */
export function PlaceDialog({
  c,
  place,
  open,
  onClose,
}: {
  c: Contractor;
  place: ContractorPlace | null;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useContractorsRefresh();
  const reports = useReportsRefresh();
  const id = useId();
  const offices = useQuery(valueDictsQuery).data?.offices ?? [];
  const types = c.placeTypes ?? [];
  const isNew = !place;
  const initial = {
    taxOffice: place?.taxOffice.code ?? '',
    name: place?.name ?? '',
    from: place?.from ?? bishkekDate(new Date()).slice(0, 7),
    to: place?.to ?? '',
    // Только видимые галочки: вид, снятый с контрагента или с признака, при сохранении уходит (прототип `plDlg`).
    types: place
      ? place.types.filter((code) => types.some((x) => x.code === code))
      : types.filter((x) => x.byPlace === 'yes').map((x) => x.code),
  };
  const [d, setD] = useState(initial);
  const [past, setPast] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  // «Прошлые периоды» (П3; прототип v210 `plPastBox`): что создаст галочка при этих «с», «по» и видах.
  const pastKey = { from: d.from, to: d.to, types: [...d.types].sort().join(',') };
  // Неверные «с» и «по» — блока нет (прототип пересчитывает `plPastBox` и прячет его), а не прежний список.
  const pastOn = open && !!d.from && !(d.to && d.to < d.from) && d.types.length > 0;
  const pastItems =
    useQuery({
      queryKey: ['contractors', 'place-past', c.id, place?.id ?? null, pastKey],
      enabled: pastOn,
      placeholderData: keepPreviousData,
      queryFn: async () => {
        const res = await api.api.contractors[':id'].places.past.$get({
          param: { id: c.id },
          query: {
            from: pastKey.from,
            ...(pastKey.to ? { to: pastKey.to } : {}),
            types: pastKey.types,
            ...(place ? { placeId: place.id } : {}),
          },
        });
        if (!res.ok) throw await apiFailure(res);
        return ContractorPlacePast.parse(await res.json()).items;
      },
    }).data ?? [];
  const pastShown = pastOn && pastItems.length > 0;
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const today = bishkekDate(new Date()).slice(0, 7);
  // УГНС: действующие, кроме основного и других действующих мест (прототип `busy`).
  const busyOffices = new Set(
    [
      c.taxOffice?.code,
      ...(c.places ?? [])
        .filter((p) => p.id !== place?.id && !(p.to && p.to < today))
        .map((p) => p.taxOffice.code),
    ].filter(Boolean),
  );
  const shown = offices.filter(
    (o) => (o.active && !busyOffices.has(o.code)) || o.code === d.taxOffice,
  );
  const set = (patch: Partial<typeof d>, field: keyof Errors) => {
    setD((x) => ({ ...x, ...patch }));
    setErrors((x) => ({ ...x, [field]: undefined }));
  };

  const save = async () => {
    const e: Errors = {
      taxOffice: !d.taxOffice
        ? t('err.place_office_required')
        : busyOffices.has(d.taxOffice)
          ? t('err.place_office_taken')
          : undefined,
      from: d.from ? undefined : t('err.place_from_required'),
      to: d.to && d.from && d.to < d.from ? t('err.place_to_before_from') : undefined,
      types: types.length && !d.types.length ? t('err.place_types_required') : undefined,
    };
    if (Object.values(e).some(Boolean)) return setErrors(e);
    setBusy(true);
    const json = {
      taxOffice: d.taxOffice,
      name: d.name.trim(),
      from: d.from,
      to: d.to || null,
      types: d.types,
      ...(place ? { version: place.version } : {}),
      ...(past && pastShown ? { past: true } : {}),
    };
    const res = await callApi(() =>
      place
        ? api.api.contractors[':id'].places[':placeId'].$put({
            param: { id: c.id, placeId: place.id },
            json,
          })
        : api.api.contractors[':id'].places.$post({ param: { id: c.id }, json }),
    );
    setBusy(false);
    if (res.ok) {
      const saved = ContractorPlaceSaved.safeParse(res.data);
      refresh();
      reports();
      onClose();
      const n = saved.success ? saved.data : { created: 0, notRequired: 0 };
      return void toast(
        [
          t(isNew ? 'cp.pl.added' : 'cp.pl.saved'),
          n.created ? t('cp.pl.created', { n: n.created }) : '',
          n.notRequired ? t('cp.pl.off', { n: n.notRequired }) : '',
        ]
          .filter(Boolean)
          .join('. '),
      );
    }
    if (isRecordChanged(res.error)) return setChanged(true);
    const field = (res.error.details as { field?: keyof Errors } | undefined)?.field;
    if (field) return setErrors({ [field]: errorText(res.error) });
    toast(errorText(res.error), { icon: 'alert', bad: true });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={t(isNew ? 'cp.pl.dlg.new' : 'cp.pl.dlg.edit')}
      sub={t('cp.pl.dlg.sub', { name: c.name, inn: c.inn })}
      dirty={JSON.stringify(d) !== JSON.stringify(initial)}
      footer={
        <FormFooter
          cancel={t('btn.cancel')}
          okAttr="data-cp-place-ok"
          label={t('btn.save')}
          busy={busy || changed}
          onClose={onClose}
          onOk={save}
        />
      }
    >
      <div className="flex flex-col gap-3.5" data-cp-place-dialog={isNew ? 'new' : 'edit'}>
        {changed ? (
          <RecordChangedNotice
            message={t('err.record_changed')}
            reloadLabel={t('form.reload')}
            onReload={() => {
              refresh();
              onClose();
            }}
          />
        ) : null}
        <FormGrid>
          <Field
            id={`${id}-office`}
            label={t('cp.pl.f.office')}
            required
            full
            hint={t('cp.pl.f.office_hint')}
            error={errors.taxOffice}
          >
            {(control) => (
              <select
                {...control}
                data-cp-place-office=""
                className={`${inputClass()} cursor-pointer`}
                value={d.taxOffice}
                onChange={(e) => set({ taxOffice: e.target.value }, 'taxOffice')}
              >
                <option value="">{t('cp.pl.f.office_pick')}</option>
                {shown.map((o) => (
                  <option key={o.code} value={o.code}>
                    {officeText(o)}
                  </option>
                ))}
                {/* УГНС самого места, снятое с действия, в справочнике окна нет — показать его (прототип `ugK(x)===st.ugns`). */}
                {place && !shown.some((o) => o.code === place.taxOffice.code) ? (
                  <option value={place.taxOffice.code}>{place.taxOffice.name}</option>
                ) : null}
              </select>
            )}
          </Field>
          <Field id={`${id}-name`} label={t('cp.pl.f.name')} full error={errors.name}>
            {(control) => (
              <input
                {...control}
                data-cp-place-name=""
                maxLength={80}
                placeholder={t('cp.pl.f.name_ph')}
                className={inputClass()}
                value={d.name}
                onChange={(e) => set({ name: e.target.value }, 'name')}
              />
            )}
          </Field>
          <Field id={`${id}-from`} label={t('cp.pl.f.from')} required error={errors.from}>
            {(control) => (
              <MonthInput
                {...control}
                data-cp-place-from=""
                className={inputClass()}
                value={d.from}
                onChange={(ym) => set({ from: ym }, 'from')}
              />
            )}
          </Field>
          {isNew ? (
            <div />
          ) : (
            <Field
              id={`${id}-to`}
              label={t('cp.pl.f.to')}
              hint={t('cp.pl.f.to_hint')}
              error={errors.to}
            >
              {(control) => (
                <MonthInput
                  {...control}
                  data-cp-place-to=""
                  min={d.from || undefined}
                  className={inputClass()}
                  value={d.to}
                  onChange={(ym) => set({ to: ym }, 'to')}
                />
              )}
            </Field>
          )}
          <Field id={`${id}-types`} label={t('cp.pl.f.types')} full error={errors.types}>
            {() =>
              types.length ? (
                <span className="flex flex-col gap-1" data-cp-place-types="">
                  {types.map((x) => (
                    <CheckRow
                      key={x.code}
                      kind="check"
                      plain
                      compact
                      data-cp-place-type={x.code}
                      checked={d.types.includes(x.code)}
                      onChange={(on) =>
                        set(
                          {
                            types: on
                              ? [...d.types, x.code]
                              : d.types.filter((code) => code !== x.code),
                          },
                          'types',
                        )
                      }
                      label={
                        <>
                          {x.name}
                          {x.byPlace === 'opt' ? (
                            <span className="text-faint"> {t('cp.pl.f.opt')}</span>
                          ) : null}
                        </>
                      }
                    />
                  ))}
                </span>
              ) : (
                <Note tone="warn" icon="alert">
                  {t('cp.pl.f.types_none')}
                </Note>
              )
            }
          </Field>
        </FormGrid>
        {pastShown ? (
          <div
            className="mt-3 rounded-lg border border-line bg-raised px-3 py-2.5"
            data-cp-place-past=""
          >
            <p className="m-0 mb-1 font-semibold">{t('cp.pl.past.title')}</p>
            <CheckRow
              kind="check"
              plain
              compact
              data-cp-place-past-check=""
              checked={past}
              onChange={setPast}
              label={t('cp.pl.past.check', { n: pastItems.length })}
            />
            <div className="mt-1 text-[12px] text-faint" data-cp-place-past-list="">
              {pastItems
                .map(
                  (x) =>
                    `${t('cp.pl.past.item', { type: x.typeShort, period: x.period, due: formatDateRu(x.due) })}${x.overdue ? ` ${t('cp.pl.past.overdue')}` : ''}`,
                )
                .join(', ')}
            </div>
          </div>
        ) : null}
        <Note>{t('cp.pl.note')}</Note>
      </div>
    </Modal>
  );
}
