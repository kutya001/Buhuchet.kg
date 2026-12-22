'use client';

import {
  joinPhone,
  SITE_BUTTON_KINDS,
  SITE_LIMITS,
  siteButtonInput,
  sitePhoneDigits,
  splitPhone,
  type SiteButtonKind,
  type UiTextKey,
} from '@buhuchet/domain';
import type { SiteButton } from '@buhuchet/shared';
import {
  ActionMenu,
  buttonClass,
  CHECKBOX_CLASS,
  Field,
  Icon,
  iconButtonClass,
  inputClass,
  linkButtonClass,
  PhoneInput,
  type ActionEntry,
  type PhoneInputValue,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { phoneCodesQuery } from '../../staff/staff-data';
import { siteButtonIcon } from '../render';
import { useEditor } from './editor-context';
import { buttonError, buttonPlaceholder, newSiteId } from './model';

/*
 * Кнопки связи (доработки 20.12.2026, сайт П3; прототип v212–v214 site-editor.js: `seBtnsHtml`,
 * `seBtnAddMenu`, `seBtnPhone`): вид, номер или ссылка, подпись, «В шапке» (до 3), «Скрыть», порядок.
 * Телефон и почта из «Основного» подставлены и меняются там; «Заменить» — своё значение. Вводят только номер,
 * имя или ссылку — адрес кнопки собирает платформа.
 */

/** Номер из «Основного» в виде значения кнопки: «+» и цифры с кодом страны. */
const orgPhone = (phone: string | null): string | null => {
  const d = sitePhoneDigits(phone);
  return d ? `+${d}` : null;
};

const kindLabel = (t: (k: UiTextKey) => string, k: SiteButtonKind) =>
  t(`site.btn.${k}` as UiTextKey);

/** Номер кнопки «Позвонить» или «WhatsApp»: страна и цифры, пока номер набирают не до конца. */
function ButtonPhone({ b, i }: { b: SiteButton; i: number }) {
  const ed = useEditor();
  const codes = useQuery(phoneCodesQuery).data ?? [];
  const [val, setVal] = useState<PhoneInputValue | null>(null);
  const [last, setLast] = useState(b.v);
  // Номер сменили не здесь («Шаг назад», «Заменить»): поле берёт его заново.
  if (last !== b.v) {
    setLast(b.v);
    if (val) setVal(null);
  }
  const shown = val ?? splitPhone(b.v, codes);
  return (
    <PhoneInput
      codes={codes}
      value={shown}
      codeLabel={ed.t('site.ed.b.code')}
      control={{ id: `se-bph-${i}` }}
      // Пока справочник кодов не пришёл, маски нет: набранное пропало бы, а поле осталось бы без страны.
      disabled={ed.ro || codes.length === 0}
      onChange={(v) => {
        setVal(v);
        const phone = joinPhone(v.cc, v.local, codes).phone;
        setLast(phone);
        ed.change((d) => {
          const x = d.btns[i];
          if (x) x.v = phone;
        }, `bp${i}`);
      }}
    />
  );
}

/** «Добавить кнопку»: меню видов кнопок связи (`seBtnAddMenu`). */
export function AddButton() {
  const ed = useEditor();
  const t = ed.t;
  const org = ed.org;
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  if (ed.snap.btns.length >= SITE_LIMITS.buttons) return null;
  const addItems: ActionEntry[] = SITE_BUTTON_KINDS.map((k) => ({
    id: k,
    label: kindLabel(t, k),
    icon: siteButtonIcon(k),
    run: () =>
      ed.change((d) => {
        if (d.btns.length >= SITE_LIMITS.buttons) return;
        // «Позвонить» и «WhatsApp» — номер из «Основного» сразу подставлен (можно заменить), «Почта» — адрес.
        const input = siteButtonInput(k);
        const v = input === 'phone' ? orgPhone(org.phone) : k === 'mail' ? (org.email ?? '') : '';
        d.btns.push({ id: newSiteId('k'), k, org: false, v, cap: '', head: false });
      }, 'badd'),
  }));

  return (
    <>
      <button
        type="button"
        className={buttonClass('default', 'sm')}
        data-se-badd=""
        onClick={(e) => setMenu(e.currentTarget)}
      >
        <Icon name="plus" size="sm" />
        {t('site.ed.b.add')}
      </button>
      {menu ? (
        <ActionMenu
          items={addItems}
          place={{ anchor: menu }}
          label={t('site.ed.b.add')}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </>
  );
}

export function ButtonsEditor() {
  const ed = useEditor();
  const t = ed.t;
  const btns = ed.snap.btns;
  const org = ed.org;
  const n = btns.length;
  const inHead = btns.filter((x) => x.head).length;
  const set = (i: number, fn: (x: SiteButton) => void, key: string) =>
    ed.change((d) => {
      const x = d.btns[i];
      if (x) fn(x);
    }, key);
  const swap = (i: number, j: number) =>
    ed.change((d) => {
      const a = d.btns;
      if (!a[i] || !a[j]) return;
      [a[i], a[j]] = [a[j]!, a[i]!];
    }, 'bmv');

  return (
    <div className="se-btns">
      <h4>
        {t('site.ed.b.title')}{' '}
        <span className="text-[12px] font-normal text-muted">
          {t('site.ed.b.count', { n, max: SITE_LIMITS.buttons })}
        </span>
      </h4>
      <div className="se-items">
        {btns.map((b, i) => {
          const input = siteButtonInput(b.k);
          const err = b.off ? null : buttonError(b, org, t);
          const orgValue = b.k === 'mail' ? org.email : org.phone;
          return (
            <div key={b.id} className={`se-it se-btn${b.off ? ' off' : ''}`} data-bi={i}>
              <div className="se-ith flex">
                <Icon name={siteButtonIcon(b.k)} size="sm" />
                <b className="grow">{kindLabel(t, b.k)}</b>
                <button
                  type="button"
                  className={iconButtonClass('sm')}
                  disabled={!i}
                  aria-label={t('site.ed.it.up')}
                  onClick={() => swap(i, i - 1)}
                >
                  <Icon name="up" size="sm" />
                </button>
                <button
                  type="button"
                  className={iconButtonClass('sm')}
                  disabled={i >= n - 1}
                  aria-label={t('site.ed.it.down')}
                  onClick={() => swap(i, i + 1)}
                >
                  <Icon name="down" size="sm" />
                </button>
                <button
                  type="button"
                  className={iconButtonClass('sm')}
                  aria-label={t('site.ed.b.del')}
                  onClick={() => ed.change((d) => void d.btns.splice(i, 1), 'bx')}
                >
                  <Icon name="trash" size="sm" />
                </button>
              </div>
              <Field id={`se-b-${i}`} label={t('site.ed.b.value')} error={err} full>
                {b.org ? (
                  <div className="se-org">
                    {orgValue ? (
                      <span className="font-mono">{orgValue}</span>
                    ) : (
                      <span className="text-muted">
                        {t(b.k === 'mail' ? 'site.ed.b.org_none_mail' : 'site.ed.b.org_none_phone')}
                      </span>
                    )}
                    <span className="text-[12px] text-muted">{t('site.ed.b.from_main')}</span>
                    <button
                      type="button"
                      className={linkButtonClass()}
                      onClick={() =>
                        set(
                          i,
                          (x) => {
                            x.v = x.k === 'mail' ? (org.email ?? '') : orgPhone(org.phone);
                            x.org = false;
                          },
                          'bown',
                        )
                      }
                    >
                      {t('site.ed.b.replace')}
                    </button>
                  </div>
                ) : input === 'phone' ? (
                  <ButtonPhone b={b} i={i} />
                ) : (
                  <input
                    id={`se-b-${i}`}
                    className={inputClass({ mono: true })}
                    value={b.v ?? ''}
                    placeholder={buttonPlaceholder(b, t)}
                    maxLength={SITE_LIMITS.url}
                    onChange={(e) => set(i, (x) => void (x.v = e.target.value), `bv${i}`)}
                    onBlur={(e) => set(i, (x) => void (x.v = e.target.value.trim()), `bv${i}`)}
                  />
                )}
              </Field>
              <Field id={`se-bc-${i}`} label={t('site.ed.b.cap')} full>
                <input
                  id={`se-bc-${i}`}
                  className={inputClass()}
                  value={b.cap}
                  placeholder={kindLabel(t, b.k)}
                  maxLength={SITE_LIMITS.buttonCaption}
                  onChange={(e) =>
                    set(
                      i,
                      (x) => void (x.cap = e.target.value.slice(0, SITE_LIMITS.buttonCaption)),
                      `bc${i}`,
                    )
                  }
                />
              </Field>
              <div className="flex flex-wrap gap-3.5">
                <label
                  className="inline-flex items-center gap-2 text-[13px]"
                  title={
                    !b.head && inHead >= SITE_LIMITS.headButtons
                      ? t('site.ed.hd.max_head', { n: SITE_LIMITS.headButtons })
                      : undefined
                  }
                >
                  <input
                    type="checkbox"
                    className={CHECKBOX_CLASS}
                    checked={b.head}
                    disabled={!b.head && inHead >= SITE_LIMITS.headButtons}
                    onChange={(e) => set(i, (x) => void (x.head = e.target.checked), 'bf')}
                  />
                  <span>{t('site.ed.b.head')}</span>
                </label>
                <label className="inline-flex items-center gap-2 text-[13px]">
                  <input
                    type="checkbox"
                    className={CHECKBOX_CLASS}
                    checked={!!b.off}
                    onChange={(e) => set(i, (x) => void (x.off = e.target.checked), 'bf')}
                  />
                  <span>{t('site.ed.b.off')}</span>
                </label>
              </div>
            </div>
          );
        })}
      </div>
      {n < SITE_LIMITS.buttons ? (
        <div className="mt-2">
          <AddButton />
        </div>
      ) : null}
      <p className="mt-2 text-[12px] text-muted">{t('site.ed.b.hint')}</p>
    </div>
  );
}
