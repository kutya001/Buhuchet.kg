'use client';

import {
  BIK_ACTIVE,
  BIK_SEARCH_LIMIT,
  BIK_STATUSES,
  bikKindNote,
  bikAccountMismatch,
  bikCheck,
  bikFind,
  bikLine,
  bikProvider,
  bikSearch,
  type BikEntry,
  type Translate,
} from '@buhuchet/domain';
import { Field, Icon, inputClass, Note, Pill, type IconName } from '@buhuchet/ui';
import { useRef, useState, type KeyboardEvent } from 'react';
import type { BankItem } from './requisite-form';

/*
 * Поле «БИК» счёта организации со справочником «БИК банков» (аудит 06.12.2026, Н-73; прототип v107–v108
 * core/bik.js `bikCombo`, `bikItem`, modules/org.js orgAccDlg `bikUpd`, `accUpd`): БИК вписывается
 * первым — 6 цифр или часть названия банка, филиала или города с выбором из списка; банк определяется сам.
 */

type PillTone = 'ok' | 'warn' | 'caution' | 'bad' | 'plain';

/**
 * Цвет и значок статуса БИК (прототип `BIK_STC`) — по порядку `BIK_STATUSES`: «Активный», «Введены
 * ограничения», «Приостановлен», «Закрыт», пусто.
 */
const BIK_STATUS_TONES: readonly [PillTone, IconName][] = [
  ['ok', 'check'],
  ['warn', 'alert'],
  ['caution', 'pause'],
  ['bad', 'ban'],
  ['plain', 'circle'],
];

/** Метка статуса БИК; `empty` — подпись пустого статуса (в Админке «Не указан», прототип renderBik). */
export function BikStatusPill({ status, empty = '—' }: { status: string; empty?: string }) {
  const at = (BIK_STATUSES as readonly string[]).indexOf(status);
  const [tone, icon] = BIK_STATUS_TONES[at < 0 ? BIK_STATUS_TONES.length - 1 : at]!;
  return (
    <Pill tone={tone} size="sm" icon={icon}>
      {status || empty}
    </Pill>
  );
}

/**
 * Банк счёта после правки БИК (прототип `bikUpd`): у найденного БИК с провайдером — его провайдер; БИК
 * не из 6 цифр или банк был подставлен прежним БИК — банк сбрасывается и выбирается заново.
 */
export function bankAfterBik(
  list: readonly BikEntry[],
  banks: readonly BankItem[],
  before: { bik: string; bankCode: string },
  bik: string,
): string {
  const next = sixDigits(bik) ? bikCheck(list, banks, bik).provider : null;
  if (next) return next.code;
  const was = sixDigits(before.bik) ? bikCheck(list, banks, before.bik).provider : null;
  return !sixDigits(bik) || was ? '' : before.bankCode;
}

const sixDigits = (value: string) => /^\d{6}$/.test(value.trim());

/** Банк выбирается вручную, только когда БИК из 6 цифр и у него нет провайдера (прототип `bs.disabled`). */
export function bankLocked(list: readonly BikEntry[], banks: readonly BankItem[], bik: string) {
  return !sixDigits(bik) || !!bikCheck(list, banks, bik).provider;
}

/** Поле БИК с выпадающим поиском (прототип `bikCombo`). */
export function BikCombo({
  id,
  value,
  onChange,
  list,
  banks,
  error,
  t,
}: {
  id: string;
  value: string;
  onChange: (bik: string) => void;
  list: readonly BikEntry[];
  banks: readonly BankItem[];
  error?: string | undefined;
  t: Translate;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const query = value.trim();
  const exact = sixDigits(query) && !!bikFind(list, query);
  const found = open && query && !exact ? bikSearch(list, banks, query, BIK_SEARCH_LIMIT) : null;
  const shown = found !== null;
  const listId = `${id}-dd`;

  const pick = (x: BikEntry) => {
    onChange(x.bik);
    setOpen(false);
    setActive(-1);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!shown) {
      if (e.key === 'ArrowDown') {
        setOpen(true);
        e.preventDefault();
      }
      return;
    }
    const rows = found.rows;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((k) => Math.max(0, Math.min(rows.length - 1, k + step)));
      e.preventDefault();
    } else if (e.key === 'Enter') {
      const x = rows[active < 0 ? 0 : active];
      if (x) {
        pick(x);
        e.preventDefault();
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
      setActive(-1);
      e.stopPropagation();
      e.preventDefault();
    }
  };

  return (
    <Field
      id={id}
      label={t('money.org.field.bik')}
      required
      full
      hint={t('money.org.field.bik_hint')}
      error={error}
    >
      {(control) => (
        <div className="relative" data-bik-combo="">
          <input
            {...control}
            type="text"
            role="combobox"
            aria-expanded={shown}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
            autoComplete="off"
            maxLength={120}
            placeholder={t('money.org.field.bik_placeholder')}
            className={inputClass()}
            value={value}
            onChange={(e) => {
              setActive(-1);
              setOpen(true);
              onChange(e.target.value);
            }}
            onFocus={() => {
              if (query && !sixDigits(query)) setOpen(true);
            }}
            onBlur={() => {
              closeTimer.current = setTimeout(() => setOpen(false), 120);
            }}
            onKeyDown={onKey}
          />
          <div
            id={listId}
            role="listbox"
            aria-label={t('money.org.field.bik')}
            hidden={!shown}
            data-bik-dd=""
            className="mt-1 max-h-[300px] overflow-auto rounded-md border border-line bg-pane p-1 shadow-[0_6px_20px_rgba(0,0,0,.08)]"
            onMouseDown={(e) => e.preventDefault()}
          >
            {found && found.rows.length
              ? found.rows.map((x, j) => {
                  const provider = bikProvider(x, banks);
                  const note = bikKindNote(x.kind);
                  const kind =
                    note === 'head' ? t('money.bik.head_office') : note === 'branch' ? '' : x.kind;
                  return (
                    <button
                      key={x.bik}
                      id={`${listId}-${j}`}
                      type="button"
                      role="option"
                      aria-selected={j === active}
                      data-bik={x.bik}
                      className={`flex w-full cursor-pointer items-center gap-2.5 rounded-md border-0 px-2 py-[7px] text-left text-ink hover:bg-hover${j === active ? ' bg-hover' : ''}`}
                      onClick={() => pick(x)}
                    >
                      <span className="w-[58px] flex-none font-mono text-[13px] text-muted">
                        {x.bik}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-px">
                        <b className="text-[13px] font-semibold">{x.name}</b>
                        <small className="text-[12px] text-muted">
                          {[provider?.name ?? '', kind, x.address].filter(Boolean).join(' · ')}
                        </small>
                      </span>
                      {x.status && x.status !== BIK_ACTIVE ? (
                        <BikStatusPill status={x.status} />
                      ) : null}
                    </button>
                  );
                })
              : null}
            {found && found.rows.length && found.total > found.rows.length ? (
              <div className="p-2 text-[12px] text-muted">
                {t('money.bik.more', { n: found.rows.length, total: found.total })}
              </div>
            ) : null}
            {found && !found.rows.length ? (
              <div className="p-2 text-[12px] text-muted" data-bik-none="">
                {t(/^\d+$/.test(query) ? 'money.bik.none_digits' : 'money.bik.none_text')}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </Field>
  );
}

/**
 * Что под полями БИК и банка (прототип `bikUpd`): строка «головной банк · филиал · адрес» со статусом и
 * «Подставить <новый БИК>» у закрытого, «выберите банк вручную» без провайдера и предупреждение.
 */
export function BikNotes({
  list,
  banks,
  bik,
  onSubstitute,
  t,
}: {
  list: readonly BikEntry[];
  banks: readonly BankItem[];
  bik: string;
  onSubstitute: (bik: string) => void;
  t: Translate;
}) {
  if (!sixDigits(bik)) return null;
  const check = bikCheck(list, banks, bik);
  const entry = check.entry;
  return (
    <>
      {entry ? (
        <div
          className="col-span-full flex flex-wrap items-center gap-1.5 text-[13px] leading-[1.45] text-muted"
          data-bik-info=""
        >
          <Icon name="building" size="sm" />
          <span>{bikLine(list, entry)}</span>
          {entry.status && entry.status !== BIK_ACTIVE ? (
            <BikStatusPill status={entry.status} />
          ) : null}
          {check.successor ? (
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-md border border-line bg-raised px-2 py-0.5 text-[12px] text-ink"
              data-bik-successor={check.successor}
              onClick={() => onSubstitute(check.successor!)}
            >
              <Icon name="check" size="sm" />
              {t('money.bik.substitute', { bik: check.successor })}
            </button>
          ) : null}
          {check.provider ? null : (
            <div className="basis-full text-[12px] text-faint">{t('money.bik.no_provider')}</div>
          )}
        </div>
      ) : null}
      {check.warning ? (
        <div className="col-span-full" data-bik-warn="">
          <Note tone="warn" icon="alert">
            {check.warning === 'bik_unknown'
              ? t('money.bik.unknown')
              : t('money.bik.restricted', { status: entry?.status ?? '' })}
          </Note>
        </div>
      ) : null}
    </>
  );
}

/** «Счёт, похоже, другого банка» (прототип `bikAccWarn`): сохранить можно. */
export function AccountBikNote({
  bik,
  accountNo,
  t,
}: {
  bik: string;
  accountNo: string;
  t: Translate;
}) {
  if (!bikAccountMismatch(bik, accountNo)) return null;
  return (
    <div className="col-span-full" data-bik-acc-warn="">
      <Note tone="warn" icon="alert">
        {t('money.bik.account_other')}
      </Note>
    </div>
  );
}

/** Текст ошибки поля БИК: у закрытого с преемником — «БИК закрыт, новый — <код>» (прототип `bikCheck`). */
export function bikErrorText(
  list: readonly BikEntry[],
  banks: readonly BankItem[],
  bik: string,
  t: Translate,
): string | null {
  const check = bikCheck(list, banks, bik);
  if (check.error === 'bik_closed' && check.successor) {
    return t('money.bik.closed_next', { bik: check.successor });
  }
  return null;
}
