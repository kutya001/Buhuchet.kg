'use client';

import {
  formatMomentRu,
  formatPhone,
  joinPhone,
  LEAD_ADDRESS_MAX,
  LEAD_DOC_KINDS,
  LEAD_DOC_TEXT_KEYS,
  LEAD_DOCS_BY_FORM,
  LEAD_FIRM_MAX,
  LEAD_HEAD_MAX,
  LEAD_NAME_MAX,
  LEAD_NOTE_MAX,
  LEAD_TELEGRAM_MAX,
  leadSizeOptions,
  ORG_LEGAL_FORMS,
  splitPhone,
  type LeadDocKind,
  type LeadDocsFound,
  type OrgLegalForm,
  type UiTextKey,
} from '@buhuchet/domain';
import { LeadSubmitted, type LeadDocsLead } from '@buhuchet/shared';
import {
  buttonClass,
  Field,
  FieldMarks,
  Icon,
  inputClass,
  linkButtonClass,
  Note,
  PhoneInput,
  Pill,
  Segments,
  type PhoneInputCode,
  type PhoneInputValue,
} from '@buhuchet/ui';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';
import type { ApiErrorLike, Translate } from '../l10n/translate';
import { Stamp } from './landing-art';
import {
  docMissingKey,
  foundNote,
  LEAD_DOC_ACCEPT,
  LEAD_REG_FIELDS,
  leadDocErrorKey,
  leadDocFilesCheck,
  leadDocsManual,
  uploadLeadDoc,
  valuesAfterFormSwitch,
  valuesAfterRead,
  type LeadDocResult,
  type LeadRegField,
} from './lead-docs';

/*
 * Заявка с лендинга (ТЗ «Лендинг» → «Форма «Оставить заявку»»; доработки 22–23.12.2026, прототип v215
 * modules/landing.js и lead-docs.js):
 * - `LeadShortForm` — «Оставить заявку» в окне: имя, телефон, сколько клиентов и согласие (`POST /leads`);
 * - `LeadDocsForm` — второй шаг в том же окне, «Документы фирмы»: форма организации, документы и данные из
 *   них (`POST /leads/docs`); открывается кнопкой «Приложить документы» после отправки или по ссылке
 *   администратора `/docs/<ключ>`;
 * - `LeadRegisterForm` — «Зарегистрироваться» на странице: всё сразу (`POST /leads/register`).
 *
 * Проверка полей — на месте. Пока заявка отправляется — «Отправляем…» и кнопка неактивна; нет связи или
 * сервер ответил ошибкой — «Не удалось отправить заявку…», введённое не пропадает; больше 3 заявок за час
 * с адреса — текст `land.e.ip` с телефоном из контактов.
 *
 * Документы (доработки 14.11.2026, блок 1): первым полем — «ОсОО» или «ИП», затем документы формы в PDF до
 * 20 МБ (ИП — свидетельство ГНС; ОсОО — выписка и свидетельство Минюста) или их фото. Каждый выбранный
 * документ сразу уходит в хранилище и разбирается на сервере (`lead-docs.ts`); найденное — в полях с отметкой
 * «из документов»: поле, которое заявитель поправил, новый разбор не перезаписывает. Смена формы сбрасывает
 * документы и то, что из них подставлено. Поля документов у второго шага и у «Зарегистрироваться» одни и те
 * же (номера полей тоже), поэтому на странице открыта только одна из этих форм.
 */

type DocsField = 'form' | `doc-${LeadDocKind}` | LeadRegField;
type ContactField = 'name' | 'phone' | 'size' | 'telegram' | 'note' | 'consent';
type Errors<F extends string> = Partial<Record<F, string>>;

const docField = (kind: LeadDocKind) => `doc-${kind}` as const;

const DOC_FIELD_ID: Record<LeadDocKind, string> = {
  gns_cert: 'lf-doc-gns',
  extract: 'lf-doc-vyp',
  minjust_cert: 'lf-doc-mj',
};
const DOC_ID: Record<DocsField, string> = {
  form: 'lf-form',
  'doc-gns_cert': DOC_FIELD_ID.gns_cert,
  'doc-extract': DOC_FIELD_ID.extract,
  'doc-minjust_cert': DOC_FIELD_ID.minjust_cert,
  firm: 'lf-firm',
  inn: 'lf-inn',
  okpo: 'lf-okpo',
  head: 'lf-head',
  address: 'lf-addr',
};
/** Поля о человеке: у окна — `lf-*`, у «Зарегистрироваться» — `lr-*` (обе формы бывают на странице сразу). */
const contactIds = (prefix: 'lf' | 'lr'): Record<ContactField | 'website', string> => ({
  name: `${prefix}-name`,
  phone: `${prefix}-phone`,
  size: `${prefix}-size`,
  telegram: `${prefix}-tg`,
  note: `${prefix}-note`,
  consent: `${prefix}-ok`,
  website: `${prefix}-site`,
});

/** Что ответил сервер на заявку: ссылка на бота, «уже подключён» или бота нет (поток Т). */
type LeadSentTg = LeadSubmitted['tg'];

/** Что из короткой заявки переходит в «Зарегистрироваться»: имя, телефон, число клиентов. */
export interface LeadFill {
  name: string;
  /** Номер «+996…» — как его приняла заявка. */
  phone: string;
  size: string;
}

/** Отправленная заявка — экран «Спасибо!». */
export interface LeadSent {
  /** Короткая заявка — для «Зарегистрироваться» (прототип v216 `landRegFill`). */
  fill?: LeadFill;
  /** Имя и номер по маске: второму шагу — «Заявка: имя, телефон». */
  name: string;
  phone: string;
  tg: LeadSentTg;
  /** Ключ «Приложить документы»; документы уже приложены — null. */
  docsKey: string | null;
  /** Документы приложены: «Документы получены…». */
  withDocs: boolean;
}

/** Заявка, к которой прикладывают документы. */
export interface LeadDocsTarget extends LeadDocsLead {
  key: string;
}

const SEND = `${buttonClass('cta')} lp-lg`;
const PLAIN = `${buttonClass()} lp-lg`;

/** Фокус после неудачной проверки — в первое по порядку на экране поле с ошибкой. */
function focusFirst(form: RefObject<HTMLFormElement | null>, ids: readonly string[]) {
  const found = ids
    .map((id) =>
      form.current?.querySelector<HTMLElement>(id === DOC_ID.form ? `#${id} button` : `#${id}`),
    )
    .filter((el): el is HTMLElement => !!el)
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  found[0]?.focus();
}

/* ————— Документы фирмы ————— */

const EMPTY_REG: Record<LeadRegField, string> = {
  firm: '',
  inn: '',
  okpo: '',
  head: '',
  address: '',
};

/** Поля «Документы фирмы»: форма организации, загрузка с разбором и данные из документов. */
function useLeadDocs() {
  const t = useT();
  const errorText = useErrorText();
  const [values, setValues] = useState(EMPTY_REG);
  const [errors, setErrors] = useState<Errors<DocsField>>({});
  // Документы (прототип `LD`): форма, загруженные и прочитанные документы, что подставил разбор.
  const [legalForm, setLegalForm] = useState<OrgLegalForm | ''>('');
  // Документы черновика по виду: у фото — `photo` (из фото поля сами не заполняются, П11).
  const [docs, setDocs] = useState<Partial<Record<LeadDocKind, { photo: boolean }>>>({});
  const [found, setFound] = useState<LeadDocsFound | ''>('');
  const [auto, setAuto] = useState<Partial<Record<LeadRegField, string>>>({});
  const [busy, setBusy] = useState(false);
  const autoRef = useRef<Partial<Record<LeadRegField, string>>>({});
  // Поля на момент ответа разбора (он приходит после ожидания сети).
  const valuesRef = useRef(values);
  useEffect(() => {
    valuesRef.current = values;
  }, [values]);
  const draft = useRef<string | null>(null);
  // Документы разбираются по одному: у первого появляется черновик, следующие идут в него же.
  const chain = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);
  // Смена формы: прежние загрузки и разборы больше не трогают форму.
  const generation = useRef(0);
  const kinds = legalForm ? LEAD_DOCS_BY_FORM[legalForm] : [];

  const set = (key: LeadRegField, value: string) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  /** Смена формы: документы и подставленное из них (не поправленное заявителем) сбрасываются. */
  const pickForm = (next: OrgLegalForm) => {
    if (next === legalForm) return;
    const was = autoRef.current;
    setValues((v) => valuesAfterFormSwitch(v, was));
    generation.current += 1;
    draft.current = null;
    autoRef.current = {};
    setAuto({});
    setDocs({});
    setFound('');
    setLegalForm(next);
    setErrors((e) => {
      const out = { ...e, form: undefined };
      for (const k of LEAD_DOC_KINDS) out[docField(k)] = undefined;
      return out;
    });
  };

  /** Итог разбора: найденное — в пустые поля и в поля, которые подставил прежний разбор. */
  const applyRead = (read: Extract<LeadDocResult, { ok: true }>) => {
    const byKind: Partial<Record<LeadDocKind, { photo: boolean }>> = {};
    for (const d of read.read.docs)
      byKind[d.kind] = { photo: (byKind[d.kind]?.photo ?? false) || d.photo };
    setDocs(byKind);
    setFound(read.read.found);
    const got = read.read.values;
    const next = valuesAfterRead(valuesRef.current, autoRef.current, got);
    valuesRef.current = next.values;
    setValues(next.values);
    autoRef.current = next.auto;
    setAuto(next.auto);
    setErrors((e) => {
      const out = { ...e };
      for (const f of LEAD_REG_FIELDS) if (got[f]) out[f] = undefined;
      return out;
    });
  };

  /**
   * Выбор файлов документа (прототип v211 ldDocsBind, ldDocErr): один PDF или до 5 фото. Файлы идут по
   * одному: первый заменяет прежние файлы этого документа в черновике, следующие фото — к нему. Отказ
   * одного файла — ошибка под полем, документ считается не приложенным (выбрать файлы заново).
   */
  const pickDoc = useCallback(
    async (kind: LeadDocKind, event: ChangeEvent<HTMLInputElement>) => {
      const input = event.target;
      const files = [...(input.files ?? [])];
      const field = docField(kind);
      const unpick = () =>
        setDocs((d) => {
          const next = { ...d };
          delete next[kind];
          return next;
        });
      setErrors((e) => ({ ...e, [field]: undefined }));
      unpick();
      // Поле очищено: прежний итог разбора больше не про эти документы (docs/deviations.md п. И-9).
      // ОТКЛОНЕНИЕ: docs/deviations.md#И-9
      if (!files.length) {
        setFound('');
        return;
      }
      const check = await leadDocFilesCheck(files);
      if (check.problem !== null) {
        input.value = '';
        setErrors((e) => ({ ...e, [field]: t(check.problem) }));
        return;
      }
      const gen = generation.current;
      pending.current += 1;
      setBusy(true);
      chain.current = chain.current
        .then(async () => {
          let last: Extract<LeadDocResult, { ok: true }> | null = null;
          for (const [i, file] of files.entries()) {
            if (gen !== generation.current) return;
            const res = await uploadLeadDoc(draft.current, kind, file, check.formats[i], i + 1);
            if (gen !== generation.current) return;
            if (res.draft) draft.current = res.draft;
            if (res.ok) {
              last = res;
              continue;
            }
            if (last) applyRead(last);
            unpick();
            input.value = '';
            const key = leadDocErrorKey(res.error);
            setErrors((e) => ({ ...e, [field]: key ? t(key) : errorText(res.error) }));
            return;
          }
          if (last) applyRead(last);
        })
        .finally(() => {
          pending.current -= 1;
          if (pending.current === 0) setBusy(false);
        });
    },
    [t, errorText],
  );

  /** «из документов» в подписи поля, пока в нём то, что подставил разбор (прототип ldMark, ldMarkSync). */
  const marks = (id: string) => {
    const f = LEAD_REG_FIELDS.find((x) => DOC_ID[x] === id);
    if (!f || !auto[f] || values[f].trim() !== auto[f]) return null;
    return {
      label: (
        <Pill tone="info" size="sm">
          {t('land.f.fromdocs')}
        </Pill>
      ),
    };
  };
  const note = foundNote(busy, found);
  // Фото или PDF без текста (П11; прототип v211 ldFoundSync): предупреждение, руководитель и адрес — обязательны.
  const manual = !busy && leadDocsManual(docs, found);

  /** Проверка перед отправкой: номера полей с ошибками и что отправить (null — есть ошибки). */
  const check = () => {
    const v = {
      firm: values.firm.trim(),
      inn: values.inn.replace(/\s+/g, ''),
      okpo: values.okpo.replace(/\s+/g, ''),
      head: values.head.trim(),
      address: values.address.trim(),
    };
    const bad: Errors<DocsField> = {
      form: legalForm ? undefined : t('land.e.form'),
      ...Object.fromEntries(
        kinds.map((k) => [
          docField(k),
          docs[k] ? undefined : (errors[docField(k)] ?? t(docMissingKey(k))),
        ]),
      ),
      inn: /^[0-9]{14}$/.test(v.inn) ? undefined : t('land.e.inn'),
      okpo: !v.okpo || /^[0-9]{8}$/.test(v.okpo) ? undefined : t('land.e.okpo'),
      head: manual && !v.head ? t('land.e.head') : undefined,
      address: manual && !v.address ? t('land.e.addr') : undefined,
      firm: v.firm ? undefined : t('land.e.firm'),
    };
    setErrors(bad);
    const ids = badIds(bad, DOC_ID);
    return { ids, data: ids.length || !legalForm ? null : { ...v, form: legalForm } };
  };
  /** Черновик с документами; документы ещё читаются — null. */
  const readyDraft = () => (busy ? null : draft.current);
  /** Поля, которые не принял сервер; ответ — их номера. */
  const reject = (fields: Record<string, UiTextKey>) => {
    const bad = pickErrors(fields, DOC_ID, t);
    setErrors(bad);
    return badIds(bad, DOC_ID);
  };

  const view = (
    <FieldMarks.Provider value={marks}>
      <Field id={DOC_ID.form} label={t('land.f.form')} required full error={errors.form}>
        <div id={DOC_ID.form} className="lf-form-seg">
          <Segments<OrgLegalForm | ''>
            label={t('land.f.form')}
            options={ORG_LEGAL_FORMS.map((f) => ({ value: f, label: t(`land.f.form.${f}`) }))}
            value={legalForm}
            onChange={(f) => {
              if (f) pickForm(f);
            }}
          />
        </div>
      </Field>
      {legalForm ? (
        <div className="lp-full lf-docs">
          <div className="lf-docs-in">
            {kinds.map((k) => (
              <Field
                key={`${legalForm}-${k}`}
                id={DOC_FIELD_ID[k]}
                label={t(LEAD_DOC_TEXT_KEYS[k] as UiTextKey)}
                required
                hint={t('land.f.doc.hint')}
                error={errors[docField(k)]}
              >
                {(c) => (
                  <input
                    {...c}
                    type="file"
                    className={inputClass({ file: true })}
                    accept={LEAD_DOC_ACCEPT}
                    multiple
                    onChange={(e) => void pickDoc(k, e)}
                  />
                )}
              </Field>
            ))}
          </div>
          {note ? (
            <Note tone={note.tone} icon={note.icon}>
              {t(note.key)}
            </Note>
          ) : null}
          {manual ? (
            <div data-lf-photo="">
              <Note tone="warn" icon="alert">
                {t('land.f.photo.warn')}
              </Note>
            </div>
          ) : null}
        </div>
      ) : null}
      {/* Подсказки у «Названия фирмы» в v114 нет: название подставляют документы. */}
      <Field id={DOC_ID.firm} label={t('land.f.firm')} required error={errors.firm}>
        {(c) => (
          <input
            {...c}
            className={inputClass()}
            autoComplete="organization"
            maxLength={LEAD_FIRM_MAX}
            value={values.firm}
            onChange={(e) => set('firm', e.target.value)}
          />
        )}
      </Field>
      <Field id={DOC_ID.inn} label={t('land.f.inn')} required error={errors.inn}>
        {(c) => (
          <input
            {...c}
            className={inputClass({ mono: true })}
            inputMode="numeric"
            autoComplete="off"
            maxLength={14}
            value={values.inn}
            onChange={(e) => set('inn', e.target.value)}
          />
        )}
      </Field>
      <Field id={DOC_ID.okpo} label={t('land.f.okpo')} error={errors.okpo}>
        {(c) => (
          <input
            {...c}
            className={inputClass({ mono: true })}
            inputMode="numeric"
            autoComplete="off"
            maxLength={8}
            value={values.okpo}
            onChange={(e) => set('okpo', e.target.value)}
          />
        )}
      </Field>
      <Field id={DOC_ID.head} label={t('land.f.head')} required={manual} error={errors.head}>
        {(c) => (
          <input
            {...c}
            className={inputClass()}
            autoComplete="off"
            maxLength={LEAD_HEAD_MAX}
            value={values.head}
            onChange={(e) => set('head', e.target.value)}
          />
        )}
      </Field>
      <Field
        id={DOC_ID.address}
        label={t('land.f.addr')}
        required={manual}
        full
        error={errors.address}
      >
        {(c) => (
          <input
            {...c}
            className={inputClass()}
            autoComplete="off"
            maxLength={LEAD_ADDRESS_MAX}
            value={values.address}
            onChange={(e) => set('address', e.target.value)}
          />
        )}
      </Field>
    </FieldMarks.Provider>
  );
  return { view, check, readyDraft, reject };
}

const badIds = <F extends string>(bad: Errors<F>, ids: Record<F, string>): string[] =>
  (Object.keys(ids) as F[]).filter((f) => bad[f]).map((f) => ids[f]);

const pickErrors = <F extends string>(
  fields: Record<string, UiTextKey>,
  ids: Record<F, string>,
  t: Translate,
): Errors<F> =>
  Object.fromEntries(
    Object.entries(fields)
      .filter(([f]) => Object.hasOwn(ids, f))
      .map(([f, key]) => [f, t(key)]),
  ) as Errors<F>;

/* ————— Имя, телефон, сколько клиентов, согласие ————— */

/** Поля о человеке; `full` — у «Зарегистрироваться» ещё «Ник в Telegram» и «Комментарий». */
function useLeadContact(
  codes: readonly PhoneInputCode[],
  full: boolean,
  onConsent: () => void,
  fill: LeadFill | null = null,
) {
  const t = useT();
  const ids = contactIds(full ? 'lr' : 'lf');
  const [values, setValues] = useState({
    name: '',
    size: '',
    telegram: '',
    note: '',
    consent: false,
    // Поле-ловушка: человек его не видит, бот заполняет.
    website: '',
  });
  const [phone, setPhone] = useState<PhoneInputValue>(() => splitPhone(null, codes));
  const [errors, setErrors] = useState<Errors<ContactField>>({});
  const sizes = leadSizeOptions(t('land.f.size.opts'));
  // Короткая заявка уже отправлена — пустые поля заполняются из неё; введённое человеком не меняется.
  const [filled, setFilled] = useState<LeadFill | null>(null);
  if (fill && fill !== filled) {
    setFilled(fill);
    setValues((v) => ({
      ...v,
      name: v.name || fill.name,
      size: v.size || (fill.size && sizes.includes(fill.size) ? fill.size : ''),
    }));
    if (!phone.local && fill.phone) setPhone(splitPhone(fill.phone, codes));
  }
  const joined = joinPhone(phone.cc, phone.local, codes);
  const phoneError = t('land.e.phone', { цифр: joined.need });

  const set = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const check = () => {
    const name = values.name.trim();
    const note = values.note.trim();
    const bad: Errors<ContactField> = {
      name: name ? undefined : t('land.e.name'),
      phone: joined.phone && joined.missing === 0 ? undefined : phoneError,
      size: values.size ? undefined : t('land.e.size'),
      note: note.length > LEAD_NOTE_MAX ? t('land.e.note') : undefined,
      consent: values.consent ? undefined : t('land.e.consent'),
    };
    setErrors(bad);
    const found = badIds(bad, ids);
    return {
      ids: found,
      data:
        found.length || !joined.phone
          ? null
          : {
              name,
              phone: joined.phone,
              size: values.size,
              consent: true as const,
              website: values.website,
            },
      extra: { telegram: values.telegram.trim(), note },
      phoneText: joined.phone ? formatPhone(joined.phone, codes) : '',
    };
  };
  const reject = (fields: Record<string, UiTextKey>) => {
    const bad = pickErrors(fields, ids, t);
    if (bad.phone) bad.phone = phoneError;
    setErrors(bad);
    return badIds(bad, ids);
  };

  const view = (
    <>
      <Field id={ids.name} label={t('land.f.name')} required error={errors.name}>
        {(c) => (
          <input
            {...c}
            className={inputClass()}
            autoComplete="name"
            maxLength={LEAD_NAME_MAX}
            value={values.name}
            onChange={(e) => set('name', e.target.value)}
          />
        )}
      </Field>
      <Field id={ids.phone} label={t('land.f.phone')} required error={errors.phone}>
        {(c) => (
          <PhoneInput
            codes={codes}
            value={phone}
            onChange={(next) => {
              setPhone(next);
              setErrors((e) => ({ ...e, phone: undefined }));
            }}
            control={c}
            codeLabel={t('land.f.code')}
          />
        )}
      </Field>
      <Field id={ids.size} label={t('land.f.size')} required full={!full} error={errors.size}>
        {(c) => (
          <select
            {...c}
            className={`${inputClass()} cursor-pointer`}
            value={values.size}
            onChange={(e) => set('size', e.target.value)}
          >
            <option value="">{t('land.f.size.ph')}</option>
            {sizes.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        )}
      </Field>
      {full ? (
        <>
          <Field id={ids.telegram} label={t('land.f.tg')} error={errors.telegram}>
            {(c) => (
              <input
                {...c}
                className={inputClass()}
                autoComplete="off"
                maxLength={LEAD_TELEGRAM_MAX}
                placeholder={t('land.f.tg.ph')}
                value={values.telegram}
                onChange={(e) => set('telegram', e.target.value)}
              />
            )}
          </Field>
          <Field
            id={ids.note}
            label={t('land.f.note')}
            full
            hint={t('land.f.note.hint')}
            error={errors.note}
          >
            {(c) => (
              <textarea
                {...c}
                className={inputClass({ multiline: true })}
                value={values.note}
                onChange={(e) => set('note', e.target.value)}
              />
            )}
          </Field>
        </>
      ) : null}
      {/* Поле-ловушка: вне экрана и вне порядка Tab; заполненное — заявка не сохраняется. */}
      <div className="lp-hp" aria-hidden="true">
        <label htmlFor={ids.website}>{t('land.f.trap')}</label>
        <input
          id={ids.website}
          tabIndex={-1}
          autoComplete="off"
          value={values.website}
          onChange={(e) => set('website', e.target.value)}
        />
      </div>
      <div className="lp-full flex flex-col gap-[5px]">
        <label className="lp-check">
          <input
            id={ids.consent}
            type="checkbox"
            checked={values.consent}
            aria-invalid={errors.consent ? true : undefined}
            aria-describedby={errors.consent ? `${ids.consent}-err` : undefined}
            onChange={(e) => set('consent', e.target.checked)}
          />
          <span>
            {t('land.f.consent.a')}{' '}
            <button
              type="button"
              className={`${linkButtonClass()} inline`}
              onClick={(e) => {
                e.preventDefault();
                onConsent();
              }}
            >
              {t('land.f.consent.b')}
            </button>
          </span>
        </label>
        {errors.consent ? (
          <div
            id={`${ids.consent}-err`}
            className="flex items-start gap-[5px] text-[12px] text-danger"
          >
            <Icon name="alert" size="sm" className="mt-px" />
            <span>{errors.consent}</span>
          </div>
        ) : null}
      </div>
    </>
  );
  return { view, check, reject };
}

/* ————— Отправка ————— */

type Message = { text: string; busy?: boolean };

/**
 * Отправка формы: `run` проверяет поля и отправляет; ответ — поля с ошибками, текст отказа или null
 * (отправлено). Пока идёт отправка, второе нажатие не отправляет.
 */
function useSend(run: () => Promise<{ ids?: readonly string[]; message?: Message } | null>) {
  const form = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [sending, setSending] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending) return;
    setMessage(null);
    setSending(true);
    const fail = await run();
    setSending(false);
    if (fail?.ids?.length) focusFirst(form, fail.ids);
    if (fail?.message) setMessage(fail.message);
  };
  return { form, message, sending, submit };
}

/** Отказ сервера: поля с ошибками — под поля, остальное — текстом над кнопкой. */
function sendFailure(
  error: ApiErrorLike,
  t: Translate,
  reject: (fields: Record<string, UiTextKey>) => string[],
): { ids?: readonly string[]; message?: Message } {
  if (error.code === 'lead_limited') {
    return { message: { text: t('land.e.ip', { телефон: t('land.c.phone') }) } };
  }
  // Сервер не принял поле (проверка разошлась с формой) — ошибка под полем; иначе — «Не удалось…».
  if (error.code === 'validation_failed') {
    const ids = reject(serverFieldErrors(error.details));
    if (ids.length) return { ids };
  }
  return { message: { text: t('land.e.net') } };
}

function LeadFormFrame({
  id,
  send,
  children,
  label,
  tgLine = false,
  extra,
}: {
  id: string;
  send: ReturnType<typeof useSend>;
  children: ReactNode;
  /** Надпись на кнопке отправки. */
  label: string;
  tgLine?: boolean;
  extra?: ReactNode;
}) {
  const t = useT();
  const { form, message, sending, submit } = send;
  return (
    <form ref={form} id={id} className="lp-form" noValidate autoComplete="on" onSubmit={submit}>
      {children}
      {message ? (
        <div className="lp-full">
          <Note tone="bad" alert icon={message.busy ? 'hourglass' : undefined}>
            {message.text}
          </Note>
        </div>
      ) : null}
      {tgLine ? (
        <div className="lp-full">
          <Note icon="tg">{t('land.f.tgline')}</Note>
        </div>
      ) : null}
      <div className="lp-full lp-send">
        <button type="submit" className={SEND} disabled={sending}>
          {sending ? t('land.f.sending') : label}
        </button>
        {extra}
      </div>
    </form>
  );
}

interface FormProps {
  codes: readonly PhoneInputCode[];
  onSent: (sent: LeadSent) => void;
  /** Открыть окно «Согласие на обработку персональных данных». */
  onConsent: () => void;
}

/** «Оставить заявку»: имя, телефон, сколько клиентов и согласие. */
export function LeadShortForm({ codes, onSent, onConsent }: FormProps) {
  const t = useT();
  const contact = useLeadContact(codes, false, onConsent);
  const send = useSend(async () => {
    const { ids, data, phoneText } = contact.check();
    if (!data) return { ids };
    const res = await callApi(() => api.api.leads.$post({ json: data }));
    if (!res.ok) return sendFailure(res.error, t, contact.reject);
    const { tg, docs } = LeadSubmitted.parse(res.data);
    onSent({
      name: data.name,
      phone: phoneText,
      tg,
      docsKey: docs?.key ?? null,
      withDocs: false,
      fill: { name: data.name, phone: data.phone, size: data.size },
    });
    return null;
  });
  return (
    <LeadFormFrame id="lp-form" send={send} label={t('land.f.send')}>
      {contact.view}
    </LeadFormFrame>
  );
}

/** Второй шаг: документы фирмы. Имя и телефон уже есть в заявке — второй раз их не спрашиваем. */
export function LeadDocsForm({
  target,
  onSent,
  onLater,
  onClosed,
}: {
  target: LeadDocsTarget;
  onSent: (sent: LeadSent) => void;
  onLater: () => void;
  /** Пока форма была открыта, заявка перестала ждать документов (отклонена, одобрена, уже приложены). */
  onClosed: () => void;
}) {
  const t = useT();
  const docs = useLeadDocs();
  const send = useSend(async () => {
    const { ids, data } = docs.check();
    if (!data) return { ids };
    const draft = docs.readyDraft();
    if (!draft) return { message: { text: t('land.e.busy'), busy: true } };
    const res = await callApi(() =>
      api.api.leads.docs.$post({ json: { ...data, draft, key: target.key } }),
    );
    if (!res.ok) {
      if (res.error.code === 'lead_docs_closed') {
        onClosed();
        return null;
      }
      return sendFailure(res.error, t, docs.reject);
    }
    const { tg } = LeadSubmitted.parse(res.data);
    onSent({ name: target.name, phone: target.phone, tg, docsKey: null, withDocs: true });
    return null;
  });
  return (
    <LeadFormFrame
      id="lp-docs"
      send={send}
      label={t('land.docs.send')}
      tgLine
      extra={
        <button type="button" className={PLAIN} onClick={onLater}>
          {t('land.docs.later')}
        </button>
      }
    >
      <div className="lp-full">
        <Note icon="user">{t('land.docs.for', { имя: target.name, телефон: target.phone })}</Note>
      </div>
      {docs.view}
    </LeadFormFrame>
  );
}

/** «Зарегистрироваться»: документы, данные фирмы и контакты одной формой. */
export function LeadRegisterForm({
  codes,
  onSent,
  onConsent,
  fill,
}: FormProps & { fill: LeadFill | null }) {
  const t = useT();
  const docs = useLeadDocs();
  const contact = useLeadContact(codes, true, onConsent, fill);
  const send = useSend(async () => {
    const firm = docs.check();
    const person = contact.check();
    if (!firm.data || !person.data) return { ids: [...firm.ids, ...person.ids] };
    const draft = docs.readyDraft();
    if (!draft) return { message: { text: t('land.e.busy'), busy: true } };
    const json = { ...person.data, ...person.extra, ...firm.data, draft };
    const res = await callApi(() => api.api.leads.register.$post({ json }));
    if (!res.ok) {
      return sendFailure(res.error, t, (f) => [...docs.reject(f), ...contact.reject(f)]);
    }
    const { tg } = LeadSubmitted.parse(res.data);
    onSent({ name: json.name, phone: person.phoneText, tg, docsKey: null, withDocs: true });
    return null;
  });
  return (
    <LeadFormFrame id="lp-reg" send={send} label={t('land.f.send')} tgLine>
      {docs.view}
      {contact.view}
    </LeadFormFrame>
  );
}

/**
 * После отправки (прототип v215 landOkHtml, ldOkHtml): «Спасибо! … по номеру …», «Подключить Telegram» (бот
 * открывается в новой вкладке) и — кто уже решил — «Приложить документы». Документы приложены — «Документы
 * получены…» и до какого времени действует ссылка на бота; бот уже подключён — «Решение по заявке придёт в
 * Telegram». Бота нет — просто «Спасибо!».
 */
export function LeadSentBox({ sent, onDocs }: { sent: LeadSent; onDocs?: () => void }) {
  const t = useT();
  const { tg, withDocs, phone } = sent;
  const linked = !!tg && 'linked' in tg;
  const link = tg && 'url' in tg ? tg : null;
  const text =
    withDocs && tg ? t(linked ? 'land.ok.tgon' : 'land.ok.docs') : t('land.ok', { телефон: phone });
  const docs = withDocs ? undefined : onDocs;
  return (
    <div className="lp-ok lp-ok-tg" role="status">
      <Stamp />
      <div className="lp-ok-b">
        <span>{text}</span>
        {link || docs ? (
          <div className="lp-cta-row">
            {link ? (
              <a className={SEND} href={link.url} target="_blank" rel="noopener noreferrer">
                <Icon name="tg" size="sm" />
                {t('land.btn.tg')}
              </a>
            ) : null}
            {docs ? (
              <button type="button" className={PLAIN} onClick={docs}>
                <Icon name="clip" size="sm" />
                {t('land.btn.docs')}
              </button>
            ) : null}
          </div>
        ) : null}
        {docs ? <span className={HINT}>{t('land.ok.docs.later')}</span> : null}
        {withDocs && link ? (
          <span className={HINT}>
            {t('land.ok.till', { до: formatMomentRu(new Date(link.expiresAt)) })}
          </span>
        ) : null}
      </div>
    </div>
  );
}
const HINT = 'text-[12px] leading-[1.4] text-muted';

/** Ошибки полей из ответа 400: `details` — список `{ path, message }`, сообщение — ключ словаря. */
function serverFieldErrors(details: unknown): Record<string, UiTextKey> {
  const out: Record<string, UiTextKey> = {};
  if (!Array.isArray(details)) return out;
  for (const item of details as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const { path, message } = item as { path?: unknown; message?: unknown };
    // Документ формы не загрузился (`['docs', <вид>]`) — ошибка под полем документа.
    const field = Array.isArray(path)
      ? path[0] === 'docs' && typeof path[1] === 'string'
        ? `doc-${path[1]}`
        : path[0]
      : undefined;
    if (typeof field === 'string' && typeof message === 'string') {
      out[field] = (message.startsWith('land.') ? message : 'land.e.net') as UiTextKey;
    }
  }
  return out;
}
