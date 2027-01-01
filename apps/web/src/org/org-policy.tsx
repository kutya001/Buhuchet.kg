'use client';

import {
  FEATURE_REQUIRES,
  featureChangeProblem,
  FEATURES,
  isValidConfirmWaitDays,
  isValidRemindDays,
  normalizePageSections,
  PAGE_SECTION_FEATURE,
  PAGE_SECTIONS,
  pluralForm,
  type Feature,
  type PageSection,
} from '@buhuchet/domain';
import { OrgPolicy, OrgWaitingReports } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CheckRow,
  Chip,
  ConfirmDialog,
  Field,
  fieldControl,
  FormGrid,
  HelpTip,
  Hint,
  Icon,
  inputClass,
  linkButtonClass,
  Note,
  Pill,
  RecordChangedNotice,
  Timeline,
  useToast,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useId, useState } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import { MgmtOnDialog, MgmtPolicyBox, MgmtPreDialog } from '../mgmt/setup/policy-box';
import { onboardingQuery } from '../onboarding/onboarding-data';
import { useWelcome } from '../onboarding/welcome-provider';
import { useShell } from '../shell/context';
import { FeatureOnDialog } from './feature-on-dialog';
import { policyHistoryQuery, policyQuery, useOrgRefresh } from './org-data';
import {
  policyDraftDiff,
  policyOffAsks,
  policySnap,
  policyWith,
  type PolicyDraft,
} from './policy-draft';
import { policyHistoryItem } from './policy-history';

/** Сколько записей истории видно (прототип: `h.slice(0, 20)`); в заголовке — сколько всего. */
const HISTORY_SHOWN = 20;

/**
 * «Моя организация» → «Учётная политика» (прототип modules/org.js, renderOrg → policy): функции с
 * «что даёт» и разделами страницы контрагента, подтверждение задач и сдачи отчётов, «Сдача отчёта только
 * после оплаты», дни напоминаний по умолчанию и история изменений. Менять может только владелец (право
 * «Настройки и учётная политика»), остальные видят то же только для просмотра. «Пройти опросник
 * (заново)» открывает опросник приветствия (задача 2.33).
 *
 * Доработки 29.11.2026, «Кнопка «Изменить»», п. 2 и «Учётная политика» блоками (прототип v176
 * `og-bar`, `polSave`, `.pol-feats`, `.pol-grid`): до «Изменить» переключатели и поля недоступны; после
 * неё правки копятся в черновике (`policy-draft.ts`), закреплённая строка показывает их число,
 * «Сохранить» отправляет всё одним запросом с версией, «Отмена» и уход с вкладки — отбрасывают.
 * Функции — в несколько колонок, остальные блоки — в три колонки.
 */
export function OrgPolicyTab() {
  const t = useT();
  const { access } = useShell();
  const policy = useQuery(policyQuery);
  if (policy.isError) return <Note tone="bad">{t('org.load_error')}</Note>;
  // Заглушка `aria-busy`: «Показать как» ждёт её, а не пустой экран (docs/typical-mistakes.md № 81).
  if (!policy.data) return <div className="min-h-[200px]" aria-busy="true" data-org-loading="" />;
  return <PolicyEdit policy={policy.data} readOnly={!access.can('org')} />;
}

function PolicyEdit({ policy: saved, readOnly }: { policy: OrgPolicy; readOnly: boolean }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const refresh = useOrgRefresh();
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  /** Черновик после «Изменить»; `null` — только просмотр. */
  const [draft, setDraft] = useState<PolicyDraft | null>(null);
  /**
   * Версия политики на момент «Изменить»: политику перечитали, пока черновик открыт (чужая правка,
   * опросник), — «Сохранить» отвечает «запись изменена другим пользователем», а не затирает её.
   */
  const [draftVersion, setDraftVersion] = useState(saved.version);
  /** Только что включённые функции — окно «Функция «…» включена». */
  const [enabled, setEnabled] = useState<Feature[]>([]);
  const [enabledOpen, setEnabledOpen] = useState(false);
  /** «Посмотреть на примере» у выключенного «Управленческого учёта». */
  const [mgmtPre, setMgmtPre] = useState(false);
  /** Сколько отчётов ждут подтверждения — вопрос «Выключить подтверждение сдачи?». */
  const [waiting, setWaiting] = useState(0);
  /**
   * Вопрос «Выключить статус «В работе»?» (прототип v195 `polSave`): сколько отчётов «В работе» станут
   * «К сдаче» и сколько ждут подтверждения — следующий вопрос, если выключается и подтверждение.
   */
  const [inWorkOff, setInWorkOff] = useState({ n: 0, waiting: 0 });
  const welcome = useWelcome();
  const owner = useShell().editor?.isOwner ?? false;
  const onboarding = useQuery(onboardingQuery).data;
  const policy = policyWith(saved, draft);
  const off = readOnly || !draft || busy || changed;
  const feature = (f: Feature) => t(`org.feature.${f}`);
  const diff = draft ? policyDraftDiff(saved, draft) : null;
  const mgmtOn = owner && enabled.includes('mgmt');
  const edit = (next: Partial<PolicyDraft>) => setDraft((d) => (d ? { ...d, ...next } : d));

  /** «Включить» в окне «Управленческий учёт»: одна функция, без черновика. */
  const enableMgmt = async () => {
    setBusy(true);
    const res = await callApi(() =>
      api.api.org.policy.$patch({
        json: { version: saved.version, features: { ...saved.features, mgmt: true } },
      }),
    );
    setBusy(false);
    if (!res.ok) {
      if (res.error.code === 'record_changed') setChanged(true);
      else toast(errorText(res.error), { bad: true, icon: 'alert' });
      return;
    }
    client.setQueryData(policyQuery.queryKey, OrgPolicy.parse(res.data));
    refresh(true);
    setEnabled(['mgmt']);
    setEnabledOpen(true);
  };

  /** Все правки одним запросом с версией. */
  const commit = async () => {
    if (!diff) return;
    setBusy(true);
    const res = await callApi(() =>
      api.api.org.policy.$patch({ json: { version: draftVersion, ...diff.patch } }),
    );
    setBusy(false);
    if (!res.ok) {
      if (res.error.code === 'record_changed') setChanged(true);
      else toast(errorText(res.error), { bad: true, icon: 'alert' });
      return;
    }
    client.setQueryData(policyQuery.queryKey, OrgPolicy.parse(res.data));
    refresh(diff.patch.features !== undefined);
    setDraft(null);
    if (diff.enabled.length) {
      setEnabled(diff.enabled);
      setEnabledOpen(true);
    } else {
      toast(t(`org.policy.saved_n.${pluralForm(diff.count)}`, { n: diff.count }), {
        icon: 'check',
      });
    }
  };

  /**
   * «Сохранить» (прототип `polSave`): правок нет — «Изменений нет»; выключается «Статус «В работе»», а
   * отчёты «В работе» есть, или выключается подтверждение сдачи, а отчёты ждут подтверждения, — сначала
   * вопрос с их числом и кнопкой «Выключить и сохранить» (оба — по очереди, как в прототипе v195).
   */
  const save = async () => {
    if (!diff) return;
    if (!diff.count) {
      setDraft(null);
      return toast(t('org.policy.no_changes'));
    }
    if (diff.patch.reportConfirm === false || diff.patch.inWorkStatus === false) {
      setBusy(true);
      const res = await callApi(() => api.api.org.policy['waiting-reports'].$get());
      setBusy(false);
      if (!res.ok) return toast(errorText(res.error), { bad: true, icon: 'alert' });
      const asks = policyOffAsks(diff.patch, OrgWaitingReports.parse(res.data));
      if (asks.inWork > 0) return setInWorkOff({ n: asks.inWork, waiting: asks.waiting });
      if (asks.waiting > 0) return setWaiting(asks.waiting);
    }
    await commit();
  };

  const reload = async () => {
    setBusy(true);
    await client.invalidateQueries({ queryKey: policyQuery.queryKey });
    setBusy(false);
    setChanged(false);
    setDraft(null);
  };

  /** Проверки зависимостей функций — сразу, по черновику (прототип: «Сначала включите …»). */
  const toggleFeature = (f: Feature, on: boolean) => {
    const problem = featureChangeProblem(policy.features, { ...policy.features, [f]: on });
    if (problem) {
      const key =
        problem.code === 'feature_requires' ? 'org.feature.requires' : 'org.feature.required_by';
      return toast(t(key, { name: feature(problem.feature) }), { bad: true, icon: 'alert' });
    }
    if (draft) edit({ features: { ...draft.features, [f]: on } });
  };

  const togglePage = (section: PageSection, on: boolean) => {
    const next = new Set(policy.pageSections);
    if (on) next.add(section);
    else next.delete(section);
    edit({ pageSections: normalizePageSections([...next]) });
  };

  return (
    <div className="flex flex-col gap-3.5" data-policy={draft ? 'edit' : 'view'}>
      {readOnly ? <Note icon="lock">{t('org.policy.readonly')}</Note> : null}
      {readOnly ? null : draft ? (
        <div
          data-policy-bar="edit"
          className="sticky top-0 z-[5] flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-xl border border-line-strong bg-raised py-2 pr-2.5 pl-3.5 text-[13px] shadow-pane"
        >
          <span className="inline-flex flex-auto flex-wrap items-center gap-1.5">
            <Icon name="edit" size="sm" />
            <b>{t('org.policy.edit_bar')}</b>
            <span className="text-muted">
              {diff?.count
                ? t('org.policy.edit_count', { n: diff.count })
                : t('org.policy.edit_none')}
            </span>
          </span>
          <button
            type="button"
            className={`${buttonClass('ghost')} max-md:flex-auto max-md:justify-center`}
            data-policy-cancel=""
            disabled={busy}
            onClick={() => setDraft(null)}
          >
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            className={`${buttonClass('cta')} max-md:flex-auto max-md:justify-center`}
            data-policy-save=""
            disabled={busy || changed}
            onClick={() => void save()}
          >
            {t('btn.save')}
          </button>
        </div>
      ) : (
        <div
          data-policy-bar="view"
          className="flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-xl border border-line bg-pane-alt py-2 pr-2.5 pl-3.5 text-[13px]"
        >
          <span className="inline-flex flex-auto flex-wrap items-center gap-1.5 text-muted">
            <Icon name="lock" size="sm" />
            {t('org.policy.view_line')}
          </span>
          <button
            type="button"
            className={`${buttonClass('default')} max-md:flex-auto max-md:justify-center`}
            data-policy-edit=""
            onClick={() => {
              setDraft(policySnap(saved));
              setDraftVersion(saved.version);
            }}
          >
            <Icon name="edit" size="sm" />
            {t('org.edit')}
          </button>
        </div>
      )}
      {changed ? (
        <RecordChangedNotice
          message={t('err.record_changed')}
          reloadLabel={t('form.reload')}
          onReload={() => void reload()}
          reloading={busy}
        />
      ) : null}
      <Box
        title={t('org.policy.features')}
        actions={
          readOnly ? null : (
            <button
              type="button"
              data-quiz-open=""
              title={t('onboarding.quiz_title')}
              disabled={!onboarding?.content}
              onClick={() => welcome.open('retake')}
              className={buttonClass('default', 'sm')}
            >
              <Icon name="list" size="sm" />
              {t(onboarding?.quizDone ? 'onboarding.quiz_again' : 'onboarding.quiz')}
            </button>
          )
        }
      >
        {/* Прототип v139 («Меньше текста»): короткая строка, подробности — под «?». */}
        <span className="-mt-1 text-[12px] leading-[1.4] text-muted">
          {t('org.policy.features_short')}
          <HelpTip label={t('org.policy.features')} text={t('org.policy.features_hint')} />
        </span>
        <div
          className="mt-1 grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-x-[22px] max-md:grid-cols-1"
          data-policy-features=""
        >
          {FEATURES.map((f) => {
            const needs = FEATURE_REQUIRES[f]?.[0];
            return (
              <Fragment key={f}>
                <CheckRow
                  data-feat-row={f}
                  checked={policy.features[f]}
                  disabled={off}
                  onChange={(on) => toggleFeature(f, on)}
                  label={feature(f)}
                  tip={
                    <HelpTip
                      label={t('org.feature.more', { name: feature(f) })}
                      text={`${t('org.feature.benefit_line', { text: t(`org.feature.${f}.benefit`) })}${needs ? ` ${t('org.feature.needs_tip', { name: feature(needs) })}` : ''}`}
                    />
                  }
                >
                  <Hint>
                    {t(`org.feature.${f}.hint`)}
                    {needs ? ` · ${t('org.feature.needs', { name: feature(needs) })}` : null}
                  </Hint>
                </CheckRow>
                {f === 'mgmt' && !policy.features.mgmt ? (
                  <button
                    type="button"
                    data-ma-pre=""
                    className={`${linkButtonClass()} -mt-1 mb-2 ml-[52px] self-start justify-self-start`}
                    onClick={() => setMgmtPre(true)}
                  >
                    {t('ma.on.example')}
                  </button>
                ) : null}
                {f === 'cppage' && policy.features.cppage ? (
                  <PageSections
                    policy={policy}
                    disabled={off}
                    onToggle={togglePage}
                    onUpload={(on) => edit({ cpFilesUpload: on })}
                  />
                ) : null}
              </Fragment>
            );
          })}
        </div>
      </Box>
      <div
        className="columns-[3_300px] gap-x-3.5 max-md:columns-1 [&>*]:mb-3.5 [&>*]:break-inside-avoid"
        data-policy-grid=""
      >
        {saved.features.mgmt ? <MgmtPolicyBox /> : null}
        {policy.features.tasks ? (
          <Box title={t('org.policy.tasks')}>
            <CheckRow
              data-task-confirm=""
              checked={policy.taskConfirm}
              disabled={off}
              onChange={(on) => edit({ taskConfirm: on })}
              label={t('org.policy.task_confirm')}
              tip={
                <HelpTip
                  label={t('org.policy.task_confirm')}
                  text={t('org.policy.task_confirm_hint')}
                />
              }
            >
              <Hint>{t('org.policy.task_confirm_short')}</Hint>
            </CheckRow>
          </Box>
        ) : null}
        <Box title={t('org.policy.reports')}>
          <CheckRow
            data-report-confirm=""
            checked={policy.reportConfirm}
            disabled={off}
            onChange={(on) => edit({ reportConfirm: on })}
            label={t('org.policy.report_confirm')}
            tip={
              <HelpTip
                label={t('org.policy.report_confirm')}
                text={t('org.policy.report_confirm_hint')}
              />
            }
          >
            <Hint>{t('org.policy.report_confirm_short')}</Hint>
          </CheckRow>
          {policy.reportConfirm ? (
            <WaitDays
              key={`${policy.confirmWaitDays}:${draft ? 'edit' : 'view'}`}
              value={policy.confirmWaitDays}
              disabled={off}
              onSave={(n) => edit({ confirmWaitDays: n })}
            />
          ) : null}
          {policy.features.taxpay ? (
            <CheckRow
              checked={policy.payBeforeSubmit}
              disabled={off}
              onChange={(on) => edit({ payBeforeSubmit: on })}
              label={t('org.policy.pay_first')}
              tip={
                <HelpTip label={t('org.policy.pay_first')} text={t('org.policy.pay_first_hint')} />
              }
            >
              <Hint>{t('org.policy.pay_first_short')}</Hint>
            </CheckRow>
          ) : null}
          {policy.features.taxpay ? (
            <CheckRow
              data-policy-part-pay=""
              checked={policy.partialPay}
              disabled={off}
              onChange={(on) => edit({ partialPay: on })}
              label={t('org.policy.part_pay')}
              tip={
                <HelpTip label={t('org.policy.part_pay')} text={t('org.policy.part_pay_hint')} />
              }
            >
              <Hint>{t('org.policy.part_pay_short')}</Hint>
            </CheckRow>
          ) : null}
          <CheckRow
            data-policy-work-st=""
            checked={policy.inWorkStatus}
            disabled={off}
            onChange={(on) => edit({ inWorkStatus: on })}
            label={t('org.policy.work_st')}
            tip={<HelpTip label={t('org.policy.work_st')} text={t('org.policy.work_st_hint')} />}
          >
            <Hint>{t('org.policy.work_st_short')}</Hint>
          </CheckRow>
        </Box>
        <RemindDays
          days={policy.remindDays}
          readOnly={readOnly || !draft}
          disabled={off}
          onSave={(days) => edit({ remindDays: [...days].sort((a, b) => b - a) })}
        />
        <PolicyHistory />
      </div>
      <ConfirmDialog
        open={inWorkOff.n > 0}
        onClose={() => setInWorkOff((v) => ({ ...v, n: 0 }))}
        title={t('org.policy.work_st_off.title')}
        text={t(`org.policy.work_st_off.text.${pluralForm(inWorkOff.n)}`, { n: inWorkOff.n })}
        ok={t('org.policy.off_and_save')}
        onConfirm={() => (inWorkOff.waiting > 0 ? setWaiting(inWorkOff.waiting) : void commit())}
      />
      <ConfirmDialog
        open={waiting > 0}
        onClose={() => setWaiting(0)}
        title={t('report.confirm_off.title')}
        text={t(`report.confirm_off.text.${pluralForm(waiting)}`, { n: waiting })}
        ok={t('org.policy.off_and_save')}
        onConfirm={() => void commit()}
      />
      {/* «Управленческий учёт» включил владелец — своё окно: настроить, урок, пример. */}
      <FeatureOnDialog
        features={enabled}
        open={enabledOpen && !mgmtOn}
        onClose={() => setEnabledOpen(false)}
      />
      <MgmtOnDialog open={enabledOpen && mgmtOn} onClose={() => setEnabledOpen(false)} />
      <MgmtPreDialog
        open={mgmtPre}
        onClose={() => setMgmtPre(false)}
        onEnable={owner && !draft ? () => void enableMgmt() : null}
      />
    </div>
  );
}

/**
 * Разделы страницы контрагента под переключателем «Страница контрагента по ссылке» (прототип
 * modules/org.js, pgPolHtml): раздел функции, которая выключена, недоступен с пояснением.
 */
function PageSections({
  policy,
  disabled,
  onToggle,
  onUpload,
}: {
  policy: OrgPolicy;
  disabled: boolean;
  onToggle: (section: PageSection, on: boolean) => void;
  /** «Контрагент может отправлять файлы» под разделом «Файлы» (прототип v112 `pol-cpup`). */
  onUpload: (on: boolean) => void;
}) {
  const t = useT();
  return (
    <div data-page-sections="" className="-mt-1 mb-1.5 ml-[52px] flex flex-col gap-0.5 max-md:ml-0">
      <Hint>{t('org.page.hint')}</Hint>
      {PAGE_SECTIONS.map((s) => {
        const needs = PAGE_SECTION_FEATURE[s];
        const unavailable = needs !== undefined && !policy.features[needs];
        return (
          <Fragment key={s}>
            <CheckRow
              kind="check"
              compact
              data-page-section={s}
              checked={policy.pageSections.includes(s)}
              disabled={disabled || unavailable}
              onChange={(on) => onToggle(s, on)}
              label={t(`org.page.section.${s}`)}
            >
              {unavailable ? (
                <Hint>{t('org.page.needs', { name: t(`org.feature.${needs}`) })}</Hint>
              ) : null}
            </CheckRow>
            {s === 'files' ? (
              <div className="ml-7">
                <CheckRow
                  kind="check"
                  compact
                  data-page-upload=""
                  checked={policy.cpFilesUpload}
                  disabled={disabled || unavailable}
                  onChange={onUpload}
                  label={t('files.sent.upload')}
                >
                  <Hint>{t('files.sent.upload.policy_hint')}</Hint>
                </CheckRow>
              </div>
            ) : null}
          </Fragment>
        );
      })}
    </div>
  );
}

/** «Напомнить о неподтверждённой сдаче через, дней»: 1–30, сохраняется при уходе из поля. */
function WaitDays({
  value,
  disabled,
  onSave,
}: {
  value: number;
  disabled: boolean;
  onSave: (n: number) => void;
}) {
  const t = useT();
  const id = useId();
  const [error, setError] = useState<string | undefined>();
  return (
    <FormGrid>
      <Field
        id={id}
        label={t('org.policy.wait_days')}
        hint={t('org.policy.wait_days_hint')}
        error={error}
      >
        {(c) => (
          <input
            {...c}
            type="text"
            inputMode="numeric"
            defaultValue={value}
            disabled={disabled}
            className={inputClass()}
            onChange={() => setError(undefined)}
            onBlur={(e) => {
              const n = Number(e.target.value.trim());
              if (!isValidConfirmWaitDays(n)) {
                setError(t('err.confirm_wait_days_invalid'));
                e.target.value = String(value);
                return;
              }
              if (n !== value) onSave(n);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        )}
      </Field>
    </FormGrid>
  );
}

/**
 * «Напоминания о сроках по умолчанию» (прототип: chip «за N дней» с крестиком, поле «+ день» по Enter,
 * метка «в день срока — всегда»): дни от 1 до 60 — иначе ошибка под полем «От 1 до 60 дней» (ТЗ
 * «Учётная политика»), от большего к меньшему; повтор не добавляется — уведомление «За N дней уже есть
 * в наборе».
 */
function RemindDays({
  days,
  readOnly,
  disabled,
  onSave,
}: {
  days: readonly number[];
  readOnly: boolean;
  disabled: boolean;
  onSave: (days: number[], done?: string) => void;
}) {
  const t = useT();
  const toast = useToast();
  const id = `${useId()}-day`;
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | undefined>();
  const add = () => {
    const n = Number(draft.trim());
    if (!draft.trim()) return;
    if (!isValidRemindDays([n])) return setError(t('err.remind_days_invalid'));
    setDraft('');
    if (days.includes(n)) return toast(t(`org.remind.exists.${pluralForm(n)}`, { n }));
    onSave([...days, n], t('org.remind.saved'));
  };
  return (
    <Box title={t('org.remind.title')}>
      <div className="flex flex-wrap items-center gap-2" data-remind-days="">
        {days.map((d) => (
          <Chip
            key={d}
            id={String(d)}
            clear={t('org.remind.remove')}
            onClear={
              readOnly
                ? undefined
                : () => {
                    if (!disabled) onSave(days.filter((x) => x !== d));
                  }
            }
          >
            {t(`org.remind.day.${pluralForm(d)}`, { n: d })}
          </Chip>
        ))}
        {readOnly ? null : (
          <input
            {...fieldControl({ id, error })}
            type="text"
            inputMode="numeric"
            aria-label={t('org.remind.add_label')}
            placeholder={t('org.remind.add')}
            value={draft}
            disabled={disabled}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') add();
            }}
            className={`${inputClass({ full: false })} w-24`}
          />
        )}
        <Pill tone="ok" icon="lock">
          {t('org.remind.deadline')}
        </Pill>
      </div>
      {error ? (
        <div id={`${id}-err`} className="flex items-start gap-[5px] text-[12px] text-danger">
          <Icon name="alert" size="sm" className="mt-px" />
          <span>{error}</span>
        </div>
      ) : null}
      <Hint>
        {t('org.remind.short')}
        <HelpTip label={t('org.remind.title')} text={t('org.remind.hint')} />
      </Hint>
    </Box>
  );
}

/** «История изменений учётной политики · N»: последние 20 записей лентой, сначала новые. */
function PolicyHistory() {
  const t = useT();
  const history = useQuery(policyHistoryQuery);
  // Пока история грузится — заглушка `aria-busy`: показ ждёт блок (docs/typical-mistakes.md № 81).
  // При ошибке блока нет, как и раньше.
  if (history.isError) return null;
  if (!history.data) return <div className="min-h-10" aria-busy="true" data-org-loading="" />;
  const items = history.data.items
    .slice(0, HISTORY_SHOWN)
    .map((h, i) => policyHistoryItem(h, i, t));
  const title = t('org.history.title', { n: history.data.total });
  return (
    <Box title={title}>
      {items.length > 0 ? (
        <Timeline items={items} label={title} />
      ) : (
        <span className="text-faint">{t('org.history.empty')}</span>
      )}
    </Box>
  );
}
