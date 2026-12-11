'use client';

import {
  dmLinkCode,
  dmLinkTill,
  DM_LINK_CODE_RE,
  DM_LINK_NAME_MAX,
  formatDateRu,
  pluralForm,
  type DmLinkState,
} from '@buhuchet/domain';
import type { DmLinkForm, DmLinkReady, DmLinkRow, DmLinkTemplateOption } from '@buhuchet/shared';
import {
  buttonClass,
  CHECKBOX_CLASS,
  ConfirmDialog,
  Field,
  Icon,
  inputClass,
  KeyValues,
  Modal,
  MONO_CLASS,
  Note,
  Pill,
  Segments,
  useToast,
  type ActionEntry,
  type IconName,
} from '@buhuchet/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useId, useState, type ComponentProps } from 'react';
import type { ApiErrorLike } from '../l10n/translate';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { useCopyText } from '../kb/video/video-copy';
import { useErrorText, useFailText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { ContractorSelect } from '../shell/contractor-select';
import { DM_LINK_GRID, issueLink, linkFormQuery, readyOf, revokeLink } from './links-data';
import {
  outParamProblems,
  outParamsOf,
  outParamsToSend,
  type DmParamProblem,
  type DmParamValues,
} from './out-model';
import { ParamInput } from './param-input';

/*
 * «Витрина данных» → «Ссылки»: окно «Новая ссылка на дашборд», «Ссылка готова», «Отозвать»
 * (доработки 11.12.2026: дашборды, блок 5, пункты 2–4; блок 7, пункт 9; прототип v207 `dlNewDlg`,
 * `dlReady`, `dlRevoke`). Окно ссылки с журналом и «Сменить код» — этап 2 (docs/deviations.md п. О-178).
 */

type PillTone = NonNullable<ComponentProps<typeof Pill>['tone']>;

/** Состояние ссылки (прототип `DL_ST`). */
export const LINK_PILL: Readonly<Record<DmLinkState, { tone: PillTone; icon: IconName }>> = {
  active: { tone: 'ok', icon: 'check' },
  expired: { tone: 'plain', icon: 'clock' },
  revoked: { tone: 'plain', icon: 'ban' },
  closed: { tone: 'bad', icon: 'lock' },
};

export function LinkStatePill({ t, state }: { t: Translate; state: DmLinkState }) {
  return (
    <Pill tone={LINK_PILL[state].tone} icon={LINK_PILL[state].icon}>
      {t(`dm.lnk.state.${state}`)}
    </Pill>
  );
}

/** «30 дней» (прототип `${d} ${plural(d,'день','дня','дней')}`). */
export function linkTermText(t: Translate, days: number): string {
  return t(`dm.lnk.new.term.${pluralForm(days)}`, { n: days });
}

/** Случайное целое 0…n−1 без смещения (прототип `dlCode`: `crypto.getRandomValues` с отбрасыванием). */
function browserRandomInt(n: number): number {
  const a = new Uint32Array(1);
  const lim = Math.floor(4294967296 / n) * n;
  let x: number;
  do {
    crypto.getRandomValues(a);
    x = a[0]!;
  } while (x >= lim);
  return x % n;
}

/** Код окна: случайный, 2 цифры и 2 буквы (прототип `dlCode`). */
export const newLinkCode = () => dmLinkCode(browserRandomInt);

/** Шаблон по умолчанию: заданный, иначе «Отчёты к сдаче» (прототип `reports-due`), иначе первый. */
export function linkDefaultTemplate(
  list: readonly DmLinkTemplateOption[],
  code?: string,
): DmLinkTemplateOption | null {
  return (
    list.find((x) => x.code === code) ??
    list.find((x) => x.code === 'reports-due') ??
    list[0] ??
    null
  );
}

/** Поле, к которому относится ошибка сервера (`details.field`). */
function errorField(error: ApiErrorLike): string | null {
  const d = error.details;
  return d && typeof d === 'object' && 'field' in d && typeof d.field === 'string' ? d.field : null;
}

/** Группы поля «Шаблон с дашбордом» по модулям (прототип `dmOptHtml`). */
function templateGroups(t: Translate, list: readonly DmLinkTemplateOption[]) {
  const groups: { label: string; items: DmLinkTemplateOption[] }[] = [];
  for (const tpl of list) {
    const label = t(`dm.mod.${tpl.module ?? 'other'}`);
    let group = groups.find((g) => g.label === label);
    if (!group) groups.push((group = { label, items: [] }));
    group.items.push(tpl);
  }
  return groups;
}

interface LinkErrors {
  template?: string;
  name?: string;
  contractor?: string;
  code?: string;
  params?: Record<string, string>;
}

/**
 * «Новая ссылка на дашборд» (прототип `dlNewDlg`): шаблон с дашбордом, название, срок, контрагент
 * (у шаблона со столбцом «Контрагент»), «Закрепить параметры шаблона», код (случайный или свой) и
 * «Сообщать мне об открытиях». Название и свой код проверяются сразу, остальное — сервером.
 */
function NewLinkDialog({
  form,
  contractorId: presetCp,
  open,
  onClose,
  onIssued,
}: {
  form: DmLinkForm;
  /** «Выдать дашборд» со страницы контрагента: контрагент выбран, шаблоны — со столбцом «Контрагент». */
  contractorId?: string;
  open: boolean;
  onClose: () => void;
  onIssued: (ready: DmLinkReady) => void;
}) {
  const t = useT();
  const id = useId();
  const toast = useToast();
  const errorText = useErrorText();
  const list = presetCp ? form.templates.filter((x) => x.cp) : form.templates;
  const [tplId, setTplId] = useState(() => linkDefaultTemplate(list)?.id ?? '');
  const tpl = list.find((x) => x.id === tplId) ?? list[0]!;
  const [name, setName] = useState('');
  const [term, setTerm] = useState(form.defaultTerm);
  const [cp, setCp] = useState(presetCp ?? '');
  const [fix, setFix] = useState(false);
  const [values, setValues] = useState<DmParamValues>(() => outParamsOf(tpl.params, null));
  const [own, setOwn] = useState(false);
  const [code, setCode] = useState(newLinkCode);
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<LinkErrors>({});
  const contractors = form.contractors;
  const cpOn = tpl.cp;

  const pickTemplate = (next: string) => {
    const x = list.find((y) => y.id === next);
    if (!x) return;
    setTplId(next);
    setValues(outParamsOf(x.params, null));
    if (!x.cp && !presetCp) setCp('');
    setErrors((e) => ({ ...e, template: undefined, contractor: undefined, params: undefined }));
  };

  const submit = async () => {
    const text = name.trim().replace(/\s+/g, ' ');
    const next: LinkErrors = {};
    if (!text) next.name = t('err.dm_link_title_required');
    else if (text.length > DM_LINK_NAME_MAX) {
      next.name = t('err.dm_link_title_too_long', { max: DM_LINK_NAME_MAX });
    }
    if (own && !DM_LINK_CODE_RE.test(code.trim())) next.code = t('err.dm_link_code_format');
    let params: Record<string, string | null> | null = null;
    if (fix && tpl.params.length) {
      const problems: Record<string, DmParamProblem> = outParamProblems(tpl.params, values);
      if (Object.keys(problems).length) {
        next.params = Object.fromEntries(
          Object.entries(problems).map(([k, v]) => [k, t(`dm.par.err.${v}`)]),
        );
      } else params = outParamsToSend(tpl.params, values);
    }
    setErrors(next);
    if (next.name || next.code || next.params) return;
    setBusy(true);
    const res = await issueLink({
      templateId: tpl.id,
      name: text,
      term,
      contractorId: cpOn && cp ? cp : null,
      params,
      code: code.trim(),
      notify,
    });
    setBusy(false);
    if (!res.ok) {
      const msg = errorText(res.error);
      const field = errorField(res.error);
      const c = res.error.code;
      if (c.startsWith('dm_link_title')) return setErrors({ name: msg });
      if (c === 'dm_link_code_format') return setErrors({ code: msg });
      if (c === 'dm_link_template') return setErrors({ template: msg });
      if (c === 'dm_link_cp' || c === 'dm_link_cp_column') return setErrors({ contractor: msg });
      if (c === 'dm_bad_param' && field) return setErrors({ params: { [field]: msg } });
      return toast(msg, { bad: true });
    }
    const ready = readyOf(res.data);
    if (!ready.success) return toast(t('err.unknown'), { bad: true });
    onIssued(ready.data);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="wide"
      title={t('dm.lnk.new.title')}
      sub={t('dm.lnk.new.sub')}
      dirty={name.trim() !== ''}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            className={buttonClass('cta')}
            disabled={busy}
            onClick={() => void submit()}
            data-dl-ok=""
          >
            <Icon name="link" size="sm" />
            {t('dm.lnk.new.ok')}
          </button>
        </>
      }
    >
      <div data-dl-new="" className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
        <Field id={`${id}-tpl`} label={t('dm.lnk.new.tpl')} required error={errors.template}>
          {(control) => (
            <select
              {...control}
              className={inputClass()}
              value={tpl.id}
              data-dl-tpl=""
              onChange={(e) => pickTemplate(e.target.value)}
            >
              {templateGroups(t, list).map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.items.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
        </Field>
        <Field
          id={`${id}-name`}
          label={t('dm.lnk.new.name')}
          required
          hint={t('dm.lnk.new.name_hint')}
          error={errors.name}
        >
          {(control) => (
            <input
              {...control}
              className={inputClass()}
              value={name}
              maxLength={DM_LINK_NAME_MAX}
              placeholder={t('dm.lnk.new.name_ph')}
              data-dl-name=""
              onChange={(e) => {
                setName(e.target.value);
                setErrors((x) => ({ ...x, name: undefined }));
              }}
            />
          )}
        </Field>
        <Field
          id={`${id}-term`}
          label={t('dm.lnk.new.term')}
          full
          hint={t('dm.lnk.new.term_hint', { date: formatDateRu(dmLinkTill(new Date(), term)) })}
        >
          <div data-dl-term={term}>
            <Segments<string>
              label={t('dm.lnk.new.term')}
              options={form.terms.map((d) => ({ value: `${d}`, label: linkTermText(t, d) }))}
              value={`${term}`}
              onChange={(d) => setTerm(Number(d))}
            />
          </div>
        </Field>
        <Field
          id={`${id}-cp`}
          label={t('dm.lnk.new.cp')}
          full
          hint={cpOn && cp ? t('dm.lnk.new.cp_hint') : undefined}
          error={errors.contractor}
        >
          {(control) =>
            cpOn ? (
              <ContractorSelect
                {...control}
                className={inputClass()}
                contractors={contractors}
                value={cp}
                empty={t('dm.lnk.cp_all')}
                data-dl-cp=""
                onChange={(v) => {
                  setCp(v);
                  setErrors((x) => ({ ...x, contractor: undefined }));
                }}
              />
            ) : (
              <span className="py-2 text-faint" data-dl-cp-none="">
                {t('dm.lnk.new.cp_none')}
              </span>
            )
          }
        </Field>
        {!(cpOn && cp) ? (
          <div className="col-span-full" data-dl-all-warn="">
            <Note tone="warn" icon="alert">
              {t('dm.lnk.new.all_warn')}
            </Note>
          </div>
        ) : null}
        <div className="col-span-full flex flex-col gap-2" data-dl-fix-box="">
          {tpl.params.length ? (
            <>
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  className={CHECKBOX_CLASS}
                  checked={fix}
                  data-dl-fix=""
                  onChange={(e) => {
                    setFix(e.target.checked);
                    setErrors((x) => ({ ...x, params: undefined }));
                  }}
                />
                <span>
                  {t('dm.lnk.new.fix')}{' '}
                  <span className="text-[12px] text-muted">{t('dm.lnk.new.fix_hint')}</span>
                </span>
              </label>
              {fix ? (
                <div className="flex flex-wrap items-end gap-x-3 gap-y-2.5" data-dl-pars="">
                  {tpl.params.map((p) => (
                    <div
                      key={p.code}
                      className="min-w-[150px] flex-[0_1_auto] max-md:flex-[1_1_100%]"
                    >
                      <Field
                        id={`${id}-p-${p.code}`}
                        label={p.name}
                        required={p.required}
                        error={errors.params?.[p.code]}
                      >
                        {(c) => (
                          <ParamInput
                            t={t}
                            param={p}
                            control={c}
                            value={values[p.code] ?? ''}
                            onChange={(v) => {
                              setValues((old) => ({ ...old, [p.code]: v }));
                              setErrors((x) => ({ ...x, params: undefined }));
                            }}
                          />
                        )}
                      </Field>
                    </div>
                  ))}
                </div>
              ) : null}
            </>
          ) : (
            <span className="text-faint">{t('dm.lnk.new.no_params')}</span>
          )}
        </div>
        <Field
          id={`${id}-code`}
          label={t('dm.lnk.new.code')}
          full
          hint={t('dm.lnk.new.code_hint')}
          error={errors.code}
        >
          {(control) => (
            <div className="flex flex-wrap items-center gap-2.5">
              {own ? (
                <input
                  {...control}
                  className={`${inputClass()} ${MONO_CLASS} max-w-[120px]`}
                  value={code}
                  maxLength={4}
                  autoComplete="off"
                  spellCheck={false}
                  data-dl-code-input=""
                  onChange={(e) => {
                    setCode(e.target.value);
                    setErrors((x) => ({ ...x, code: undefined }));
                  }}
                />
              ) : (
                <>
                  <b className={`${MONO_CLASS} text-[18px] tracking-[.12em]`} data-dl-code="">
                    {code}
                  </b>
                  <button
                    type="button"
                    className={buttonClass('default', 'sm')}
                    data-dl-code-new=""
                    onClick={() => setCode(newLinkCode())}
                  >
                    <Icon name="refresh" size="sm" />
                    {t('dm.lnk.new.code_other')}
                  </button>
                </>
              )}
              <button
                type="button"
                className="cursor-pointer border-0 bg-transparent p-0 text-accent underline-offset-2 hover:underline"
                data-dl-code-own=""
                onClick={() => {
                  if (own) setCode(newLinkCode());
                  setOwn(!own);
                  setErrors((x) => ({ ...x, code: undefined }));
                }}
              >
                {t(own ? 'dm.lnk.new.code_random' : 'dm.lnk.new.code_own')}
              </button>
            </div>
          )}
        </Field>
        <label className="col-span-full flex cursor-pointer items-start gap-2.5">
          <input
            type="checkbox"
            className={`${CHECKBOX_CLASS} mt-0.5`}
            checked={notify}
            data-dl-notify=""
            onChange={(e) => setNotify(e.target.checked)}
          />
          <span>
            {t('dm.lnk.new.notify')}{' '}
            <span className="text-[12px] text-muted">{t('dm.lnk.new.notify_hint')}</span>
          </span>
        </label>
      </div>
    </Modal>
  );
}

/** «Ссылка готова» (прототип `dlReady`): ссылка и код с копированием, совет отправить код отдельно. */
function LinkReadyDialog({
  ready,
  open,
  onClose,
}: {
  ready: DmLinkReady;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const copier = useCopyText();
  // Значение копируется нажатием на него (прототип `dmCp`): ссылка показана без «https://», а
  // копируется целиком.
  const chip = (value: string, shown: string, ok: string, attr: string) => (
    <button
      type="button"
      title={t('dm.lnk.copy')}
      data-dl-copy={attr}
      className={`${MONO_CLASS} inline-flex max-w-full cursor-copy items-center gap-1.5 rounded-md border border-line bg-pane-alt px-2 py-[3px] text-left align-middle text-[12.5px] leading-[1.4] break-all text-inherit transition-colors hover:border-line-strong active:bg-row-hover`}
      onClick={() => void copier.copy(value, ok)}
    >
      <span data-dl-value={attr}>{shown}</span>
      <Icon name="copy" size="sm" className="text-muted" />
    </button>
  );
  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        kind="message"
        size="wide"
        sticky
        noMax
        title={t('dm.lnk.ready.title')}
        sub={t('dm.lnk.ready.sub', {
          name: ready.name,
          tpl: ready.tplName,
          date: formatDateRu(ready.till),
        })}
        footer={
          <>
            <a
              className={buttonClass('default')}
              href={ready.path}
              target="_blank"
              rel="noopener noreferrer"
              data-dl-visit=""
            >
              <Icon name="eye" size="sm" />
              {t('dm.lnk.ready.visit')}
            </a>
            <button type="button" className={buttonClass('cta')} onClick={onClose}>
              {t('dm.lnk.ready.done')}
            </button>
          </>
        }
      >
        <div data-dl-ready="" className="flex flex-col gap-3">
          <KeyValues
            columns={2}
            items={[
              {
                id: 'link',
                label: t('dm.lnk.ready.link'),
                value: chip(
                  ready.url,
                  ready.url.replace(/^https?:\/\//, ''),
                  t('dm.lnk.copied_link'),
                  'link',
                ),
                wide: true,
              },
              {
                id: 'code',
                label: t('dm.lnk.ready.code'),
                value: chip(ready.code, ready.code, t('dm.lnk.copied_code'), 'code'),
                wide: true,
              },
            ]}
          />
          <Note icon="info">
            {t('dm.lnk.ready.note')}
            {ready.pinned ? ` ${t('dm.lnk.ready.note_cp')}` : ''}
          </Note>
        </div>
      </Modal>
      {copier.node}
    </>
  );
}

/** Через столько после «Готово» ссылка с кодом забываются (окно к этому времени закрылось). */
const READY_FORGET_MS = 1000;

/**
 * Действия вкладки «Ссылки» (прототип `renderDmLinks` → `actions`, `dlNewDlg`, `dlRevoke`): «+ Ссылка»
 * (со страницы контрагента — с контрагентом), меню строки, окна. Что мешает выдаче, решает сервер
 * (`refusal` окна); отозвать — по `canRevoke` строки. `node` ставится в разметку экрана.
 */
export function useLinkActions() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const failText = useFailText();
  const client = useQueryClient();
  const [form, setForm] = useState<DialogSlot<{
    form: DmLinkForm;
    cp: string | undefined;
  }> | null>(null);
  const [ready, setReady] = useState<DialogSlot<DmLinkReady> | null>(null);
  const [askRevoke, setAskRevoke] = useState<DmLinkRow | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    void client.invalidateQueries({ queryKey: ['list', DM_LINK_GRID] });
    void client.invalidateQueries({ queryKey: ['dm', 'org', 'link-form'] });
    void client.invalidateQueries({ queryKey: ['org', 'dash-links'] });
  }, [client]);

  /** «+ Ссылка»; `contractorId` — «Выдать дашборд» со страницы контрагента (прототип `dlNewDlg({cp})`). */
  const issue = useCallback(
    async (contractorId?: string) => {
      let data: DmLinkForm;
      try {
        data = await client.fetchQuery({ ...linkFormQuery(), staleTime: 0 });
      } catch (err) {
        return toast(failText(err), { bad: true });
      }
      if (data.refusal) {
        return toast(errorText({ code: data.refusal, message: '', details: { max: data.max } }), {
          icon:
            data.refusal === 'dm_link_limit' || data.refusal === 'dm_link_no_template'
              ? 'alert'
              : 'lock',
          bad: true,
        });
      }
      if (contractorId && !data.templates.some((x) => x.cp)) {
        return toast(errorText({ code: 'dm_link_no_template_cp', message: '' }), {
          icon: 'alert',
          bad: true,
        });
      }
      setForm(openSlot({ form: data, cp: contractorId }));
    },
    [client, toast, errorText, failText],
  );

  const issued = useCallback(
    (x: DmLinkReady) => {
      setForm(closeSlot);
      refresh();
      setReady(openSlot(x));
    },
    [refresh],
  );

  const revoke = async (row: DmLinkRow) => {
    if (busy) return;
    setBusy(true);
    const res = await revokeLink(row.id).finally(() => setBusy(false));
    refresh();
    if (!res.ok) return toast(errorText(res.error), { bad: true });
    toast(t('dm.lnk.revoked'), { icon: 'ban' });
  };

  const actions = (row: DmLinkRow): ActionEntry[] =>
    row.canRevoke
      ? [{ id: 'revoke', label: t('dm.lnk.act.revoke'), icon: 'ban', run: () => setAskRevoke(row) }]
      : [];

  const node = (
    <>
      {form ? (
        <NewLinkDialog
          key={`dl-new-${form.n}`}
          form={form.data.form}
          contractorId={form.data.cp}
          open={form.open}
          onClose={() => setForm(closeSlot)}
          onIssued={issued}
        />
      ) : null}
      {ready ? (
        <LinkReadyDialog
          key={`dl-ready-${ready.n}`}
          ready={ready.data}
          open={ready.open}
          onClose={() => {
            setReady(closeSlot);
            // Код и адрес не держим в памяти страницы дольше, чем закрывается окно.
            const n = ready.n;
            setTimeout(
              () => setReady((s) => (s && s.n === n && !s.open ? null : s)),
              READY_FORGET_MS,
            );
          }}
        />
      ) : null}
      <ConfirmDialog
        open={askRevoke !== null}
        onClose={() => setAskRevoke(null)}
        title={t('dm.lnk.revoke.title')}
        text={t(askRevoke?.cpName ? 'dm.lnk.revoke.text_cp' : 'dm.lnk.revoke.text', {
          name: askRevoke?.name ?? '',
        })}
        ok={t('dm.lnk.revoke.ok')}
        danger
        onConfirm={() => askRevoke && void revoke(askRevoke)}
      />
    </>
  );

  return { issue, actions, node };
}
