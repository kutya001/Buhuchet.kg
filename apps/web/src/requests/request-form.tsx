'use client';

import {
  REQUEST_DICT_FORMS,
  REQUEST_FORM_FIELDS,
  REQUEST_LIMITS,
  REQUEST_LINE_MAX,
  REQUEST_TOPIC_MAX,
  REQUEST_TYPO_MAX,
  type RequestDictForm,
  type RequestField,
  type RequestKind,
  type UiTextKey,
} from '@buhuchet/domain';
import { Authorities, RequestCreated, type RequestWhereSchema } from '@buhuchet/shared';
import {
  buttonClass,
  Field,
  FormGrid,
  Icon,
  iconButtonClass,
  inputClass,
  linkButtonClass,
  Modal,
  Note,
  PHONE_QUERY,
  useMediaQuery,
  useToast,
} from '@buhuchet/ui';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { api, apiFailure, callApi } from '../api-client';
import { platformTilesQuery } from '../dicts/dicts-data';
import { REFERENCE_STALE_TIME } from '../query';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { useShell } from '../shell/context';
import { tabHref } from '../shell/modules';
import { fetchSimilar, refreshRequests } from './requests-data';
import { ShotsField, useShotDrafts, useShotUpload } from './request-shots';
import { openRequestCard, type RequestFormPre } from './requests-store';

/*
 * Формы запроса администратору (доработки 28.11.2026: запросы пользователей, блок 2; прототип v169
 * `reqForm`, `reqDictPick`): вопрос, ошибка, опечатка и «Попросить добавить» с формой своего
 * справочника (блок 3). Запрос уходит администратору платформы; после отправки — «Запрос № … отправлен»
 * с «Открыть». Обязательные поля проверяются и здесь, и на сервере (`requestFormProblems`).
 */

/** Есть видимый знак: пробелы и невидимые символы — не текст (как проверяет сервер). */
const filled = (s: string | undefined) => /[^\s\p{Cf}]/u.test(s ?? '');

/** Органы для поля «Орган» формы «Вид отчёта»: действующие, по порядку справочника. */
const organsQuery = queryOptions({
  queryKey: ['requests', 'organs'],
  queryFn: async () => {
    const res = await api.api.authorities.$get({ query: {} });
    if (!res.ok) throw await apiFailure(res);
    return Authorities.parse(await res.json()).items.map((x) => x.name);
  },
  staleTime: REFERENCE_STALE_TIME,
});

const formLabel = (t: Translate, form: RequestDictForm, key: string) =>
  t(`rq.f.${form}.${key}` as UiTextKey);
/** Подсказка поля, если она есть в словаре (у названия, срока, кода ГКЭД…). */
function placeholderOf(t: Translate, form: RequestDictForm, key: string): string | undefined {
  const k = `rq.ph.${form}.${key}` as UiTextKey;
  const text = t(k);
  return text === k ? undefined : text;
}

/** Форма выбора справочника: «Что сделать», значок и справочник под названием (прототип `reqDictPick`). */
export function DictPickDialog({
  open,
  onClose,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (form: RequestDictForm) => void;
}) {
  const t = useT();
  const { access } = useShell();
  const forms = REQUEST_DICT_FORMS.filter((f) => f !== 'dm' || access.can('dmView'));
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      title={t('rq.pick.title')}
      sub={t('rq.pick.sub')}
      footer={
        <>
          <div className="flex-1" />
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('rq.cancel')}
          </button>
        </>
      }
    >
      <div data-rq-pick="" className="flex flex-col gap-1.5">
        {forms.map((f) => (
          <button
            key={f}
            type="button"
            data-rq-pick-form={f}
            onClick={() => onPick(f)}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-raised px-3 py-2.5 text-left hover:bg-row-hover max-md:min-h-12"
          >
            <Icon name={f === 'other' ? 'more' : 'plus'} size="sm" className="text-muted" />
            <span className="flex min-w-0 flex-1 flex-col">
              <b className="font-semibold">{t(`rq.form.${f}.t`)}</b>
              <span className="text-[12px] text-muted">
                {f === 'other' ? t('rq.form.other.hint') : t(`rq.form.${f}.dict`)}
              </span>
            </span>
            <Icon name="right" size="sm" className="text-faint" />
          </button>
        ))}
      </div>
    </Modal>
  );
}

/** Строка «Где» формы: путь, версия, браузер, экран и время; можно убрать и приложить снова. */
function WhereRow({
  where,
  on,
  onToggle,
}: {
  where: RequestWhereSchema;
  on: boolean;
  onToggle: (on: boolean) => void;
}) {
  const t = useT();
  if (!on) {
    return (
      <div className="col-span-full">
        <button
          type="button"
          data-rq-where-add=""
          className={linkButtonClass()}
          onClick={() => onToggle(true)}
        >
          {t('rq.where.add', { path: where.path })}
        </button>
      </div>
    );
  }
  return (
    <div data-rq-where="" className="col-span-full flex flex-col gap-[5px]">
      <span className="text-[12px] font-semibold tracking-[.01em] text-muted">{t('rq.where')}</span>
      <div className="flex items-start gap-2 rounded-lg border border-line bg-pane-alt px-3 py-2">
        <Icon name="link" size="sm" className="mt-0.5 text-muted" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="break-words">{where.path}</span>
          <span className="text-[12px] text-muted">
            {[where.ver, where.br, where.scr, where.at].filter(Boolean).join(' · ')}
          </span>
        </span>
        <button
          type="button"
          data-rq-where-remove=""
          className={iconButtonClass('sm')}
          aria-label={t('rq.where.remove')}
          title={t('rq.where.remove')}
          onClick={() => onToggle(false)}
        >
          <Icon name="x" size="sm" />
        </button>
      </div>
      <span className="text-[12px] text-muted">{t('rq.where.hint')}</span>
    </div>
  );
}

type Values = Record<string, string>;

/** Ошибки полей от сервера (`request_form`, `details.fields`): код проблемы → текст словаря. */
function serverFieldErrors(
  t: Translate,
  details: unknown,
  labelOf: (key: string) => string,
  maxOf: (key: string) => number,
): Record<string, string> {
  const fields =
    details && typeof details === 'object' && 'fields' in details
      ? (details as { fields: Record<string, string> }).fields
      : {};
  const out: Record<string, string> = {};
  for (const [key, problem] of Object.entries(fields)) {
    out[key] =
      problem === 'empty'
        ? t('rq.err.field', { label: labelOf(key) })
        : problem === 'too_long'
          ? t('rq.err.too_long', { n: maxOf(key) })
          : problem === 'bad_option'
            ? t('rq.err.bad_option')
            : problem === 'bad_date'
              ? t('rq.err.bad_date')
              : problem === 'bad_form'
                ? t('rq.err.bad_form')
                : t('rq.err.unknown_field');
  }
  return out;
}

/**
 * Форма запроса (прототип `reqForm`). У «Попросить добавить» поля — по выбранному справочнику; под
 * названием — «Похоже, это уже есть» (отправить всё равно можно). «Где» приложено к вопросу, ошибке и
 * опечатке, его можно убрать.
 */
export function RequestFormDialog({
  open,
  onClose,
  kind,
  pre,
  where,
}: {
  open: boolean;
  onClose: () => void;
  kind: RequestKind;
  pre: RequestFormPre;
  where: RequestWhereSchema | null;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const router = useRouter();
  const { access } = useShell();
  const phone = useMediaQuery(PHONE_QUERY);
  const id = useId();
  const [form, setForm] = useState<RequestDictForm>(pre.formId ?? 'other');
  const [values, setValues] = useState<Values>(() => ({
    ...(kind === 'typo' && pre.typo ? { was: pre.typo } : {}),
    ...(kind === 'bug' && pre.what ? { what: pre.what } : {}),
    ...(kind === 'q' && pre.question
      ? { topic: pre.question.slice(0, REQUEST_TOPIC_MAX), text: pre.question }
      : {}),
    ...(kind === 'dict' && (pre.formId ?? 'other') === 'other' && pre.dict
      ? { dict: pre.dict }
      : {}),
    ...(kind === 'dict' ? pre.values : {}),
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [useWhere, setUseWhere] = useState(kind !== 'dict');
  const [similar, setSimilar] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const shots = useShotDrafts();
  const uploadShots = useShotUpload();
  const organs = useQuery({ ...organsQuery, enabled: kind === 'dict' && form === 'type' });
  const tiles = useQuery({ ...platformTilesQuery, enabled: kind === 'dict' && form === 'other' });

  const fid = (key: string) => `${id}-${key}`;
  const setValue = (key: string, v: string) => {
    setValues((prev) => ({ ...prev, [key]: v }));
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setDirty(true);
  };

  // Поле, по которому ищется «Похоже, это уже есть»: код у ГКЭД, название у остальных.
  const similarKey = form === 'gked' ? 'code' : 'name';
  const checkSimilar = async (value: string) => {
    if (kind !== 'dict' || form === 'other') return setSimilar(null);
    setSimilar(await fetchSimilar(form, value.trim()));
  };

  const dictOptions = (): string[] => {
    const names = [
      t('rq.form.type.dict'),
      t('rq.form.tax.dict'),
      ...(tiles.data?.groups.flatMap((g) => g.tabs.map((x) => x.tab)) ?? []),
      t('rq.form.gked.dict'),
      t('rq.dict.phones'),
      t('rq.dict.calendar'),
      t('rq.dict.statuses'),
      t('rq.dict.other'),
      ...(values.dict ? [values.dict] : []),
    ];
    return [...new Set(names)];
  };

  const dictFields: readonly RequestField[] = kind === 'dict' ? REQUEST_FORM_FIELDS[form] : [];
  const labelOf = (key: string): string => {
    if (kind === 'dict') return key === 'note' ? t('rq.dict.note') : formLabel(t, form, key);
    return t(`rq.fl.${key}` as UiTextKey);
  };
  const maxOf = (key: string): number => {
    if (kind === 'q') return key === 'topic' ? REQUEST_TOPIC_MAX : REQUEST_LIMITS.text;
    if (kind === 'typo') return REQUEST_TYPO_MAX;
    const f = dictFields.find((x) => x.key === key);
    return f && f.type !== 'area' ? REQUEST_LINE_MAX : REQUEST_LIMITS.text;
  };

  const check = (): Record<string, string> => {
    const out: Record<string, string> = {};
    if (kind === 'q') {
      if (!filled(values.topic)) out.topic = t('rq.err.topic');
      if (!filled(values.text)) out.text = t('rq.err.question');
    } else if (kind === 'bug') {
      if (!filled(values.what)) out.what = t('rq.err.what');
    } else if (kind === 'typo') {
      if (!filled(values.was)) out.was = t('rq.err.was');
    } else {
      for (const f of dictFields) {
        if (f.required && !filled(values[f.key])) {
          out[f.key] =
            f.type === 'dictsel'
              ? t('rq.err.pick')
              : t('rq.err.field', { label: formLabel(t, form, f.key) });
        }
      }
    }
    return out;
  };

  const send = async () => {
    const problems = check();
    setErrors(problems);
    const first = Object.keys(problems)[0];
    if (first) return document.getElementById(fid(first))?.focus();
    const keys =
      kind === 'q'
        ? ['topic', 'text']
        : kind === 'bug'
          ? ['what', 'exp']
          : kind === 'typo'
            ? ['was', 'right']
            : [...dictFields.map((x) => x.key), 'note'];
    const body: Record<string, string> = {};
    for (const k of keys) {
      const v = (values[k] ?? '').trim();
      if (v) body[k] = v;
    }
    setBusy(true);
    const res = await callApi(() =>
      api.api.requests.$post({
        json: {
          kind,
          formId: kind === 'dict' ? form : null,
          form: body,
          where: useWhere && where && kind !== 'dict' ? where : null,
        },
      }),
    );
    if (!res.ok) {
      setBusy(false);
      if (res.error.code === 'request_form') {
        const fields = serverFieldErrors(t, res.error.details, labelOf, maxOf);
        setErrors(fields);
        if (Object.keys(fields).length) return;
      }
      return toast(errorText(res.error), { bad: true, icon: 'alert' });
    }
    const created = RequestCreated.parse(res.data);
    // Снимки — сразу вслед за запросом (прототип прикладывает их к той же отправке).
    const { failed } = shots.list.length
      ? await uploadShots('org', created.id, 0, shots.list)
      : { failed: [] };
    setBusy(false);
    refreshRequests(client);
    onClose();
    toast(t('rq.sent', { no: created.no }), {
      icon: 'send',
      action: { label: t('rq.open'), run: () => openRequestCard(created.id) },
    });
    for (const text of failed) toast(text, { bad: true, icon: 'alert' });
  };

  const area = (key: string, max: number, opts: { ph?: string; tall?: boolean } = {}) => (
    <textarea
      id={fid(key)}
      className={`${inputClass({ multiline: true })} ${opts.tall ? 'min-h-[90px]' : 'min-h-[56px]'}`}
      value={values[key] ?? ''}
      maxLength={max}
      placeholder={opts.ph}
      aria-invalid={errors[key] ? true : undefined}
      onChange={(e) => setValue(key, e.target.value)}
    />
  );
  const line = (key: string, max: number, ph?: string, onBlur?: (v: string) => void) => (
    <input
      id={fid(key)}
      type="text"
      className={inputClass()}
      value={values[key] ?? ''}
      maxLength={max}
      placeholder={ph}
      aria-invalid={errors[key] ? true : undefined}
      onChange={(e) => setValue(key, e.target.value)}
      onBlur={onBlur ? (e) => onBlur(e.target.value) : undefined}
    />
  );
  const select = (key: string, options: readonly (readonly [string, string])[]) => (
    <select
      id={fid(key)}
      className={`${inputClass()} cursor-pointer`}
      value={values[key] ?? ''}
      aria-invalid={errors[key] ? true : undefined}
      onChange={(e) => setValue(key, e.target.value)}
    >
      {options.map(([v, label]) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
    </select>
  );

  const dictField = (f: RequestField) => {
    const label = formLabel(t, form, f.key);
    const ph = placeholderOf(t, form, f.key);
    const control =
      f.type === 'area' ? (
        area(f.key, REQUEST_LIMITS.text, { ph })
      ) : f.type === 'sel' ? (
        select(
          f.key,
          (f.options ?? []).map((o) => [o, o || t('rq.dict.empty')] as const),
        )
      ) : f.type === 'organ' ? (
        select(f.key, [
          ['', t('rq.dict.empty')],
          ...(organs.data ?? []).map((o) => [o, o] as const),
          ...(values[f.key] && !organs.data?.includes(values[f.key]!)
            ? [[values[f.key]!, values[f.key]!] as const]
            : []),
        ])
      ) : f.type === 'dictsel' ? (
        select(f.key, [['', t('rq.dict.pick')], ...dictOptions().map((o) => [o, o] as const)])
      ) : f.type === 'date' ? (
        <input
          id={fid(f.key)}
          type="date"
          className={inputClass()}
          value={values[f.key] ?? ''}
          onChange={(e) => setValue(f.key, e.target.value)}
        />
      ) : (
        line(
          f.key,
          REQUEST_LINE_MAX,
          ph,
          f.key === similarKey ? (v) => void checkSimilar(v) : undefined,
        )
      );
    return (
      <Field
        key={`${form}-${f.key}`}
        id={fid(f.key)}
        label={label}
        required={!!f.required}
        error={errors[f.key]}
        full={f.type === 'area' || (f.key === 'name' && form !== 'gked')}
      >
        {control}
      </Field>
    );
  };

  const forms = REQUEST_DICT_FORMS.filter((f) => f !== 'dm' || access.can('dmView'));
  const body =
    kind === 'q' ? (
      <>
        <Field id={fid('topic')} label={t('rq.q.topic')} required error={errors.topic} full>
          {line('topic', REQUEST_TOPIC_MAX, t('rq.q.topic_ph'))}
        </Field>
        <Field id={fid('text')} label={t('rq.q.text')} required error={errors.text} full>
          {area('text', REQUEST_LIMITS.text, { tall: true })}
        </Field>
      </>
    ) : kind === 'bug' ? (
      <>
        <Field id={fid('what')} label={t('rq.bug.what')} required error={errors.what} full>
          {area('what', REQUEST_LIMITS.text, { ph: t('rq.bug.what_ph'), tall: true })}
        </Field>
        <Field id={fid('exp')} label={t('rq.bug.exp')} full>
          {area('exp', REQUEST_LIMITS.text)}
        </Field>
      </>
    ) : kind === 'typo' ? (
      <>
        <Field
          id={fid('was')}
          label={t('rq.typo.was')}
          required
          error={errors.was}
          // Совет про Ctrl+Enter — только на ПК (прототип: `hint: isMobile() ? '' : …`).
          hint={phone ? undefined : t('rq.typo.tip')}
          full
        >
          {area('was', REQUEST_TYPO_MAX)}
        </Field>
        <Field id={fid('right')} label={t('rq.typo.right')} full>
          {area('right', REQUEST_TYPO_MAX)}
        </Field>
      </>
    ) : (
      <>
        <Field id={fid('form')} label={t('rq.dict.form')} full>
          <select
            id={fid('form')}
            data-rq-form=""
            className={`${inputClass()} cursor-pointer`}
            value={form}
            onChange={(e) => {
              setForm(e.target.value as RequestDictForm);
              setErrors({});
              setSimilar(null);
              setDirty(true);
            }}
          >
            {forms.map((f) => {
              const title = t(`rq.form.${f}.t`);
              const dict = f === 'other' ? '' : t(`rq.form.${f}.dict`);
              return (
                <option key={f} value={f}>
                  {dict && dict !== title ? `${title} · ${dict}` : title}
                </option>
              );
            })}
          </select>
        </Field>
        {dictFields.map(dictField)}
        {similar ? (
          <div data-rq-similar="" className="col-span-full">
            <Note icon="info" tone="warn">
              <span>
                {t('rq.similar', { name: similar })}{' '}
                <button
                  type="button"
                  className={linkButtonClass()}
                  onClick={() => {
                    onClose();
                    router.push(tabHref('dicts', form === 'type' ? 'types' : 'platform'));
                  }}
                >
                  {t('rq.similar.open')}
                </button>{' '}
                {t('rq.similar.still')}
              </span>
            </Note>
          </div>
        ) : null}
        <Field id={fid('note')} label={t('rq.dict.note')} error={errors.note} full>
          {area('note', REQUEST_LIMITS.text)}
        </Field>
      </>
    );

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size={kind === 'dict' ? 'mid' : undefined}
      title={t(`rq.form.title.${kind === 'dict' && form === 'cal' ? 'cal' : kind}`)}
      sub={t('rq.form.sub')}
      dirty={dirty || shots.list.length > 0}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('rq.cancel')}
          </button>
          <button
            type="button"
            data-rq-send=""
            className={buttonClass('cta')}
            disabled={busy}
            onClick={() => void send()}
          >
            {t('rq.send')}
          </button>
        </>
      }
    >
      <div data-rq-form-kind={kind} onPaste={shots.onPaste}>
        <FormGrid>
          {body}
          {kind !== 'dict' && where ? (
            <WhereRow
              where={where}
              on={useWhere}
              onToggle={(on) => {
                setUseWhere(on);
                setDirty(true);
              }}
            />
          ) : null}
          <ShotsField shots={shots} id={fid('shots')} />
        </FormGrid>
      </div>
    </Modal>
  );
}
