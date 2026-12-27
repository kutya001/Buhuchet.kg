'use client';

import {
  bishkekDate,
  monthLabelGen,
  pluralForm,
  reportPickAuto,
  reportPickBaseDiff,
  START_REASON_MAX,
  type YearMonth,
} from '@buhuchet/domain';
import {
  ContractorSaved,
  type Contractor,
  type ContractorFormOptions,
  type PhoneCodes,
  type PlannedChange,
  type ReportPickRequest,
} from '@buhuchet/shared';
import {
  buttonClass,
  ConfirmDialog,
  EmptyState,
  Field,
  FormGrid,
  FormMore,
  Icon,
  inputClass,
  Modal,
  Note,
  PHONE_QUERY,
  PhoneInput,
  RecordChangedNotice,
  useMediaQuery,
  useToast,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, callApi } from '../api-client';
import { catalogQuery, valueDictsQuery, type Catalog, type ValueDicts } from '../dicts/dicts-data';
import { FeeImpactBox, useFeeImpact } from '../fees/fee-impact';
import { InfoTip } from '../kpi/kpi-table';
import { useShell } from '../shell/context';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { phoneCodesQuery } from '../staff/staff-data';
import { BenefitPickDialog } from './benefit-pick';
import {
  BasesField,
  BenefitsField,
  BizSizeField,
  changeOffice,
  FormSelect,
  GkedNotesView,
  OfficeSelect,
  RegimeFields,
} from './contractor-fields';
import {
  contractorQuery,
  formOptionsQuery,
  gkedCheckQuery,
  socfundCheckQuery,
  useContractorsRefresh,
} from './contractor-data';
import {
  editDraftOf,
  editErrors,
  FIELD_SECTION,
  formFieldOf,
  infoPatchOf,
  updatePatchOf,
  withPlan,
  type EditDraft,
  type EditField,
  type FormSection,
} from './contractor-form-model';
import { FormSectionBlock, FormToc } from './form-sections';
import { GkedFields } from './gked-pick';
import { RegistrationFields } from './registration-fields';
import { reportPickCalcOf, useReportPickCalc, type ReportPickCalc } from './report-pick';
import { pickDictOf, pickSubjectOf, reportPickQuery } from './report-pick-data';
import { currentMonth, SinceField, SinceImpact, useSincePreview } from './since';
import { SocfundFields } from './socfund-fields';

/*
 * Окно «Изменить контрагента» (ТЗ «Контрагенты» → «Обязательные поля», «Необязательные поля»; прототип
 * modules/contractor-form.js, editCpDlg): реквизиты, режимы, статусы, основания, признаки тарифа
 * Соцфонда и регистрационные данные — тремя разделами, как «Новый контрагент» (прототип v137): на ПК
 * лентой с оглавлением, на телефоне — три шага; «Регистрационные данные» и «Тариф Соцфонда» свёрнуты,
 * причина изменения даты — только когда дата изменена. Отчёты здесь не выбираются — их подбор на вкладке «Подбор
 * отчётов» карточки; тип обслуживания, тариф, ответственный и периоды обслуживания меняются своими
 * действиями. Дата начала обслуживания (у разового — дата первого обращения) исправляется здесь же,
 * только с причиной (прототип v84, cpStartWhy; docs/deviations.md п. О-73): период, оплаты и сданные
 * отчёты сверяет сервер. Сохраняются только изменённые поля (`PATCH /api/contractors/{id}` с версией
 * записи).
 */

type ErrorKey = EditField;

/** Раздел поля формы «Изменить»: ГКЭД стоит во втором разделе, день оплаты и причина — в третьем. */
const EDIT_SECTION: Readonly<Record<EditField, FormSection>> = {
  ...FIELD_SECTION,
  gked: 2,
  since: 2,
  feeDay: 3,
  startReason: 3,
};

interface Ask {
  title: string;
  text: ReactNode;
  ok: string;
  run: () => void;
}

interface Decisions {
  gked: string;
  benefits: string;
  socfund: boolean;
}

const gkedSig = (d: EditDraft) =>
  JSON.stringify([
    d.gked?.code ?? '',
    d.gkedExtra.map((g) => g.code),
    d.formCode,
    d.regimeCode,
    d.regime2Code,
  ]);
const benefitsSig = (d: EditDraft) =>
  JSON.stringify([
    d.gked?.code ?? '',
    d.gkedExtra.map((g) => g.code),
    d.benefits.map((b) => b.code),
  ]);

export function EditContractorDialog({
  contractorId,
  plan,
  open,
  onClose,
  onSaved,
  onBases,
}: {
  contractorId: string;
  /** «Изменить» запланированную перемену (доработки 26.12.2026, П5): форма с её сведениями и месяцем. */
  plan?: PlannedChange | undefined;
  open: boolean;
  onClose: () => void;
  onSaved?: (saved: ContractorSaved) => void;
  /**
   * Сохранение изменило основания и есть что добавить или снять (docs/deviations.md п. А-7): окно
   * «Основания изменились» открывает тот, кто открыл форму; без него — уведомление, как в прототипе.
   */
  onBases?: (diff: BaseChanges) => void;
}) {
  const t = useT();
  const failText = useFailText();
  const contractor = useQuery(contractorQuery(contractorId));
  const options = useQuery(formOptionsQuery);
  const catalog = useQuery(catalogQuery);
  const dicts = useQuery(valueDictsQuery);
  const codes = useQuery(phoneCodesQuery);
  if (contractor.data && options.data && catalog.data && dicts.data && codes.data) {
    return (
      <EditContractorForm
        key={contractor.data.version}
        contractor={contractor.data}
        plan={plan}
        open={open}
        onClose={onClose}
        onSaved={onSaved}
        onBases={onBases}
        onReload={() => void contractor.refetch()}
        options={options.data}
        catalog={catalog.data}
        dicts={dicts.data}
        codes={codes.data}
      />
    );
  }
  const failed =
    contractor.error ?? options.error ?? catalog.error ?? dicts.error ?? codes.error ?? null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      title={t('cp.form.title_edit')}
      footer={
        <button type="button" className={buttonClass('ghost')} onClick={onClose}>
          {t('btn.cancel')}
        </button>
      }
    >
      {failed ? (
        <EmptyState icon="alert" title={failText(failed)} />
      ) : (
        <div className="flex min-h-40 items-center justify-center text-faint" aria-busy="true">
          <Icon name="refresh" className="animate-spin" />
        </div>
      )}
    </Modal>
  );
}

function EditContractorForm({
  contractor: c,
  plan,
  open,
  onClose,
  onSaved,
  onBases,
  onReload,
  options,
  catalog,
  dicts,
  codes,
}: {
  contractor: Contractor;
  plan: PlannedChange | undefined;
  open: boolean;
  onClose: () => void;
  onSaved: ((saved: ContractorSaved) => void) | undefined;
  onBases: ((diff: BaseChanges) => void) | undefined;
  onReload: () => void;
  options: ContractorFormOptions;
  catalog: Catalog;
  dicts: ValueDicts;
  codes: PhoneCodes['items'];
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const id = useId();
  const client = useQueryClient();
  const refresh = useContractorsRefresh();
  const { access } = useShell();
  const [initial] = useState(() => editDraftOf(c, codes));
  const [d, setD] = useState<EditDraft>(() => withPlan(initial, plan));
  // «Действует с» (доработки 26.12.2026, П5): null — сейчас.
  const [since, setSince] = useState<YearMonth | null>(plan?.month ?? null);
  const [errors, setErrors] = useState<Partial<Record<ErrorKey, string>>>({});
  const [win, setWin] = useState<{ n: number } | null>(null);
  const [winOpen, setWinOpen] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [decided, setDecided] = useState<Decisions>({ gked: '', benefits: '', socfund: false });
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const phone = useMediaQuery(PHONE_QUERY);
  const [step, setStep] = useState<FormSection>(plan ? 2 : 1);
  const [regOpen, setRegOpen] = useState(false);
  const [sfOpen, setSfOpen] = useState(false);
  const sections = useRef<Partial<Record<FormSection, HTMLElement | null>>>({});
  const sectionRef = (sec: FormSection, el: HTMLElement | null) => {
    sections.current[sec] = el;
  };

  const regular = c.kind === 'regular';
  const feeDay = regular && options.feeOn && options.fee && c.feeDay !== null;
  // «Что изменится» у новой даты начала (прототип v202 `sImp`): тому, кто видит плату; дата похожа на возможную
  // (не позже сегодня, не раньше 2000 года). Дату, которую «Сохранить» не примет, сервер не считает — блока нет.
  const today = bishkekDate(new Date());
  const startShown =
    regular &&
    options.feeOn &&
    options.fee &&
    access.can('createCp') &&
    d.startDate !== initial.startDate &&
    /^\d{4}-\d{2}-\d{2}$/.test(d.startDate) &&
    d.startDate >= '2000-01-01' &&
    d.startDate <= today
      ? d.startDate
      : null;
  const startQuery = useFeeImpact(
    c.id,
    startShown ? { changes: [{ type: 'start', date: startShown }] } : null,
  );
  const startImpact = startShown && !startQuery.isError ? startQuery : null;
  const benefitCodes = d.benefits.map((b) => b.code);
  const gkedCodes = d.gkedExtra.map((g) => g.code);
  const socfundChoice = {
    flags: d.socfund.flags,
    ...(d.socfund.touched
      ? {
          tariff: (d.socfund.tariff || null) as NonNullable<ReportPickRequest['socfund']>['tariff'],
        }
      : {}),
  };
  const pickRequest = {
    contractorId: c.id,
    formCode: d.formCode || null,
    regimeCode: d.regimeCode || null,
    regime2Code: (d.regimeCode && d.regime2Code) || null,
    gked: d.gked?.code ?? null,
    gkedExtra: gkedCodes,
    taxOfficeCode: d.taxOfficeCode || null,
    bizSize: d.bizSize,
    benefits: benefitCodes,
    bases: d.bases,
    socfund: socfundChoice,
  };
  const calc = useReportPickCalc(pickRequest);
  const assigned = useMemo(() => calc?.ctx.assigned ?? [], [calc]);
  // Назначенные виды, которые не подходят к новому режиму или форме (прототип editCpDlg, `bad`).
  const bad = assigned.filter((code) => calc?.pick.off.has(code));
  const gkedRequest = {
    contractorId: c.id,
    gked: d.gked?.code ?? null,
    gkedExtra: gkedCodes,
    formCode: d.formCode || null,
    regimeCode: d.regimeCode || null,
    regime2Code: (d.regimeCode && d.regime2Code) || null,
    benefits: benefitCodes,
    reportTypes: [...assigned],
  };
  const notes = useQuery({
    ...gkedCheckQuery(gkedRequest),
    enabled: !!d.gked || gkedCodes.length > 0,
  }).data;
  const socfund = useQuery({
    ...socfundCheckQuery({
      ...socfundChoice,
      reason: '',
      contractorId: c.id,
      kind: c.kind,
      bases: d.bases,
      gked: d.gked?.code ?? null,
      formCode: d.formCode || null,
      benefits: benefitCodes,
    }),
    enabled: regular,
  }).data;
  const checkCx = {
    codes,
    block: notes?.block[0] ?? null,
    socfundReason: !!(regular && socfund?.needed && socfund.manualMismatch),
    feeDay,
    startDate: initial.startDate,
    today: bishkekDate(new Date()),
  };

  const info = infoPatchOf(updatePatchOf(initial, d, { codes, feeDay, socfund: regular }));
  const infoShown = !!plan || info !== null;
  const sinceView = useSincePreview(c.id, info, infoShown ? since : null, plan?.id);

  const set = (patch: Partial<EditDraft>, ...clear: ErrorKey[]) => {
    setD((x) => ({ ...x, ...patch }));
    if (clear.length) {
      setErrors((e) => {
        const next = { ...e };
        for (const k of clear) delete next[k];
        return next;
      });
    }
  };
  const fieldId = (k: ErrorKey) => `${id}-${k.replace('.', '-')}`;
  // К неверному полю: на телефоне — шаг его раздела, свёрнутый блок раскрывается (прототип `toBad`).
  const focusField = (k: ErrorKey) => {
    if (phone) setStep(EDIT_SECTION[k]);
    if (k === 'okpo' || k === 'email') setRegOpen(true);
    if (k === 'socfund.reason') setSfOpen(true);
    requestAnimationFrame(() =>
      document.getElementById(fieldId(k))?.scrollIntoView({ block: 'center', behavior: 'smooth' }),
    );
  };
  // Оглавление: на телефоне — шаг (без проверки: поля уже заполнены), на ПК — прокрутка к разделу.
  const goStep = (sec: FormSection) => {
    if (phone) setStep(sec);
    else sections.current[sec]?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  const confirm = (a: Ask) => {
    setAsk(a);
    setAskOpen(true);
  };

  const gkedAsk = async (draft: EditDraft, ok: string) => {
    if (!draft.gked && !draft.gkedExtra.length) return null;
    const fresh = await client
      .fetchQuery(
        gkedCheckQuery({
          ...gkedRequest,
          gked: draft.gked?.code ?? null,
          gkedExtra: draft.gkedExtra.map((g) => g.code),
          formCode: draft.formCode || null,
          regimeCode: draft.regimeCode || null,
          regime2Code: (draft.regimeCode && draft.regime2Code) || null,
          benefits: draft.benefits.map((b) => b.code),
        }),
      )
      .catch(() => null);
    return fresh && fresh.confirm && ok !== gkedSig(draft) ? fresh : null;
  };

  const changeRegime = async (code: string) => {
    const draft = {
      ...d,
      regimeCode: code,
      regime2Code: !code || d.regime2Code === code ? '' : d.regime2Code,
    };
    set({ regimeCode: draft.regimeCode, regime2Code: draft.regime2Code }, 'regimeCode');
    const need = await gkedAsk(draft, decided.gked);
    if (need?.confirm) {
      confirm({
        title: need.confirm.title,
        text: need.confirm.text,
        ok: need.confirm.ok,
        run: () => setDecided((x) => ({ ...x, gked: gkedSig(draft) })),
      });
    }
  };

  const save = async (over: Partial<Decisions> = {}, again = true) => {
    if (busy) return;
    const dec = { ...decided, ...over };
    const all = editErrors(d, checkCx, t);
    setErrors(all);
    const first = Object.keys(all)[0] as ErrorKey | undefined;
    if (first) return focusField(first);
    if (infoShown && sinceView.error) return focusField('since');
    const fresh = await gkedAsk(d, dec.gked);
    if (fresh?.confirm) {
      const sig = gkedSig(d);
      return confirm({
        title: fresh.confirm.title,
        text: fresh.confirm.text,
        ok: fresh.confirm.ok,
        run: () => {
          setDecided((x) => ({ ...x, gked: sig }));
          void save({ ...over, gked: sig });
        },
      });
    }
    if (notes?.benefits.length && dec.benefits !== benefitsSig(d)) {
      const sig = benefitsSig(d);
      return confirm({
        title: t('cp.form.ben_mismatch.title'),
        text: t('cp.form.ben_mismatch.text', { list: notes.benefits.join('. ') }),
        ok: t('btn.save'),
        run: () => {
          setDecided((x) => ({ ...x, benefits: sig }));
          void save({ ...over, benefits: sig });
        },
      });
    }
    if (checkCx.socfundReason && !dec.socfund && socfund?.confirm) {
      return confirm({
        title: t('cp.socfund.confirm_title'),
        text: socfund.confirm,
        ok: t('btn.save'),
        run: () => {
          setDecided((x) => ({ ...x, socfund: true }));
          void save({ ...over, socfund: true });
        },
      });
    }
    const patch = updatePatchOf(initial, d, { codes, feeDay, socfund: regular });
    const confirmed = dec.gked === gkedSig(d);
    // Сведения другого месяца: план или прошлое; план без отличий от карточки сервер отменяет.
    const month = info && since !== null && since !== currentMonth() ? since : null;
    if (!Object.keys(patch).length && !confirmed && !plan) {
      onClose();
      return toast(t('cp.form.edit.no_changes'), { icon: 'info' });
    }
    // Основания изменились — после сохранения окно «Основания изменились»: добавить отчёты включённых и
    // снять отчёты выключенных (ТЗ, решение заказчика 30.10.2026, docs/deviations.md п. А-7).
    // Обязательные по подбору, но не назначенные — в уведомлении после сохранения, без отчётов, которые
    // предложит окно (ТЗ «не повторяя отчёты оснований»; прототип editCpDlg: pkAuto без `pb.add`).
    // Подбор ещё пересчитывается (поле поменяли только что) — дождаться ответа: иначе окно и уведомление
    // считались бы по прежним полям или не появились бы вовсе.
    setBusy(true);
    const now =
      calc ??
      (regular
        ? await client
            .fetchQuery(reportPickQuery(pickRequest))
            .then((ctx) => reportPickCalcOf(catalog, ctx, t))
            .catch(() => null)
        : null);
    const had = now?.ctx.assigned ?? [];
    const bases =
      regular && now && 'bases' in patch && onBases ? baseChangesOf(c, now, had, t) : null;
    const missing =
      regular && now
        ? reportPickAuto(now.pick).filter((x) => !had.includes(x) && !bases?.add.includes(x))
        : [];
    const res = await callApi(() =>
      api.api.contractors[':id'].$patch({
        param: { id: c.id },
        json: {
          ...patch,
          version: c.version,
          ...(month ? { since: month } : {}),
          ...(plan ? { planId: plan.id } : {}),
          ...(confirmed ? { gkedConfirm: true } : {}),
          ...(dec.socfund ? { socfundConfirm: true } : {}),
        },
      }),
    );
    setBusy(false);
    if (res.ok) {
      const saved = ContractorSaved.safeParse(res.data);
      refresh();
      // От даты начала считаются начисления за обслуживание и месяцы показателей.
      if ('startDate' in patch) {
        void client.invalidateQueries({ queryKey: ['fees'] });
        void client.invalidateQueries({ queryKey: ['kpi'] });
      }
      onClose();
      const started = saved.success ? saved.data.since : null;
      if (saved.success && started) {
        const label = monthLabelGen(started.month);
        toast(
          started.mode === 'plan'
            ? t('since.saved_form', {
                month: label,
                what: (sinceView.preview?.rows ?? [])
                  .map((r) =>
                    t('since.plan.item', { kind: t(`since.kind.${r.kind}`), value: r.now }),
                  )
                  .join('; '),
              })
            : t('since.saved_past', { month: label }),
        );
        if (bases) onBases?.({ ...bases, version: saved.data.version });
        return onSaved?.(saved.data);
      }
      const n = saved.success ? saved.data.redued : 0;
      const redued = n ? t(`cp.form.edit.redued.${pluralForm(n)}`, { n }) : '';
      toast(
        missing.length
          ? t('cp.form.edit.saved_missing', {
              redued,
              names: missing.map((x) => catalog.type(x)?.shortName ?? x).join(', '),
            })
          : t('cp.form.edit.saved') + redued,
        missing.length ? { icon: 'alert', bad: true } : {},
      );
      if (saved.success) {
        const s = saved.data;
        const gkedChanged = 'gked' in patch || 'gkedExtra' in patch;
        const k =
          s.gkedNotes.regime.length + s.gkedNotes.benefits.length + s.gkedNotes.types.length;
        if (gkedChanged && k) {
          setTimeout(
            () => toast(t('cp.form.edit.gked_changed', { n: k }), { icon: 'alert', bad: true }),
            1400,
          );
        }
        if (
          bad.length &&
          ('regimeCode' in patch || 'regime2Code' in patch || 'formCode' in patch)
        ) {
          setTimeout(
            () => toast(t('cp.form.edit.regime_changed'), { icon: 'alert', bad: true }),
            1400,
          );
        }
        onSaved?.(s);
        if (bases) onBases?.({ ...bases, version: s.version });
      }
      return;
    }
    if (res.error.code === 'record_changed') return setChanged(true);
    // Сервер сам спросил о праве на режим (сверку не удалось получить заранее): спросить один раз,
    // повторный отказ — обычная ошибка под полем.
    if (res.error.code === 'gked_confirm_required' && again)
      return save({ ...over, gked: '' }, false);
    const failed = (res.error.details as { field?: unknown } | undefined)?.field;
    const field: ErrorKey | null =
      failed === 'startReason' || failed === 'since' ? failed : formFieldOf(failed);
    if (field) {
      setErrors((e) => ({ ...e, [field]: errorText(res.error) }));
      return focusField(field);
    }
    toast(errorText(res.error), { icon: 'alert', bad: true });
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        kind="form"
        size="mid"
        title={t('cp.form.title_edit')}
        sub={c.name}
        dirty={JSON.stringify(d) !== JSON.stringify(initial) || since !== (plan?.month ?? null)}
        footer={
          <>
            {/* На телефоне — три шага (прототип v137): «Отмена» только на первом, «Сохранить» — на любом. */}
            {phone && step > 1 ? (
              <button
                type="button"
                className={buttonClass('ghost')}
                data-cf-back=""
                onClick={() => setStep((x) => (x > 1 ? ((x - 1) as FormSection) : x))}
              >
                <Icon name="left" size="sm" />
                {t('cp.form.back')}
              </button>
            ) : (
              <button type="button" className={buttonClass('ghost')} onClick={onClose}>
                {t('btn.cancel')}
              </button>
            )}
            {phone ? <div className="flex-1" /> : null}
            {phone && step < 3 ? (
              <button
                type="button"
                className={buttonClass('cta')}
                data-cf-next=""
                onClick={() => setStep((x) => (x < 3 ? ((x + 1) as FormSection) : x))}
              >
                {t('cp.form.next')}
                <Icon name="right" size="sm" />
              </button>
            ) : null}
            <button
              type="button"
              className={buttonClass('cta')}
              disabled={busy || changed}
              data-cp-save=""
              onClick={() => void save()}
            >
              {t('btn.save')}
            </button>
          </>
        }
      >
        {changed ? (
          <RecordChangedNotice
            message={t('err.record_changed')}
            reloadLabel={t('form.reload')}
            onReload={onReload}
          />
        ) : null}
        <div className="flex flex-col gap-[18px]" data-cf="" data-step={phone ? step : undefined}>
          <FormToc phone={phone} step={step} onStep={goStep} />
          <FormSectionBlock sec={1} phone={phone} step={step} onRef={sectionRef}>
            <Field id={fieldId('name')} label={t('cp.form.name')} required full error={errors.name}>
              {(control) => (
                <input
                  {...control}
                  className={inputClass()}
                  value={d.name}
                  placeholder={t('cp.form.name_placeholder')}
                  data-cp-field="name"
                  onChange={(e) => set({ name: e.target.value }, 'name')}
                />
              )}
            </Field>
            <Field id={fieldId('inn')} label={t('cp.form.inn')} required error={errors.inn}>
              {(control) => (
                <input
                  {...control}
                  className={inputClass({ mono: true })}
                  value={d.inn}
                  inputMode="numeric"
                  maxLength={14}
                  placeholder={t('cp.form.inn_placeholder')}
                  data-cp-field="inn"
                  onChange={(e) =>
                    set({ inn: e.target.value.replace(/\D/g, '').slice(0, 14) }, 'inn')
                  }
                />
              )}
            </Field>
            <Field id={fieldId('phone')} label={t('cp.form.phone')} required error={errors.phone}>
              {(control) => (
                <PhoneInput
                  codes={codes}
                  value={d.phone}
                  control={control}
                  codeLabel={t('cp.form.phone_code')}
                  onChange={(v) => set({ phone: v }, 'phone')}
                />
              )}
            </Field>
            <FormSelect
              id={fieldId('formCode')}
              forms={dicts.forms}
              value={d.formCode}
              current={initial.formCode}
              error={errors.formCode}
              onChange={(code) => set({ formCode: code }, 'formCode', 'regimeCode')}
            />
            <Field id={`${id}-head`} label={t('cp.form.head')}>
              {(control) => (
                <input
                  {...control}
                  className={inputClass()}
                  value={d.head}
                  onChange={(e) => set({ head: e.target.value })}
                />
              )}
            </Field>
            <Field id={`${id}-contact`} label={t('cp.form.contact')}>
              {(control) => (
                <input
                  {...control}
                  className={inputClass()}
                  value={d.contact}
                  onChange={(e) => set({ contact: e.target.value })}
                />
              )}
            </Field>
            <FormMore
              label={
                t('cp.form.reg_toggle') +
                (Object.values(d.registration).every((v) => !v.trim())
                  ? t('cp.card.reg_empty_tag')
                  : '')
              }
              open={regOpen}
              onToggle={setRegOpen}
              data-cp-edit-reg=""
            >
              <FormGrid>
                <RegistrationFields
                  idPrefix={id}
                  value={d.registration}
                  errors={{ okpo: errors.okpo, email: errors.email }}
                  onChange={(v) => set({ registration: v }, 'okpo', 'email')}
                />
              </FormGrid>
            </FormMore>
          </FormSectionBlock>
          <FormSectionBlock sec={2} phone={phone} step={step} onRef={sectionRef}>
            <GkedFields
              idPrefix={id}
              mainId={fieldId('gked')}
              main={d.gked}
              extra={d.gkedExtra}
              off={notes?.off ?? []}
              error={errors.gked}
              onMain={(v) =>
                set(
                  { gked: v, gkedExtra: d.gkedExtra.filter((x) => x.code !== v.code) },
                  'gked',
                  'regimeCode',
                )
              }
              onExtra={(v) => set({ gkedExtra: v }, 'regimeCode')}
            />
            <OfficeSelect
              id={`${id}-office`}
              offices={dicts.offices}
              value={d.taxOfficeCode}
              current={initial.taxOfficeCode}
              exclude={
                new Set((c.places ?? []).filter((p) => !p.closed).map((p) => p.taxOffice.code))
              }
              onChange={(code) => {
                const r = changeOffice(catalog, d.benefits, d.taxOfficeCode, code, t);
                set({ taxOfficeCode: code, benefits: r.benefits });
                if (r.message) toast(r.message, { icon: 'info' });
              }}
            />
            <RegimeFields
              idPrefix={id}
              regimeId={fieldId('regimeCode')}
              catalog={catalog}
              regime={d.regimeCode}
              regime2={d.regime2Code}
              current={{ regime: initial.regimeCode, regime2: initial.regime2Code }}
              error={errors.regimeCode}
              hints={false}
              onRegime={(code) => void changeRegime(code)}
              onRegime2={(code) => set({ regime2Code: code }, 'regimeCode')}
            />
            <BizSizeField
              id={`${id}-size`}
              value={d.bizSize}
              long={false}
              onChange={(v) => set({ bizSize: v })}
            />
            <BenefitsField
              id={`${id}-ben`}
              catalog={catalog}
              benefits={d.benefits}
              office={d.taxOfficeCode}
              onOpen={() => {
                setWin((w) => ({ n: (w?.n ?? 0) + 1 }));
                setWinOpen(true);
              }}
            />
            {infoShown ? (
              <>
                <SinceField
                  id={fieldId('since')}
                  value={since}
                  hint={t('since.hint')}
                  error={sinceView.error}
                  onChange={setSince}
                />
                <div className="col-span-full empty:hidden">
                  <SinceImpact preview={sinceView.preview} since={since} />
                </div>
              </>
            ) : null}
            {regular ? (
              <BasesField
                id={`${id}-bases`}
                catalog={catalog}
                bases={d.bases}
                onChange={(bases) => set({ bases })}
              />
            ) : null}
            {regular && socfund?.needed ? (
              <FormMore
                label={t('cp.form.edit.socfund', {
                  name: socfund.tariff?.short ?? t('cp.form.edit.socfund_none'),
                })}
                open={sfOpen}
                onToggle={setSfOpen}
                data-cp-edit-socfund=""
              >
                <FormGrid>
                  <SocfundFields
                    idPrefix={id}
                    reasonId={fieldId('socfund.reason')}
                    draft={d.socfund}
                    check={socfund}
                    saved={
                      c.socfund.tariff
                        ? {
                            id: c.socfund.tariff.id,
                            manual: c.socfund.tariff.manual,
                            reason: c.socfund.tariff.reason,
                          }
                        : null
                    }
                    reasonError={errors['socfund.reason']}
                    onChange={(v) => set({ socfund: v }, 'socfund.reason')}
                  />
                </FormGrid>
              </FormMore>
            ) : null}
            {notes ? (
              <div className="col-span-full flex flex-col gap-2">
                <GkedNotesView notes={notes} />
              </div>
            ) : null}
            {regular ? (
              <div className="col-span-full">
                <Note icon="list">{t('cp.form.edit.reports_note')}</Note>
              </div>
            ) : null}
            {bad.length ? (
              <div className="col-span-full" data-cp-bad-types="">
                <Note tone="warn">
                  {t('cp.form.edit.bad_types', {
                    names: bad.map((x) => catalog.type(x)?.shortName ?? x).join(', '),
                  })}
                </Note>
              </div>
            ) : null}
          </FormSectionBlock>
          <FormSectionBlock
            sec={3}
            phone={phone}
            step={step}
            onRef={sectionRef}
            after={<p className="m-0 text-[12px] text-muted">{t('cp.form.edit.foot')}</p>}
          >
            <Field id={`${id}-cno`} label={t('cp.form.contract_no')}>
              {(control) => (
                <input
                  {...control}
                  className={inputClass()}
                  value={d.contractNo}
                  placeholder={t('cp.form.contract_no_placeholder')}
                  onChange={(e) => set({ contractNo: e.target.value })}
                />
              )}
            </Field>
            <Field
              id={fieldId('contractDate')}
              label={t('cp.form.contract_date')}
              error={errors.contractDate}
            >
              {(control) => (
                <input
                  {...control}
                  type="date"
                  className={inputClass()}
                  value={d.contractDate}
                  onChange={(e) => set({ contractDate: e.target.value }, 'contractDate')}
                />
              )}
            </Field>
            <Field
              id={fieldId('startDate')}
              label={t(regular ? 'cp.form.start' : 'cp.form.start_oneoff')}
              tip={
                regular ? (
                  <InfoTip label={t('cp.form.start')} text={t('cp.form.edit.start_hint')} />
                ) : undefined
              }
              error={errors.startDate}
            >
              {(control) => (
                <input
                  {...control}
                  type="date"
                  className={inputClass()}
                  value={d.startDate}
                  data-cp-field="start-date"
                  onChange={(e) => set({ startDate: e.target.value }, 'startDate', 'startReason')}
                />
              )}
            </Field>
            {/* Причина нужна только изменённой дате (прототип v137 `.ec-sw`). */}
            {d.startDate !== initial.startDate ? (
              <Field
                id={fieldId('startReason')}
                label={t('cp.form.edit.start_reason')}
                required
                error={errors.startReason}
              >
                {(control) => (
                  <input
                    {...control}
                    className={inputClass()}
                    value={d.startReason}
                    maxLength={START_REASON_MAX}
                    placeholder={t('cp.form.edit.start_reason_placeholder')}
                    data-cp-field="start-reason"
                    onChange={(e) => set({ startReason: e.target.value }, 'startReason')}
                  />
                )}
              </Field>
            ) : null}
            {/* Дата сдвинута — «Что изменится» в деньгах (доработки 10.12.2026, блок 2, пункт 7; прототип
                v202 `sImp`): начисления за добавленные месяцы и срок досчитанного. */}
            {startImpact ? (
              <div className="col-span-full" data-cp-start-impact="">
                <FeeImpactBox impact={startImpact.data} />
              </div>
            ) : null}
            {feeDay ? (
              <Field id={fieldId('feeDay')} label={t('cp.form.edit.fee_day')} error={errors.feeDay}>
                {(control) => (
                  <input
                    {...control}
                    type="number"
                    min={1}
                    max={28}
                    className={inputClass({ mono: true })}
                    value={d.feeDay}
                    placeholder={t('cp.form.edit.fee_day_placeholder')}
                    data-cp-field="fee-day"
                    onChange={(e) => set({ feeDay: e.target.value }, 'feeDay')}
                  />
                )}
              </Field>
            ) : null}
            <Field id={`${id}-note`} label={t('cp.form.note')} full>
              {(control) => (
                <textarea
                  {...control}
                  className={`${inputClass()} min-h-[60px]`}
                  value={d.note}
                  onChange={(e) => set({ note: e.target.value })}
                />
              )}
            </Field>
          </FormSectionBlock>
        </div>
      </Modal>
      {win ? (
        <BenefitPickDialog
          key={`benefits-${win.n}`}
          open={winOpen}
          onClose={() => setWinOpen(false)}
          request={{
            contractorId: c.id,
            formCode: d.formCode || null,
            regimeCode: d.regimeCode || null,
            regime2Code: (d.regimeCode && d.regime2Code) || null,
            gked: d.gked?.code ?? null,
            gkedExtra: gkedCodes,
            taxOfficeCode: d.taxOfficeCode || null,
            bizSize: d.bizSize,
            bases: d.bases,
          }}
          taxOffice={d.taxOfficeCode || null}
          value={d.benefits}
          title={c.name}
          onApply={(benefits) => set({ benefits })}
        />
      ) : null}
      {ask ? (
        <ConfirmDialog
          open={askOpen}
          onClose={() => setAskOpen(false)}
          title={ask.title}
          text={<span className="whitespace-pre-line">{ask.text}</span>}
          ok={ask.ok}
          onConfirm={ask.run}
        />
      ) : null}
    </>
  );
}

/** Что предложить в окне «Основания изменились»: основания, отчёты к добавлению и снятию. */
export interface BaseChanges {
  contractorId: string;
  name: string;
  on: string[];
  off: string[];
  add: string[];
  remove: string[];
  /** Назначенные виды до окна: с них считается новый выбор. */
  assigned: string[];
  version: number;
}

/** Основания до и после «Изменить» (прототип pkBaseDiff); нечего добавить и снять — null. */
function baseChangesOf(
  c: Contractor,
  calc: ReportPickCalc,
  assigned: readonly string[],
  t: Translate,
): Omit<BaseChanges, 'version'> | null {
  const d = reportPickBaseDiff(
    c.bases.map((b) => b.code),
    pickSubjectOf(calc.ctx, calc.ctx.subject.bases),
    assigned,
    pickDictOf(calc.catalog, calc.ctx),
    calc.ctx.today,
    t,
  );
  if (!d.add.length && !d.remove.length) return null;
  return { contractorId: c.id, name: c.name, ...d, assigned: [...assigned] };
}
