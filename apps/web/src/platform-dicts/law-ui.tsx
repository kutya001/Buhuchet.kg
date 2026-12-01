'use client';

import {
  LAW_LIMITS,
  lawCanMove,
  lawEditionDate,
  lawEditionText,
  lawHttps,
  lawLabel,
  lawLinkClean,
  lawLinkProblems,
  lawMarks,
  lawMove,
  type LawLinkDict,
  type LawLinkField,
  type LawLinkValue,
  type LawProblem,
  type UiTextKey,
} from '@buhuchet/domain';
import {
  AdminLawLinksSaved,
  type AdminLawAct,
  type AdminLawLink,
  type AdminLawLinks,
} from '@buhuchet/shared';
import {
  buttonClass,
  CHECKBOX_CLASS,
  Field,
  Icon,
  inputClass,
  linkButtonClass,
  Modal,
  Note,
  RecordChangedNotice,
  useToast,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { closeSlot, openSlot, type DialogSlot } from '../dialog-slot';
import { useErrorText, useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';
import { lawActsQuery, recordLawQuery, saveRecordLaw, useLawRefresh } from './law-data';

/*
 * Ссылки на закон в Админке (доработки 30.11.2026, ТЗ «Ссылки на закон у налогов и отчётов», блок 3;
 * прототип v181 admin/law-admin.js: lawBoxHtml, lawEditDlg; modules/law-links.js: lawHtml; план разработки
 * 01.12.2026, этап 1, П7). Ссылки меняются в своём окне поверх окна записи и сохраняются сразу: окно
 * записи их не перезаписывает.
 */

type Link = Pick<
  LawLinkValue,
  'act' | 'place' | 'edition' | 'url' | 'exact' | 'opensAt' | 'verify'
>;

/** Ссылка открывается в новой вкладке без адреса нашей страницы (прототип lawA). */
export function LawAnchor({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      className="text-link underline decoration-1 underline-offset-[3px]"
    >
      {children}
    </a>
  );
}

/** Подпись ссылки: «Налоговый кодекс, ст. 423 · ред. 06.08.2026». */
export const lawLinkLabel = (t: Translate, l: Link, acts: readonly AdminLawAct[]) =>
  lawLabel(l, acts.find((a) => a.key === l.act)?.shortName, (ed) => t('law.ed', { ed }));

/** Серые пометки ссылки словами: «адрес уточняется», «откроется: глава 25», «сверить». */
export const lawMarkTexts = (t: Translate, l: Link) =>
  lawMarks(l).map((m) =>
    m.kind === 'opens' ? t('law.mark.opens', { at: m.at }) : t(`law.mark.${m.kind}`),
  );

/**
 * Ссылки записи по одной в строке (прототип lawHtml): подпись — ссылкой, только если адрес https;
 * пометки — серым после точки.
 */
export function LawList({ links, acts }: { links: readonly Link[]; acts: readonly AdminLawAct[] }) {
  const t = useT();
  const shown = links.filter((l) => l.act || l.place);
  if (!shown.length) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]" data-law-list="">
      {shown.map((l, i) => {
        const url = lawHttps(l.url);
        const label = lawLinkLabel(t, l, acts);
        const marks = lawMarkTexts(t, l);
        return (
          <li key={i} className="flex items-start gap-1.5" data-law-link="">
            <Icon name="link" size="sm" className="mt-[3px] flex-none text-muted" />
            <span className="min-w-0">
              {url ? <LawAnchor href={url}>{label}</LawAnchor> : <span>{label}</span>}
              {marks.length ? <span className="text-faint"> · {marks.join(' · ')}</span> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Блок «Ссылки на закон» в окне записи справочника (прототип lawBoxHtml): ссылки записи и «Изменить
 * ссылки»; у новой записи — подсказка «добавляются после сохранения записи».
 */
export function LawBox({
  dict,
  code,
  name,
}: {
  dict: LawLinkDict;
  /** Код сохранённой записи; `null` — новая запись. */
  code: string | null;
  /** Название записи — подзаголовок окна ссылок. */
  name: string;
}) {
  const t = useT();
  const id = useId();
  const links = useQuery({ ...recordLawQuery(dict, code ?? ''), enabled: code !== null });
  const acts = useQuery({ ...lawActsQuery, enabled: code !== null });
  const dialog = useLawLinksDialog();
  return (
    <Field
      id={`${id}-law`}
      label={t('pdicts.law.box')}
      hint={code === null ? undefined : t('pdicts.law.box_hint')}
      full
    >
      {(c) =>
        code === null ? (
          <div id={c.id} className="text-[12px] text-muted" data-law-box="new">
            {t('pdicts.law.after_save')}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5" data-law-box={`${dict}|${code}`}>
            {links.data?.links.length ? (
              <LawList links={links.data.links} acts={acts.data?.items ?? []} />
            ) : (
              <span className="text-[13px] text-faint">
                {links.data ? t('pdicts.law.none') : '…'}
              </span>
            )}
            <div>
              <button
                {...c}
                type="button"
                className={buttonClass('default', 'sm')}
                onClick={() => dialog.open(dict, code, name)}
                data-law-edit=""
              >
                <Icon name="edit" size="sm" />
                {t('pdicts.law.edit')}
              </button>
            </div>
            {dialog.node}
          </div>
        )
      }
    </Field>
  );
}

/**
 * Окно «Ссылки на закон» записи по свежим ссылкам и актам (фокус сразу в первом поле, версии — те, что
 * видит окно): блок записи и кнопка «Ссылки на закон» окна налога (прототип taxViewDlg).
 */
export function useLawLinksDialog() {
  const t = useT();
  const client = useQueryClient();
  const toast = useToast();
  const [dlg, setDlg] = useState<DialogSlot<{
    dict: LawLinkDict;
    code: string;
    name: string;
    links: AdminLawLinks;
    acts: AdminLawAct[];
  }> | null>(null);
  const open = async (dict: LawLinkDict, code: string, name: string) => {
    const fresh = await Promise.all([
      client.fetchQuery({ ...recordLawQuery(dict, code), staleTime: 0 }),
      client.fetchQuery({ ...lawActsQuery, staleTime: 0 }),
    ]).catch(() => null);
    if (!fresh) return toast(t('err.unknown'), { bad: true });
    setDlg(openSlot({ dict, code, name, links: fresh[0], acts: fresh[1].items }));
  };
  const node = dlg ? (
    <LawLinksDialog
      key={`law-links-${dlg.n}`}
      open={dlg.open}
      onClose={() => setDlg(closeSlot)}
      dict={dlg.data.dict}
      code={dlg.data.code}
      name={dlg.data.links.name || dlg.data.name}
      initial={dlg.data.links.links}
      acts={dlg.data.acts}
    />
  ) : null;
  return {
    open: (dict: LawLinkDict, code: string, name: string) => void open(dict, code, name),
    node,
  };
}

/** Строка окна: редакция — как набрал администратор («ДД.ММ.ГГГГ»). */
interface Row {
  key: number;
  act: string;
  place: string;
  ed: string;
  url: string;
  /** «Куда откроется»: заполнено — ссылка не на саму статью. */
  opensAt: string;
  exact: boolean;
  verify: boolean;
}

type RowErrors = Partial<Record<LawLinkField, LawProblem>>;

let rowSeq = 0;
const rowOf = (l: AdminLawLink): Row => ({
  key: ++rowSeq,
  act: l.act,
  place: l.place,
  ed: lawEditionText(l.edition),
  url: l.url ?? '',
  opensAt: l.exact ? '' : l.opensAt,
  exact: l.exact,
  verify: l.verify,
});

const rowLink = (r: Row, edition: string | null = null): LawLinkValue => ({
  act: r.act,
  place: r.place,
  edition,
  url: r.url,
  exact: r.exact,
  opensAt: r.opensAt,
  verify: r.verify,
});

/** Строка → ссылка для сервера; редакция не дата — `undefined`. */
const valueOf = (r: Row): LawLinkValue | undefined => {
  const edition = lawEditionDate(r.ed);
  return edition === undefined ? undefined : lawLinkClean(rowLink(r, edition));
};

const errText = (t: Translate, p: LawProblem | undefined) =>
  p ? t(`pdicts.law.err.${p}` as UiTextKey) : undefined;

/**
 * Окно «Ссылки на закон» записи (прототип lawEditDlg): по ссылке — акт, место, редакция, куда откроется,
 * адрес, «Сверить», «Перевести на ред. …» (если у акта новая редакция) и «Удалить»; «Добавить ссылку» —
 * Налоговый кодекс с адресом его редакции. «Сохранить» отправляет набор целиком вместе с версиями,
 * которые окно загрузило: пока окно было открыто, ссылки изменил другой — «Запись изменена другим
 * пользователем» и «Перечитать».
 */
export function LawLinksDialog({
  open,
  onClose,
  dict,
  code,
  name,
  initial,
  acts,
}: {
  open: boolean;
  onClose: () => void;
  dict: LawLinkDict;
  code: string;
  name: string;
  initial: readonly AdminLawLink[];
  acts: readonly AdminLawAct[];
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const refresh = useLawRefresh();
  const id = useId();
  const [base, setBase] = useState(initial);
  const [actList, setActList] = useState(acts);
  const [rows, setRows] = useState<Row[]>(() => initial.map(rowOf));
  const [errors, setErrors] = useState<Record<number, RowErrors>>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [reloading, setReloading] = useState(false);
  const keys = useMemo(() => new Set(actList.map((a) => a.key)), [actList]);
  const actOf = (key: string) => actList.find((a) => a.key === key);

  const change = (key: number, patch: (r: Row) => Partial<Row>) => {
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch(r) } : r)));
    setDirty(true);
  };
  // Новый акт строки — его редакция и адрес; без «Куда откроется» — «начало акта» (прототип onchange).
  const pickAct = (key: number, actKey: string) =>
    change(key, (r) => {
      const a = actOf(actKey);
      if (!a) return { act: actKey };
      const url = lawHttps(a.url) ?? '';
      const start = url && !r.opensAt;
      return {
        act: actKey,
        ed: lawEditionText(a.edition),
        url,
        ...(start ? { exact: false, opensAt: t('law.start') } : {}),
      };
    });
  // «Куда откроется» стёрли — ссылка снова на саму статью (прототип read: `exact: at ? false : l.at ? true : …`).
  const setOpens = (key: number, v: string) =>
    change(key, (r) => ({
      opensAt: v,
      exact: v.trim() ? false : r.opensAt.trim() ? true : r.exact,
    }));
  const add = () => {
    const nk = actOf('nk') ?? actList[0];
    const url = lawHttps(nk?.url) ?? '';
    setRows((list) => [
      ...list,
      {
        key: ++rowSeq,
        act: nk?.key ?? '',
        place: '',
        ed: lawEditionText(nk?.edition),
        url,
        opensAt: url ? t('law.start') : '',
        exact: false,
        verify: false,
      },
    ]);
    setDirty(true);
  };
  const remove = (key: number) => {
    setRows((list) => list.filter((r) => r.key !== key));
    setErrors({});
    setDirty(true);
  };
  const move = (r: Row) => {
    const a = actOf(r.act);
    const value = valueOf(r);
    if (!a || !value) return;
    const moved = lawMove(value, a, t('law.start'));
    if (!moved) return;
    change(r.key, () => ({
      ed: lawEditionText(moved.edition),
      url: moved.url ?? '',
      exact: moved.exact,
      opensAt: moved.exact ? '' : moved.opensAt,
      verify: moved.verify,
    }));
  };

  const reload = async () => {
    setReloading(true);
    const fresh = await Promise.all([
      client.fetchQuery({ ...recordLawQuery(dict, code), staleTime: 0 }),
      client.fetchQuery({ ...lawActsQuery, staleTime: 0 }),
    ]).catch(() => null);
    setReloading(false);
    if (!fresh) return toast(t('err.unknown'), { bad: true });
    setBase(fresh[0].links);
    setActList(fresh[1].items);
    setRows(fresh[0].links.map(rowOf));
    setErrors({});
    setDirty(false);
    setChanged(false);
  };

  const save = async () => {
    const found: Record<number, RowErrors> = {};
    const values: LawLinkValue[] = [];
    for (const r of rows) {
      const value = valueOf(r);
      // Редакция не дата — остальные поля всё равно проверяются, как в прототипе (все ошибки сразу).
      const problems: RowErrors = value
        ? lawLinkProblems(value, keys)
        : {
            ...lawLinkProblems({ ...lawLinkClean(rowLink(r)), edition: null }, keys),
            edition: 'edition',
          };
      if (Object.keys(problems).length) found[r.key] = problems;
      if (value) values.push(value);
    }
    setErrors(found);
    if (Object.keys(found).length) return;
    if (values.length > LAW_LIMITS.links) {
      return toast(t('pdicts.law.err.links'), { bad: true, icon: 'alert' });
    }
    setBusy(true);
    const res = await saveRecordLaw(dict, code, {
      expect: base.map((l) => ({ id: l.id, version: l.version })),
      links: values,
    });
    setBusy(false);
    if (res.ok) {
      const saved = AdminLawLinksSaved.safeParse(res.data);
      refresh();
      onClose();
      return toast(
        t(saved.success && !saved.data.changed ? 'pdicts.law.same' : 'pdicts.law.links_saved'),
        { icon: 'check' },
      );
    }
    if (res.error.code === 'record_changed') return setChanged(true);
    const d = res.error.details as
      { index?: unknown; field?: unknown; problem?: unknown } | undefined;
    const row = typeof d?.index === 'number' ? rows[d.index] : undefined;
    if (res.error.code === 'law_invalid' && row && typeof d?.field === 'string') {
      return setErrors({ [row.key]: { [d.field as LawLinkField]: d.problem as LawProblem } });
    }
    toast(errorText(res.error), { bad: true, icon: 'alert' });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="form"
      size="mid"
      title={t('pdicts.law.box')}
      sub={name}
      dirty={dirty}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            className={buttonClass('cta')}
            disabled={busy || changed}
            onClick={() => void save()}
            data-law-save=""
          >
            {t('btn.save')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-law-dialog="">
        {changed ? (
          <RecordChangedNotice
            message={t('err.record_changed')}
            reloadLabel={t('form.reload')}
            onReload={() => void reload()}
            reloading={reloading}
          />
        ) : null}
        <Note icon="info">{t('pdicts.law.dlg_note')}</Note>
        {rows.length ? null : <p className="m-0 text-[13px] text-faint">{t('pdicts.law.empty')}</p>}
        {rows.map((r, i) => {
          const a = actOf(r.act);
          const old = lawCanMove(a) && r.ed !== lawEditionText(a?.edition);
          const e = errors[r.key] ?? {};
          const f = `${id}-${r.key}`;
          return (
            <section
              key={r.key}
              className="rounded-xl border border-line bg-raised px-4 py-3.5"
              data-law-row={i}
              aria-label={t('pdicts.law.n', { n: i + 1 })}
            >
              <div className="grid grid-cols-2 gap-x-3.5 gap-y-3 max-md:grid-cols-1">
                <Field
                  id={`${f}-act`}
                  label={t('pdicts.law.col.act')}
                  required
                  error={errText(t, e.act)}
                >
                  {(c) => (
                    <select
                      {...c}
                      value={r.act}
                      onChange={(ev) => pickAct(r.key, ev.target.value)}
                      className={inputClass()}
                      data-law-field="act"
                    >
                      <option value="">{t('pdicts.law.pick_act')}</option>
                      {actList.map((x) => (
                        <option key={x.key} value={x.key}>
                          {x.shortName}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <Field
                  id={`${f}-place`}
                  label={t('pdicts.law.col.place')}
                  required
                  error={errText(t, e.place)}
                >
                  {(c) => (
                    <input
                      {...c}
                      value={r.place}
                      onChange={(ev) => change(r.key, () => ({ place: ev.target.value }))}
                      placeholder={t('pdicts.law.ph.place')}
                      maxLength={LAW_LIMITS.place}
                      className={inputClass()}
                      data-law-field="place"
                    />
                  )}
                </Field>
                <Field
                  id={`${f}-ed`}
                  label={t('pdicts.law.col.edition')}
                  hint={
                    old
                      ? t('pdicts.law.hint.edition_old', { ed: lawEditionText(a?.edition) })
                      : t('pdicts.law.hint.edition')
                  }
                  error={errText(t, e.edition)}
                >
                  {(c) => (
                    <input
                      {...c}
                      value={r.ed}
                      onChange={(ev) => change(r.key, () => ({ ed: ev.target.value }))}
                      placeholder={t('pdicts.law.ph.edition')}
                      inputMode="numeric"
                      className={inputClass()}
                      data-law-field="edition"
                    />
                  )}
                </Field>
                <Field
                  id={`${f}-opens`}
                  label={t('pdicts.law.col.opens')}
                  hint={t('pdicts.law.hint.opens')}
                  error={errText(t, e.opensAt)}
                >
                  {(c) => (
                    <input
                      {...c}
                      value={r.opensAt}
                      onChange={(ev) => setOpens(r.key, ev.target.value)}
                      placeholder={t('pdicts.law.ph.opens')}
                      maxLength={LAW_LIMITS.opensAt}
                      className={inputClass()}
                      data-law-field="opens"
                    />
                  )}
                </Field>
                <Field
                  id={`${f}-url`}
                  label={t('pdicts.law.col.url')}
                  hint={t('pdicts.law.hint.url')}
                  error={errText(t, e.url)}
                  full
                >
                  {(c) => (
                    <input
                      {...c}
                      value={r.url}
                      onChange={(ev) => change(r.key, () => ({ url: ev.target.value }))}
                      placeholder={t('pdicts.law.ph.url')}
                      maxLength={LAW_LIMITS.url}
                      inputMode="url"
                      className={inputClass({ mono: true })}
                      data-law-field="url"
                    />
                  )}
                </Field>
                <label className="flex cursor-pointer items-center gap-2 text-[13px]">
                  <input
                    type="checkbox"
                    className={CHECKBOX_CLASS}
                    checked={r.verify}
                    onChange={(ev) => change(r.key, () => ({ verify: ev.target.checked }))}
                    data-law-field="verify"
                  />
                  <span className="grow">{t('pdicts.law.col.verify')}</span>
                </label>
                <div className="flex flex-wrap items-center justify-end gap-3">
                  {old ? (
                    <button
                      type="button"
                      className={linkButtonClass()}
                      onClick={() => move(r)}
                      data-law-move=""
                    >
                      {t('pdicts.law.move_one', { ed: lawEditionText(a?.edition) })}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={`${linkButtonClass()} inline-flex items-center gap-1 text-danger`}
                    onClick={() => remove(r.key)}
                    data-law-remove=""
                  >
                    <Icon name="trash" size="sm" />
                    {t('pdicts.law.remove')}
                  </button>
                </div>
              </div>
            </section>
          );
        })}
        <div>
          <button
            type="button"
            className={buttonClass('default', 'sm')}
            onClick={add}
            data-law-add=""
          >
            <Icon name="plus" size="sm" />
            {t('pdicts.law.add')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
