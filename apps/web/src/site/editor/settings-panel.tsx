'use client';

import {
  SITE_ANIMATIONS,
  SITE_BACKGROUNDS,
  SITE_HEAD_BACKGROUNDS,
  SITE_HEIGHT_MAX,
  SITE_HEIGHT_MIN,
  SITE_LIMITS,
  SITE_WIDTHS,
  siteAnimationOf,
  siteBlockWidth,
  siteIsOne,
  siteItemNew,
  siteItemsMax,
  siteMenuCandidates,
  siteMenuIds,
  siteMenuToggle,
  sitePointOf,
  siteUrlProblem,
  siteYoutubeId,
  type SiteBlockKind,
  type SiteSnapLike,
  type UiTextKey,
} from '@buhuchet/domain';
import type { SiteBlock } from '@buhuchet/shared';
import {
  Hint,
  buttonClass,
  CHECKBOX_CLASS,
  CheckRow,
  Field,
  Icon,
  iconButtonClass,
  inputClass,
  Note,
  Pill,
  Segments,
  type IconName,
} from '@buhuchet/ui';
import { useState, type ReactNode } from 'react';
import { SiteIcon } from '../render';
import { AddButton, ButtonsEditor } from './buttons-editor';
import { useEditor, type EditorApi } from './editor-context';
import { BLOCK_ICONS, blockName, buttonCaption, getPath, isFixedKind } from './model';

/*
 * Панель «Настройки блока» (доработки 20.12.2026, сайт П3–П6; прототип v212–v214 site-editor.js: `seSetHtml`,
 * `seItemsHtml`, `seLayHtml`, `seMenuIdsHtml`, обработчики `sp.oninput`/`sp.onclick` в `seBind`): поля
 * выбранного блока, карточки списка, «Внешний вид» (ширина, высота, фон, анимация, значок) и действия с
 * блоком. Каждая правка — сразу на странице и через 0,7 с в черновике.
 */

type Translate = EditorApi['t'];
type Item = Record<string, unknown>;

/** Поля карточек списка (`SE_ITEMS`): поле, вид ('ic' — значок, 'ph' — фото, 'ta' — длинный текст), предел. */
const ITEM_FIELDS: Partial<Record<SiteBlockKind, [string, 'in' | 'ta' | 'ic' | 'ph', number?][]>> =
  {
    adv: [
      ['ic', 'ic'],
      ['t', 'in'],
      ['d', 'ta'],
    ],
    stats: [
      ['ic', 'ic'],
      ['n', 'in'],
      ['t', 'in'],
    ],
    reviews: [
      ['name', 'in'],
      ['text', 'ta'],
    ],
    faq: [
      ['q', 'in'],
      ['a', 'ta'],
    ],
    services: [
      ['ic', 'ic'],
      ['name', 'in'],
      ['desc', 'ta'],
      ['price', 'in'],
    ],
    prices: [
      ['name', 'in'],
      ['price', 'in'],
    ],
    team: [
      ['name', 'in'],
      ['role', 'in'],
      ['photo', 'ph'],
    ],
    clients: [
      ['logo', 'ph'],
      ['name', 'in', SITE_LIMITS.clientName],
      ['d', 'ta', SITE_LIMITS.clientText],
    ],
  };
const ITEM_TEXT_MAX = 600;

const fieldKey = (id: string, path: string) => `f:${id}${path}`;

function TextIn({
  b,
  path,
  label,
  max = SITE_LIMITS.short,
  hint,
  placeholder,
  mono,
}: {
  b: SiteBlock;
  path: string;
  label: string;
  max?: number;
  hint?: ReactNode;
  placeholder?: string;
  mono?: boolean;
}) {
  const ed = useEditor();
  const id = `se-f-${path.replace(/\./g, '-')}`;
  const v = getPath(b, path);
  return (
    <Field id={id} label={label} hint={hint} full>
      <input
        id={id}
        className={inputClass({ mono: !!mono })}
        value={v == null ? '' : String(v)}
        maxLength={max}
        placeholder={placeholder}
        data-sf={path}
        onChange={(e) => ed.setField(b.id, path, e.target.value, fieldKey(b.id, path))}
      />
    </Field>
  );
}

function TextArea({
  b,
  path,
  label,
  rows = 4,
  max = SITE_LIMITS.text,
  hint,
}: {
  b: SiteBlock;
  path: string;
  label: string;
  rows?: number;
  max?: number;
  hint?: ReactNode;
}) {
  const ed = useEditor();
  const id = `se-f-${path.replace(/\./g, '-')}`;
  const v = getPath(b, path);
  return (
    <Field id={id} label={label} hint={hint} full>
      <textarea
        id={id}
        className={inputClass({ multiline: true })}
        style={{ minHeight: rows * 22 + 16 }}
        rows={rows}
        value={v == null ? '' : String(v)}
        maxLength={max}
        data-sf={path}
        onChange={(e) => ed.setField(b.id, path, e.target.value, fieldKey(b.id, path))}
      />
    </Field>
  );
}

/** Переключатель поля блока; `def` — значение, когда поля ещё нет (у прототипа «!== false»). */
function Toggle({
  b,
  path,
  label,
  hint,
  def = true,
}: {
  b: SiteBlock;
  path: string;
  label: string;
  hint?: string;
  def?: boolean;
}) {
  const ed = useEditor();
  const v = getPath(b, path);
  const on = v == null ? def : !!v;
  return (
    <CheckRow
      checked={on}
      disabled={ed.ro}
      onChange={(c) => ed.setField(b.id, path, c, `c:${b.id}${path}`)}
      label={label}
      data-sfb={path}
    >
      {hint ? <Hint>{hint}</Hint> : null}
    </CheckRow>
  );
}

function Select<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <Field id={id} label={label} full>
      <select
        id={id}
        className={inputClass()}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Фото блока или карточки: загрузить, выбрать с полки, убрать (`sePhotoFld`). */
function PhotoField({ b, path, label }: { b: SiteBlock; path: string; label: string }) {
  const ed = useEditor();
  const t = ed.t;
  const cur = getPath(b, path) as string | null | undefined;
  const p = ed.photo(cur);
  const set = (id: string | null) => ed.setField(b.id, path, id, 'ph');
  return (
    <Field id={`se-ph-${path}`} label={label} full>
      <div className="se-phf">
        {p ? (
          <div className={`st-img st-${p.shape} se-phmini`}>
            <img src={p.url} alt="" loading="lazy" decoding="async" />
          </div>
        ) : (
          <span className="text-[12.5px] text-muted">{t('site.ed.ph.none')}</span>
        )}
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            className={buttonClass('default', 'sm')}
            onClick={() => ed.upload((id) => set(id))}
          >
            <Icon name="upload" size="sm" />
            {t('site.ed.ph.up')}
          </button>
          <button
            type="button"
            className={buttonClass('ghost', 'sm')}
            onClick={() => ed.open({ k: 'shelf', pick: (id) => set(id) })}
          >
            <Icon name="image" size="sm" />
            {t('site.ed.ph.shelf')}
          </button>
          {p ? (
            <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => set(null)}>
              <Icon name="x" size="sm" />
              {t('site.ed.ph.x')}
            </button>
          ) : null}
        </div>
      </div>
    </Field>
  );
}

/** Значок пункта или заголовка: выбрать в окне, убрать (`seIcFld`). */
function IconField({ b, path, label }: { b: SiteBlock; path: string; label: string }) {
  const ed = useEditor();
  const t = ed.t;
  const v = String(getPath(b, path) ?? '');
  return (
    <Field id={`se-ic-${path}`} label={label} full>
      <div className="se-icf flex items-center gap-1.5">
        <span className="se-icv">
          {v ? (
            <SiteIcon name={v} />
          ) : (
            <span className="text-[12.5px] text-muted">{t('site.ed.ic.none')}</span>
          )}
        </span>
        <button
          type="button"
          className={buttonClass('default', 'sm')}
          onClick={() =>
            ed.open({ k: 'icon', cur: v, done: (x) => ed.setField(b.id, path, x, 'ic') })
          }
        >
          <Icon name="star" size="sm" />
          {t('site.ed.ic.pick')}
        </button>
        {v ? (
          <button
            type="button"
            className={buttonClass('ghost', 'sm')}
            onClick={() => ed.setField(b.id, path, '', 'ic')}
          >
            <Icon name="x" size="sm" />
            {t('site.ed.ph.x')}
          </button>
        ) : null}
      </div>
    </Field>
  );
}

/** Карточка «Команды» из «Сотрудников»: откуда фото; сотрудник ушёл — «Убрать с сайта» (`seEmpNote`). */
function EmpNote({ b, x, i }: { b: SiteBlock; x: Item; i: number }) {
  const ed = useEditor();
  const t = ed.t;
  const e = ed.state.team.find((m) => m.id === x.emp);
  if (!e) {
    return (
      <Note tone="warn" center>
        <div className="flex flex-wrap items-center gap-2">
          <span className="grow">
            {t('site.ed.emp.gone', { name: String(x.name || '') || t('site.ed.it.team.name') })}
          </span>
          <button
            type="button"
            className={buttonClass('default', 'sm')}
            onClick={() => removeItem(ed, b.id, i)}
          >
            {t('site.ed.emp.gone_x')}
          </button>
        </div>
      </Note>
    );
  }
  const src = x.photo
    ? t('site.ed.emp.own')
    : x.profPh === false
      ? ''
      : e.photo
        ? t('site.ed.emp.prof')
        : t('site.ed.emp.noprof');
  return (
    <>
      <span className="flex items-center gap-1.5 text-[12px] text-muted">
        <Icon name="users" size="sm" />
        {t('site.ed.emp.from')}
        {src ? ` · ${src}` : ''}
      </span>
      <Toggle
        b={b}
        path={`items.${i}.profPh`}
        label={t('site.ed.emp.profph')}
        hint={t('site.ed.emp.profph_d')}
      />
    </>
  );
}

function removeItem(ed: EditorApi, id: string, i: number) {
  ed.change((d) => {
    const b = d.blocks.find((x) => x.id === id) as { items?: unknown[] } | undefined;
    b?.items?.splice(i, 1);
  }, 'ix');
}

/** Карточки списка блока (`seItemsHtml`): поля, выше, ниже, удалить, «Добавить». */
function ItemsEditor({ b }: { b: SiteBlock }) {
  const ed = useEditor();
  const t = ed.t;
  const fields = ITEM_FIELDS[b.k] ?? [];
  const items = ((b as { items?: Item[] }).items ?? []) as Item[];
  const n = items.length;
  const max = siteItemsMax(b.k);
  const move = (i: number, j: number) =>
    ed.change((d) => {
      const a = (d.blocks.find((x) => x.id === b.id) as { items?: unknown[] } | undefined)?.items;
      if (!a?.[i] || !a[j]) return;
      [a[i], a[j]] = [a[j], a[i]];
    }, 'imv');
  const add = () =>
    ed.change((d) => {
      const x = d.blocks.find((y) => y.id === b.id) as
        (SiteBlock & { items?: unknown[] }) | undefined;
      const item = x ? siteItemNew(x.k) : null;
      if (!x || !item || !Array.isArray(x.items) || x.items.length >= max) return;
      x.items.push(item);
    }, 'iadd');
  const addLabel = b.k === 'clients' ? t('site.ed.it.add_client') : t('site.ed.it.add');
  return (
    <div className="se-items">
      {items.map((x, i) => (
        <div key={i} className="se-it" data-se-item={i}>
          <div className="se-ith flex">
            <b className="grow">{i + 1}</b>
            <button
              type="button"
              className={iconButtonClass('sm')}
              disabled={!i}
              aria-label={t('site.ed.it.up')}
              onClick={() => move(i, i - 1)}
            >
              <Icon name="up" size="sm" />
            </button>
            <button
              type="button"
              className={iconButtonClass('sm')}
              disabled={i >= n - 1}
              aria-label={t('site.ed.it.down')}
              onClick={() => move(i, i + 1)}
            >
              <Icon name="down" size="sm" />
            </button>
            <button
              type="button"
              className={iconButtonClass('sm')}
              aria-label={t('site.ed.it.del')}
              onClick={() => removeItem(ed, b.id, i)}
            >
              <Icon name="trash" size="sm" />
            </button>
          </div>
          {b.k === 'team' && x.emp ? <EmpNote b={b} x={x} i={i} /> : null}
          {fields.map(([f, kind, mx]) => {
            const path = `items.${i}.${f}`;
            const label = t(`site.ed.it.${b.k}.${f}` as UiTextKey);
            if (kind === 'ic') return <IconField key={f} b={b} path={path} label={label} />;
            if (kind === 'ph') return <PhotoField key={f} b={b} path={path} label={label} />;
            const hint = mx ? t('site.ed.f.upto', { n: mx }) : undefined;
            return kind === 'ta' ? (
              <TextArea
                key={f}
                b={b}
                path={path}
                label={label}
                rows={2}
                max={mx ?? ITEM_TEXT_MAX}
                hint={hint}
              />
            ) : (
              <TextIn
                key={f}
                b={b}
                path={path}
                label={label}
                max={mx ?? SITE_LIMITS.short}
                hint={hint}
              />
            );
          })}
        </div>
      ))}
      {n < max ? (
        <button
          type="button"
          className={`${buttonClass('default', 'sm')} self-start`}
          onClick={add}
        >
          <Icon name="plus" size="sm" />
          {addLabel}
        </button>
      ) : (
        <span className="text-[12px] text-muted">
          {b.k === 'clients'
            ? t('site.ed.it.max_clients', { n: max })
            : t('site.ed.it.max', { n: max })}
        </span>
      )}
    </div>
  );
}

/** Место на карте: точка, «Указать на карте», «Убрать точку» (у «Контактов» — своя или из «Карты»). */
function PointField({ b }: { b: Extract<SiteBlock, { k: 'map' | 'contacts' }> }) {
  const ed = useEditor();
  const t = ed.t;
  const own = b.pt;
  const pt = b.k === 'contacts' ? sitePointOf(ed.snap as unknown as SiteSnapLike, b) : b.pt;
  return (
    <Field id={`se-pt-${b.id}`} label={t('site.ed.map.pt')} full>
      <div className="flex flex-wrap items-center gap-1.5">
        {pt ? (
          <>
            <Pill tone="ok" icon="pin">
              {pt.lat.toFixed(4)}, {pt.lng.toFixed(4)}
            </Pill>
            {own ? null : (
              <span className="text-[12px] text-muted">{t('site.ed.map.pt_from')}</span>
            )}
          </>
        ) : (
          <span className="text-[12.5px] text-muted">{t('site.ed.map.pt_none')}</span>
        )}
        <button
          type="button"
          className={buttonClass('default', 'sm')}
          data-se-mpt=""
          onClick={() => ed.open({ k: 'map', block: b.id })}
        >
          <Icon name="pin" size="sm" />
          {t('site.ed.map.pt_set')}
        </button>
        {own ? (
          <button
            type="button"
            className={buttonClass('ghost', 'sm')}
            onClick={() => ed.setField(b.id, 'pt', null, 'mpt')}
          >
            <Icon name="x" size="sm" />
            {t('site.ed.map.pt_x')}
          </button>
        ) : null}
      </div>
    </Field>
  );
}

/** Меню шапки: какие блоки в нём; пока галочки не трогали — первые шесть с заголовком (`seMenuIdsHtml`). */
function MenuIds() {
  const ed = useEditor();
  const t = ed.t;
  const snap = ed.snap as unknown as Parameters<typeof siteMenuIds>[0];
  const all = siteMenuCandidates(snap);
  const on = new Set(siteMenuIds(snap));
  if (!all.length) return <p className="text-[12.5px] text-muted">{t('site.ed.hd.menu_none')}</p>;
  return (
    <div className="flex flex-col gap-0.5 pl-1">
      {all.map((x) => (
        <label key={x.id} className="flex items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            className={CHECKBOX_CLASS}
            checked={on.has(x.id)}
            data-se-mid={x.id}
            onChange={(e) =>
              ed.change((d) => {
                const head = d.blocks.find((y) => y.k === 'head');
                if (head?.k !== 'head') return;
                head.mids = siteMenuToggle(
                  d as unknown as Parameters<typeof siteMenuToggle>[0],
                  x.id,
                  e.target.checked,
                );
              }, 'mid')
            }
          />
          <span>
            {String(x.title ?? '')}
            {x.hide ? <span className="text-muted"> {t('site.ed.hd.menu_hid')}</span> : null}
          </span>
        </label>
      ))}
    </div>
  );
}

/** Кнопки связи в шапке: какие (до 3) и в каком порядке (`se-hbs`). */
function HeadButtons() {
  const ed = useEditor();
  const t = ed.t;
  const btns = ed.snap.btns;
  const headIdx = btns.map((x, k) => (x.head ? k : -1)).filter((k) => k >= 0);
  const full = headIdx.length >= SITE_LIMITS.headButtons;
  const contacts = ed.snap.blocks.find((x) => x.k === 'contacts');
  const swap = (i: number, dir: -1 | 1) =>
    ed.change((d) => {
      const hi = d.btns.map((x, k) => (x.head ? k : -1)).filter((k) => k >= 0);
      const p = hi.indexOf(i);
      const j = hi[p + dir];
      if (j == null) return;
      [d.btns[i], d.btns[j]] = [d.btns[j]!, d.btns[i]!];
    }, 'hmv');
  return (
    <div className="se-hbs">
      <h4>
        {t('site.ed.hd.btns')}{' '}
        <span className="text-[12px] font-normal text-muted">
          {t('site.ed.hd.btns_max', { n: SITE_LIMITS.headButtons })}
        </span>
      </h4>
      {btns.length ? (
        btns.map((x, i) => {
          const k = headIdx.indexOf(i);
          return (
            <div key={x.id} className="se-hb flex">
              <label
                className="flex min-w-0 grow items-center gap-2 text-[13px]"
                title={
                  !x.head && full
                    ? t('site.ed.hd.max_head', { n: SITE_LIMITS.headButtons })
                    : undefined
                }
              >
                <input
                  type="checkbox"
                  className={CHECKBOX_CLASS}
                  checked={x.head}
                  disabled={!x.head && full}
                  onChange={(e) =>
                    ed.change((d) => {
                      const y = d.btns[i];
                      if (y) y.head = e.target.checked;
                    }, 'bf')
                  }
                />
                <span className="truncate">
                  {buttonCaption(x, t)}
                  {x.off ? <span className="text-muted"> {t('site.ed.off_hint')}</span> : null}
                </span>
              </label>
              {x.head ? (
                <>
                  <button
                    type="button"
                    className={iconButtonClass('sm')}
                    disabled={k <= 0}
                    aria-label={t('site.ed.hd.left')}
                    onClick={() => swap(i, -1)}
                  >
                    <Icon name="left" size="sm" />
                  </button>
                  <button
                    type="button"
                    className={iconButtonClass('sm')}
                    disabled={k >= headIdx.length - 1}
                    aria-label={t('site.ed.hd.right')}
                    onClick={() => swap(i, 1)}
                  >
                    <Icon name="right" size="sm" />
                  </button>
                </>
              ) : null}
            </div>
          );
        })
      ) : (
        <p className="text-[12.5px] text-muted">{t('site.ed.hd.btns_none')}</p>
      )}
      {contacts ? (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <AddButton />
          <button
            type="button"
            className={buttonClass('ghost', 'sm')}
            onClick={() => ed.pick(contacts.id, true)}
          >
            <Icon name="phone" size="sm" />
            {t('site.ed.hd.to_contacts')}
          </button>
        </div>
      ) : (
        <ButtonsEditor />
      )}
    </div>
  );
}

function BlockFields({ b }: { b: SiteBlock }): ReactNode {
  const ed = useEditor();
  const t = ed.t;
  const title = <TextIn b={b} path="title" label={t('site.ed.f.title')} />;
  switch (b.k) {
    case 'head': {
      const hasWrite = ed.snap.blocks.some((x) => x.k === 'write' && !x.hide);
      return (
        <>
          <Toggle b={b} path="logo" label={t('site.ed.hd.logo')} hint={t('site.ed.hd.from_main')} />
          <Toggle b={b} path="name" label={t('site.ed.hd.name')} hint={t('site.ed.hd.from_main')} />
          <Toggle b={b} path="menu" label={t('site.ed.hd.menu')} hint={t('site.ed.hd.menu_d')} />
          {b.menu !== false ? <MenuIds /> : null}
          <Toggle
            b={b}
            path="cta"
            label={t('site.ed.hd.cta')}
            hint={t('site.ed.hd.cta_d')}
            def={false}
          />
          {b.cta ? (
            <>
              {hasWrite ? null : <Note tone="warn">{t('site.ed.hd.cta_need')}</Note>}
              <TextIn
                b={b}
                path="ctaText"
                label={t('site.ed.f.btn_text')}
                max={SITE_LIMITS.buttonText}
              />
            </>
          ) : null}
          <HeadButtons />
          <Field id="se-hv" label={t('site.ed.hd.view')} hint={t('site.ed.hd.view_hint')} full>
            <Segments
              label={t('site.ed.hd.view')}
              options={[
                { value: 'ico', label: t('site.ed.hd.view.ico') },
                { value: 'txt', label: t('site.ed.hd.view.txt') },
              ]}
              value={b.btnView ?? 'ico'}
              onChange={(v) => ed.setField(b.id, 'btnView', v, 'hv')}
              disabled={ed.ro}
            />
          </Field>
          <Select
            id="se-hbg"
            label={t('site.ed.hd.bg')}
            value={b.bg}
            options={SITE_HEAD_BACKGROUNDS.map((k) => ({
              value: k,
              label: t(k ? (`site.bg.${k}` as UiTextKey) : 'site.bg.same'),
            }))}
            onChange={(v) => ed.setField(b.id, 'bg', v, `s:${b.id}bg`)}
          />
          <Toggle
            b={b}
            path="sticky"
            label={t('site.ed.hd.sticky')}
            hint={t('site.ed.hd.sticky_d')}
          />
        </>
      );
    }
    case 'hero':
      return (
        <>
          {title}
          <TextArea b={b} path="text" label={t('site.ed.f.text')} rows={3} max={600} />
          <PhotoField b={b} path="photo" label={t('site.ed.ph.f')} />
          <Select
            id="se-hbtn"
            label={t('site.ed.f.btn')}
            value={b.btn}
            options={(['write', 'call', 'none'] as const).map((k) => ({
              value: k,
              label: t(`site.ed.f.btn.${k}`),
            }))}
            onChange={(v) => ed.setField(b.id, 'btn', v, `s:${b.id}btn`)}
          />
          {b.btn === 'write' ? (
            <TextIn
              b={b}
              path="btnText"
              label={t('site.ed.f.btn_text')}
              max={SITE_LIMITS.buttonText}
            />
          ) : null}
        </>
      );
    case 'about':
      return (
        <>
          {title}
          <TextArea b={b} path="text" label={t('site.ed.f.text')} rows={6} />
          <PhotoField b={b} path="photo" label={t('site.ed.ph.f')} />
        </>
      );
    case 'clients':
      return (
        <>
          {title}
          <TextIn b={b} path="sub" label={t('site.ed.f.sub')} />
          <ItemsEditor b={b} />
          <p className="flex items-center gap-1.5 text-[12px] text-muted">
            <Icon name="info" size="sm" />
            {t('site.ed.clients_hint')}
          </p>
        </>
      );
    case 'adv':
    case 'reviews':
    case 'faq':
    case 'services':
    case 'stats':
      return (
        <>
          {title}
          <ItemsEditor b={b} />
          {b.k === 'stats' ? (
            <p className="text-[12px] text-muted">{t('site.ed.stats_hint')}</p>
          ) : null}
        </>
      );
    case 'prices':
      return (
        <>
          {title}
          <ItemsEditor b={b} />
          <TextIn b={b} path="note" label={t('site.ed.f.note')} />
        </>
      );
    case 'team':
      return (
        <>
          {title}
          <div>
            <button
              type="button"
              className={buttonClass('default', 'sm')}
              data-se-emp=""
              onClick={() => ed.open({ k: 'team', block: b.id })}
            >
              <Icon name="users" size="sm" />
              {t('site.ed.team_emp')}
            </button>
          </div>
          <p className="text-[12px] text-muted">{t('site.ed.team_hint')}</p>
          <ItemsEditor b={b} />
        </>
      );
    case 'gallery':
      return <GalleryFields b={b} title={title} />;
    case 'video':
      return <VideoFields b={b} title={title} />;
    case 'map':
      return <MapFields b={b} title={title} />;
    case 'contacts':
      return (
        <>
          {title}
          <TextIn b={b} path="hours" label={t('site.ed.f.hours')} max={SITE_LIMITS.hours} />
          <Toggle b={b} path="map" label={t('site.ed.ct.map')} hint={t('site.ed.ct.map_d')} />
          {b.map !== false ? <PointField b={b} /> : null}
          <Toggle
            b={b}
            path="iconsOnly"
            label={t('site.ed.ct.icons')}
            hint={t('site.ed.ct.icons_d')}
            def={false}
          />
          <ButtonsEditor />
        </>
      );
    case 'write':
      return (
        <>
          {title}
          <TextArea b={b} path="text" label={t('site.ed.f.expl')} rows={2} max={300} />
          <Toggle b={b} path="lead" label={t('site.ed.wr.lead')} hint={t('site.ed.wr.lead_d')} />
          <Toggle b={b} path="q" label={t('site.ed.wr.q')} hint={t('site.ed.wr.q_d')} />
          <p className="text-[12px] text-muted">{t('site.ed.wr.hint')}</p>
        </>
      );
    case 'cab':
      return (
        <>
          {title}
          <TextArea b={b} path="text" label={t('site.ed.f.expl')} rows={2} max={300} />
          {ed.org.cppage ? (
            <p className="text-[12px] text-muted">{t('site.ed.cab.hint')}</p>
          ) : (
            <Note tone="warn" icon="lock">
              {t('site.ed.cab.off')}
            </Note>
          )}
        </>
      );
    case 'foot':
      return (
        <>
          <Toggle b={b} path="icons" label={t('site.ed.ft.icons')} hint={t('site.ed.ft.icons_d')} />
          <TextIn b={b} path="text" label={t('site.ed.f.foot')} />
          <p className="text-[12px] text-muted">{t('site.ed.ft.hint')}</p>
        </>
      );
  }
}

function GalleryFields({
  b,
  title,
}: {
  b: Extract<SiteBlock, { k: 'gallery' }>;
  title: ReactNode;
}) {
  const ed = useEditor();
  const t = ed.t;
  const ps = b.photos.filter((id) => ed.photo(id));
  const addPhoto = (id: string) =>
    ed.change((d) => {
      const x = d.blocks.find((y) => y.id === b.id);
      if (x?.k === 'gallery' && !x.photos.includes(id)) x.photos.push(id);
    }, 'ph');
  return (
    <>
      {title}
      {ps.length ? (
        <div className="se-gal">
          {ps.map((id) => (
            <div key={id} className="se-gi">
              <div className="st-img st-square">
                <img src={ed.photo(id)?.url} alt="" loading="lazy" decoding="async" />
              </div>
              <button
                type="button"
                className={`icon-btn ${iconButtonClass('sm')}`}
                aria-label={t('site.ed.gal_x')}
                onClick={() =>
                  ed.change((d) => {
                    const x = d.blocks.find((y) => y.id === b.id);
                    if (x?.k === 'gallery') x.photos = x.photos.filter((p) => p !== id);
                  }, 'gx')
                }
              >
                <Icon name="x" size="sm" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          className={buttonClass('default', 'sm')}
          onClick={() => ed.upload(addPhoto)}
        >
          <Icon name="upload" size="sm" />
          {t('site.ed.ph.up')}
        </button>
        <button
          type="button"
          className={buttonClass('ghost', 'sm')}
          onClick={() => ed.open({ k: 'shelf', pick: addPhoto })}
        >
          <Icon name="image" size="sm" />
          {t('site.ed.ph.shelf')}
        </button>
      </div>
      <p className="text-[12px] text-muted">{t('site.ed.gal_hint')}</p>
    </>
  );
}

function VideoFields({ b, title }: { b: Extract<SiteBlock, { k: 'video' }>; title: ReactNode }) {
  const ed = useEditor();
  const t = ed.t;
  const [url, setUrl] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const n = b.items.length;
  const move = (i: number, j: number) =>
    ed.change((d) => {
      const x = d.blocks.find((y) => y.id === b.id);
      if (x?.k !== 'video' || !x.items[i] || !x.items[j]) return;
      [x.items[i], x.items[j]] = [x.items[j]!, x.items[i]!];
    }, 'imv');
  const add = () => {
    const v = url.trim();
    if (!siteYoutubeId(v)) {
      setErr(t('site.ed.v.err'));
      return;
    }
    setErr(null);
    setUrl('');
    ed.change((d) => {
      const x = d.blocks.find((y) => y.id === b.id);
      if (x?.k === 'video' && x.items.length < SITE_LIMITS.videos)
        x.items.push({ url: v, cap: '' });
    }, 'vadd');
  };
  return (
    <>
      {title}
      <div className="se-items">
        {b.items.map((x, i) => (
          <div key={i} className="se-it">
            <div className="se-ith flex">
              <b className="grow">{i + 1}</b>
              <button
                type="button"
                className={iconButtonClass('sm')}
                disabled={!i}
                aria-label={t('site.ed.it.up')}
                onClick={() => move(i, i - 1)}
              >
                <Icon name="up" size="sm" />
              </button>
              <button
                type="button"
                className={iconButtonClass('sm')}
                disabled={i >= n - 1}
                aria-label={t('site.ed.it.down')}
                onClick={() => move(i, i + 1)}
              >
                <Icon name="down" size="sm" />
              </button>
              <button
                type="button"
                className={iconButtonClass('sm')}
                aria-label={t('site.ed.it.del')}
                onClick={() => removeItem(ed, b.id, i)}
              >
                <Icon name="trash" size="sm" />
              </button>
            </div>
            <Field
              id={`sev-${i}`}
              label={t('site.ed.v.url')}
              error={x.url.trim() && !siteYoutubeId(x.url) ? t('site.ed.v.err') : undefined}
              full
            >
              {(control) => (
                <input
                  {...control}
                  className={inputClass({ mono: true })}
                  value={x.url}
                  maxLength={SITE_LIMITS.url}
                  onChange={(e) =>
                    ed.setField(b.id, `items.${i}.url`, e.target.value, fieldKey(b.id, `v${i}`))
                  }
                />
              )}
            </Field>
            <TextIn
              b={b}
              path={`items.${i}.cap`}
              label={t('site.ed.v.cap')}
              max={SITE_LIMITS.videoCaption}
            />
          </div>
        ))}
      </div>
      {n < SITE_LIMITS.videos ? (
        <div className="se-vadd">
          <Field id="se-vnew" label={t('site.ed.v.new')} error={err} full>
            {(control) => (
              <input
                {...control}
                className={inputClass({ mono: true })}
                value={url}
                placeholder={t('site.ed.v.ph')}
                maxLength={SITE_LIMITS.url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    add();
                  }
                }}
              />
            )}
          </Field>
          <button
            type="button"
            className={`${buttonClass('default', 'sm')} self-start`}
            onClick={add}
          >
            <Icon name="plus" size="sm" />
            {t('btn.add')}
          </button>
        </div>
      ) : (
        <span className="text-[12px] text-muted">
          {t('site.ed.v.max', { n: SITE_LIMITS.videos })}
        </span>
      )}
      <p className="text-[12px] text-muted">{t('site.ed.v.hint')}</p>
    </>
  );
}

function MapFields({ b, title }: { b: Extract<SiteBlock, { k: 'map' }>; title: ReactNode }) {
  const ed = useEditor();
  const t = ed.t;
  const gisErr = b.gis.trim() && siteUrlProblem('gis', b.gis) ? t('site.berr.gis') : undefined;
  return (
    <>
      {title}
      <Field id="se-maddr" label={t('site.ed.map.addr')} full>
        <div className="flex flex-col gap-1.5">
          <Segments
            label={t('site.ed.map.whose')}
            options={[
              { value: '0', label: t('site.ed.map.org') },
              { value: '1', label: t('site.ed.map.own') },
            ]}
            value={b.own ? '1' : '0'}
            disabled={ed.ro}
            onChange={(v) =>
              ed.change((d) => {
                const x = d.blocks.find((y) => y.id === b.id);
                if (x?.k !== 'map') return;
                x.own = v === '1';
                if (x.own && !x.addr) x.addr = (ed.org.address ?? '').slice(0, SITE_LIMITS.short);
              }, 'mown')
            }
          />
          {b.own ? (
            <input
              id="se-maddr"
              className={inputClass()}
              value={b.addr}
              maxLength={SITE_LIMITS.short}
              placeholder={t('site.ed.map.own_ph')}
              onChange={(e) => ed.setField(b.id, 'addr', e.target.value, fieldKey(b.id, 'addr'))}
            />
          ) : (
            <span className="text-[12.5px] text-muted">
              {ed.org.address || t('site.ed.map.no_org')}
            </span>
          )}
        </div>
      </Field>
      <PointField b={b} />
      <Field id="se-gis" label={t('site.ed.map.gis')} error={gisErr} full>
        {(control) => (
          <input
            {...control}
            className={inputClass({ mono: true })}
            value={b.gis}
            placeholder="https://2gis.kg/bishkek/firm/…"
            maxLength={SITE_LIMITS.url}
            onChange={(e) => ed.setField(b.id, 'gis', e.target.value, fieldKey(b.id, 'gis'))}
          />
        )}
      </Field>
      <p className="text-[12px] text-muted">{t('site.ed.map.hint')}</p>
    </>
  );
}

/** «Внешний вид» блока (`seLayHtml`): ширина в ряду, высота, фон, анимация появления, значок у заголовка. */
function LayoutDetails({
  b,
  open,
  onToggle,
}: {
  b: SiteBlock;
  open: boolean;
  onToggle: (v: boolean) => void;
}) {
  const ed = useEditor();
  const t = ed.t;
  const w = siteBlockWidth(b);
  const siteAnim = siteAnimationOf(ed.snap.theme as SiteSnapLike['theme']);
  const auto = !b.h;
  return (
    <details className="se-lay" open={open} onToggle={(e) => onToggle(e.currentTarget.open)}>
      <summary>
        <Icon name="columns" size="sm" />
        <b>{t('site.ed.lay')}</b>
        <span className="hint text-muted">{t('site.ed.lay_d')}</span>
      </summary>
      <div className="grid gap-3">
        <Field id="se-w" label={t('site.ed.lay.w')} hint={t('site.ed.lay.w_hint')} full>
          <Segments
            label={t('site.ed.lay.w')}
            fill="wrap"
            options={SITE_WIDTHS.map((x) => ({
              value: String(x),
              label: t(`site.w.${x}` as UiTextKey),
            }))}
            value={String(w)}
            disabled={ed.ro}
            onChange={(v) => ed.setField(b.id, 'w', +v, 'w')}
          />
        </Field>
        <Field id="se-h" label={t('site.ed.lay.h')} full>
          <div className="se-hrow flex">
            <label className="flex items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                className={CHECKBOX_CLASS}
                checked={auto}
                onChange={(e) => {
                  const sec = document.querySelector<HTMLElement>(
                    `.se-canvas #sb-${CSS.escape(b.id)}`,
                  );
                  const h = e.target.checked
                    ? 0
                    : Math.min(
                        SITE_HEIGHT_MAX,
                        Math.max(SITE_HEIGHT_MIN, Math.round((sec?.offsetHeight ?? 360) / 10) * 10),
                      );
                  ed.setField(b.id, 'h', h, 'h');
                }}
              />
              <span>{t('site.ed.lay.h_auto')}</span>
            </label>
            <input
              type="range"
              min={SITE_HEIGHT_MIN}
              max={SITE_HEIGHT_MAX}
              step={10}
              value={b.h || 360}
              disabled={auto}
              aria-label={t('site.ed.lay.h_label')}
              onChange={(e) => ed.setField(b.id, 'h', +e.target.value, `h:${b.id}`)}
            />
            <span className="text-[12px] text-muted tabular-nums">
              {b.h ? t('site.ed.lay.h_px', { n: b.h }) : t('site.ed.lay.h_fit')}
            </span>
          </div>
        </Field>
        <Select
          id="se-bg"
          label={t('site.ed.lay.bg')}
          value={b.bg}
          options={SITE_BACKGROUNDS.map((k) => ({
            value: k,
            label: t(k ? (`site.bg.${k}` as UiTextKey) : 'site.bg.auto'),
          }))}
          onChange={(v) => ed.setField(b.id, 'bg', v, `s:${b.id}bg`)}
        />
        <Select
          id="se-an"
          label={t('site.ed.lay.an')}
          value={b.an}
          options={[
            {
              value: '' as const,
              label: t('site.ed.lay.an_site', { name: t(`site.anim.${siteAnim}`) }),
            },
            ...SITE_ANIMATIONS.map((k) => ({ value: k, label: t(`site.anim.${k}`) })),
          ]}
          onChange={(v) => ed.setField(b.id, 'an', v, `s:${b.id}an`)}
        />
        <IconField b={b} path="ic" label={t('site.ed.ic.title')} />
      </div>
    </details>
  );
}

const ACTIONS: {
  k: 'up' | 'down' | 'hide' | 'show' | 'copy' | 'del';
  icon: IconName;
  label: UiTextKey;
}[] = [
  { k: 'up', icon: 'up', label: 'site.ed.a.up' },
  { k: 'down', icon: 'down', label: 'site.ed.a.down' },
  { k: 'hide', icon: 'eyeoff', label: 'site.ed.a.hide' },
  { k: 'show', icon: 'eye', label: 'site.ed.a.show' },
  { k: 'copy', icon: 'copy', label: 'site.ed.a.copy' },
  { k: 'del', icon: 'trash', label: 'site.ed.a.del' },
];

export function SettingsPanel() {
  const ed = useEditor();
  const t = ed.t;
  const [layOpen, setLayOpen] = useState(false);
  const b = ed.block(ed.sel);
  if (!b) {
    return (
      <>
        <h3>{t('site.ed.s.title')}</h3>
        <p className="text-[12.5px] text-muted">{t('site.ed.s.pick')}</p>
      </>
    );
  }
  const name = blockName(t, b.k);
  const one = siteIsOne(b.k);
  return (
    <>
      <h3>
        <Icon name={BLOCK_ICONS[b.k]} />
        {name}
      </h3>
      <fieldset className="se-fs" disabled={ed.ro} key={b.id}>
        <div className="grid gap-3">
          <BlockFields b={b} />
        </div>
        {isFixedKind(b.k) ? null : (
          <>
            <LayoutDetails b={b} open={layOpen} onToggle={setLayOpen} />
            <div className="se-bacts flex">
              {ACTIONS.filter((a) => (b.hide ? a.k !== 'hide' : a.k !== 'show')).map((a) => (
                <button
                  key={a.k}
                  type="button"
                  className={buttonClass(a.k === 'del' ? 'ghost' : 'default', 'sm')}
                  data-se-act={a.k}
                  disabled={a.k === 'copy' && one}
                  title={a.k === 'copy' && one ? t('site.ed.one', { name }) : undefined}
                  onClick={() => ed.blockAct(b.id, a.k)}
                >
                  <Icon name={a.icon} size="sm" />
                  {t(a.label)}
                </button>
              ))}
            </div>
          </>
        )}
      </fieldset>
    </>
  );
}

export type { Translate };
