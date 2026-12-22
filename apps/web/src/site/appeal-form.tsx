'use client';

import {
  formatPhone,
  joinPhone,
  SITE_APPEAL_FIRM_MAX,
  SITE_APPEAL_NAME_MAX,
  SITE_APPEAL_TG_MAX,
  SITE_APPEAL_TG_PATTERN,
  SITE_MESSAGE_MAX,
  siteServiceNames,
  splitPhone,
} from '@buhuchet/domain';
import type { SiteSnapshot } from '@buhuchet/shared';
import {
  buttonClass,
  CHECKBOX_CLASS,
  Field,
  Icon,
  inputClass,
  Modal,
  Note,
  PhoneInput,
  type PhoneInputCode,
  type PhoneInputValue,
} from '@buhuchet/ui';
import { useRef, useState, type FormEvent } from 'react';
import { api, callApi } from '../api-client';
import { useErrorText, useT } from '../l10n/provider';

/*
 * «Написать нам» (доработки 20.12.2026, сайт П8; прототип v212 site-public.js `siteFormDlg`): «Оставить
 * заявку» и «Задать вопрос». Проверка полей на месте; связи нет или сервер не принял — ошибка над кнопками,
 * введённое остаётся; принято — «Спасибо!» с номером посетителя.
 */

export type SiteFormKind = 'lead' | 'q';
type Bad = Partial<Record<'name' | 'phone' | 'tg' | 'text' | 'consent' | 'form', string>>;
/** Порядок полей на экране: фокус — в первое поле с ошибкой. */
const ORDER = ['name', 'phone', 'tg', 'text', 'consent'] as const;

export function SiteAppealDialog({
  slug,
  orgName,
  snap,
  codes,
  kind,
  open,
  onClose,
}: {
  slug: string;
  orgName: string;
  snap: SiteSnapshot;
  codes: readonly PhoneInputCode[];
  kind: SiteFormKind;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const errorText = useErrorText();
  const form = useRef<HTMLFormElement>(null);
  const lead = kind === 'lead';
  const services = lead ? siteServiceNames(snap) : [];
  const [name, setName] = useState('');
  const [phone, setPhone] = useState<PhoneInputValue>(() => splitPhone(null, codes));
  const [tg, setTg] = useState('');
  const [firm, setFirm] = useState('');
  const [needs, setNeeds] = useState<ReadonlySet<number>>(() => new Set());
  const [text, setText] = useState('');
  const [consent, setConsent] = useState(false);
  const [trap, setTrap] = useState('');
  const [errors, setErrors] = useState<Bad>({});
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const clear = (k: keyof Bad) => setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e));

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    const joined = joinPhone(phone.cc, phone.local, codes);
    const value = text.trim();
    const telegram = tg.trim();
    const phoneError = t('site.fm.e.phone', { n: joined.need });
    const bad: Bad = {
      name: name.trim() ? undefined : t('site.fm.e.name'),
      phone: joined.phone && joined.missing === 0 ? undefined : phoneError,
      tg: !telegram || SITE_APPEAL_TG_PATTERN.test(telegram) ? undefined : t('site.fm.e.tg'),
      text:
        value.length > SITE_MESSAGE_MAX
          ? t('site.cmp.too_long')
          : !lead && !value
            ? t('site.fm.e.q')
            : undefined,
      consent: consent ? undefined : t('site.fm.e.consent'),
    };
    setErrors(bad);
    const first = ORDER.find((k) => bad[k]);
    if (first || !joined.phone) {
      form.current?.querySelector<HTMLElement>(`#st-fm-${first ?? 'phone'}`)?.focus();
      return;
    }
    const number = joined.phone;
    setBusy(true);
    const res = await callApi(() =>
      api.api.site[':slug'].appeal.$post({
        param: { slug },
        json: {
          kind,
          name: name.trim(),
          phone: number,
          text: value,
          consent: true,
          ...(telegram ? { tg: telegram } : {}),
          ...(lead && firm.trim() ? { firm: firm.trim() } : {}),
          ...(needs.size ? { needs: services.filter((_, i) => needs.has(i)) } : {}),
          ...(trap ? { website: trap } : {}),
        },
      }),
    );
    setBusy(false);
    if (res.ok) return setSent(formatPhone(number, codes));
    if (res.error.code === 'invalid_phone') return setErrors({ phone: phoneError });
    const rate = res.error.code === 'appeal_rate' || res.error.code === 'appeal_rate_phone';
    setErrors({ form: rate ? errorText(res.error) : t('site.fm.e.fail') });
  };

  if (sent) {
    return (
      <Modal
        open={open}
        onClose={onClose}
        title={t('site.fm.thanks')}
        size="narrow"
        footer={
          <button type="button" className={buttonClass('cta')} onClick={onClose}>
            {t('site.fm.ready')}
          </button>
        }
      >
        <Note tone="ok">{t('site.fm.done', { org: orgName, phone: sent })}</Note>
      </Modal>
    );
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      title={t(lead ? 'site.fm.lead' : 'site.fm.q')}
      sub={orgName}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            className={buttonClass('cta')}
            disabled={busy}
            onClick={() => void send()}
            data-st-fm-send=""
          >
            <Icon name="send" size="sm" />
            {t('site.fm.send')}
          </button>
        </>
      }
    >
      <form
        ref={form}
        className="flex flex-col gap-3"
        data-st-fm={kind}
        autoComplete="on"
        noValidate
        onSubmit={(e) => void send(e)}
      >
        <input
          type="text"
          name="website"
          className="st-hp"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          value={trap}
          onChange={(e) => setTrap(e.target.value)}
        />
        <Field id="st-fm-name" label={t('site.fm.name')} required error={errors.name} full>
          {(p) => (
            <input
              {...p}
              className={inputClass()}
              autoComplete="name"
              maxLength={SITE_APPEAL_NAME_MAX}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                clear('name');
              }}
            />
          )}
        </Field>
        <Field id="st-fm-phone" label={t('site.fm.phone')} required error={errors.phone} full>
          {(p) => (
            <PhoneInput
              codes={codes}
              value={phone}
              onChange={(next) => {
                setPhone(next);
                clear('phone');
              }}
              control={p}
              codeLabel={t('site.fm.code')}
            />
          )}
        </Field>
        <Field id="st-fm-tg" label={t('site.fm.tg')} error={errors.tg} full>
          {(p) => (
            <input
              {...p}
              className={inputClass()}
              autoComplete="off"
              autoCapitalize="off"
              maxLength={SITE_APPEAL_TG_MAX}
              placeholder={t('site.fm.tg_ph')}
              value={tg}
              onChange={(e) => {
                setTg(e.target.value);
                clear('tg');
              }}
            />
          )}
        </Field>
        {lead ? (
          <Field id="st-fm-firm" label={t('site.fm.firm')} full>
            {(p) => (
              <input
                {...p}
                className={inputClass()}
                autoComplete="organization"
                maxLength={SITE_APPEAL_FIRM_MAX}
                value={firm}
                onChange={(e) => setFirm(e.target.value)}
              />
            )}
          </Field>
        ) : null}
        {services.length ? (
          <fieldset className="m-0 flex min-w-0 flex-col gap-0.5 border-0 p-0">
            <legend className="mb-1 text-[12px] font-semibold text-muted">
              {t('site.fm.need')}
            </legend>
            {services.map((s, i) => (
              <label
                key={i}
                className="flex cursor-pointer items-center gap-2.5 py-1 text-[13.5px]"
              >
                <input
                  type="checkbox"
                  className={CHECKBOX_CLASS}
                  checked={needs.has(i)}
                  onChange={(e) => {
                    const next = new Set(needs);
                    if (e.target.checked) next.add(i);
                    else next.delete(i);
                    setNeeds(next);
                  }}
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">{s}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
        <Field
          id="st-fm-text"
          label={t(lead ? 'site.fm.comment' : 'site.fm.question')}
          required={!lead}
          hint={t('site.fm.hint')}
          error={errors.text}
          full
        >
          {(p) => (
            <textarea
              {...p}
              rows={4}
              maxLength={SITE_MESSAGE_MAX + 100}
              className={inputClass({ multiline: true })}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                clear('text');
              }}
            />
          )}
        </Field>
        <div>
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              id="st-fm-consent"
              type="checkbox"
              className={`${CHECKBOX_CLASS} mt-0.5`}
              checked={consent}
              aria-invalid={errors.consent ? true : undefined}
              aria-describedby={errors.consent ? 'st-fm-consent-err' : undefined}
              onChange={(e) => {
                setConsent(e.target.checked);
                clear('consent');
              }}
            />
            <span className="min-w-0 text-[12px] leading-[1.4] text-muted">
              {t('site.fm.consent', { org: orgName })}
            </span>
          </label>
          {errors.consent ? (
            <div id="st-fm-consent-err" role="alert" className="mt-1 text-[12px] text-danger">
              {errors.consent}
            </div>
          ) : null}
        </div>
        {errors.form ? (
          <Note tone="bad" alert>
            {errors.form}
          </Note>
        ) : null}
        {/* Ввод отправляет форму с клавиатуры, как в прототипе (кнопка «Отправить» — в подвале окна). */}
        <button type="submit" hidden tabIndex={-1} aria-hidden="true" />
      </form>
    </Modal>
  );
}
