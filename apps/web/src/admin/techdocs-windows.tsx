'use client';

import {
  tdocFirstSentence,
  tdocFnKey,
  tdocModuleOf,
  type TdocModuleMode,
  type UiTextKey,
} from '@buhuchet/domain';
import type { AdminTdocModule, KbArticle, TechDbSchema } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  Hint,
  Icon,
  KeyValues,
  linkButtonClass,
  MiniTable,
  Modal,
  MONO_CLASS,
  Note,
  Pill,
  useToast,
  useWindow,
  type CardTab,
  type IconName,
  type KeyValueItem,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { buildStore } from '../dm/build-store';
import { KbArticleBody } from '../kb/kb-article';
import { useVideo } from '../kb/video/video-window';
import { usePreviewInfo } from '../kbadm/article-preview';
import { useArticleEditor } from '../kbadm/kbadm-arts';
import { useT } from '../l10n/provider';
import { APP_PATH, isModuleId, MODULES, tabHref } from '../shell/modules';
import { techDbQuery, techDocsStore, tdocModuleQuery } from './techdocs-data';
import { MethodBadge, MethodCard } from './techdocs-method';
import {
  schemaHash,
  tdocLines,
  tdocOwn,
  techDbIndex,
  type TdocMethodRef,
  type TechDbIndex,
} from './techdocs-model';
import './techdocs.css';

/*
 * Окна «Документации платформы» (доработки 29.11.2026, блоки 2–5; прототип v170 admin/techdocs-db.js
 * tdTblDlg, tdEnumDlg, tdFnDlg, tdModDlg, tdMethod): таблица, список значений, функция базы, модуль и
 * метод API. Окно одно: новое заменяет открытое (прототип: перед открытием закрываются окна `td`).
 * Открывают их списки вкладок, холст «Схема связей» (сообщения рамки), консоль «Витрины данных» и
 * сами окна; рисует первый смонтированный `TdocWindowsHost` (экран документации и консоль).
 */

export type TableTab = 'cols' | 'rel' | 'logic' | 'api';
export type ModuleTab = 'about' | 'screen' | 'learn' | 'tbl' | 'api';

export type TdocWindow =
  | { kind: 'table'; name: string; tab?: TableTab; col?: string }
  | { kind: 'enum'; name: string }
  | { kind: 'fn'; name: string }
  | { kind: 'module'; key: string }
  | { kind: 'method'; id: string };

interface Slot {
  n: number;
  open: boolean;
  win: TdocWindow;
}

let slot: Slot | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const hosts: symbol[] = [];
const emit = () => {
  for (const l of listeners) l();
};

export const tdocWindows = {
  get: () => slot,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
  open(win: TdocWindow) {
    seq += 1;
    slot = { n: seq, open: true, win };
    emit();
  },
  close() {
    if (!slot?.open) return;
    slot = { ...slot, open: false };
    emit();
  },
  /** Закрыть открытое окно (Esc из рамки схемы); false — окна нет. */
  closeTop(): boolean {
    if (!slot?.open) return false;
    tdocWindows.close();
    return true;
  },
  isOpen: () => slot?.open ?? false,
  claim(id: symbol) {
    if (!hosts.includes(id)) hosts.push(id);
    emit();
    return () => {
      const i = hosts.indexOf(id);
      if (i >= 0) hosts.splice(i, 1);
      emit();
    };
  },
  isHost: (id: symbol) => hosts[0] === id,
};

type Schema = TechDbSchema;
type Table = Schema['tables'][number];
type Index = TechDbIndex<Table, Schema['enums'][number]>;

interface Db {
  schema: Schema;
  methods: Readonly<Record<string, { m: string; p: string; s: string }>>;
  idx: Index;
}

function useDb(): { db: Db | null; failed: boolean } {
  const q = useQuery(techDbQuery);
  const db = useMemo(
    () =>
      q.data
        ? {
            schema: q.data.schema,
            methods: q.data.methods,
            idx: techDbIndex(q.data.schema, q.data.methods),
          }
        : null,
    [q.data],
  );
  return { db, failed: q.isError };
}

/** На холсте «Схема связей» с рамкой на экране — переход внутри неё, иначе — на вкладку. */
function useErdPlace() {
  const pathname = usePathname();
  return pathname === tabHref('tdocs', 'erd') && techDocsStore.hasFrame();
}

/**
 * «Показать на схеме связей» из окна (прототип tdGoErd): окно закрывается; с другой вкладки — переход
 * с заменой записи истории (`leave`: «Назад» не вернёт к закрытому окну).
 */
function useGoErd() {
  const router = useRouter();
  const here = useErdPlace();
  const { close, leave } = useWindow();
  return (hash: string) => {
    if (here) {
      close();
      techDocsStore.go(hash);
      return;
    }
    techDocsStore.go(hash);
    leave();
    router.replace(tabHref('tdocs', 'erd'));
  };
}

const FAINT = 'text-faint';
const H4 = 'm-0 mt-1.5 text-[13px] font-[650]';
const TB =
  'flex min-h-11 cursor-pointer items-center gap-[9px] rounded-lg border border-line bg-raised px-2.5 py-[7px] text-left text-ink hover:bg-row-hover';

/** Кнопка таблицы (прототип tdTblBtn2): название, код, открывает окно таблицы. */
export function TableButton({ name, ru, sub }: { name: string; ru: string; sub?: string }) {
  return (
    <button
      type="button"
      data-tdoc-tb={name}
      className={TB}
      onClick={() => tdocWindows.open({ kind: 'table', name })}
    >
      <Icon name="table" size="sm" />
      <span className="flex min-w-0 flex-col">
        <b className="text-[13px] font-semibold">{ru}</b>
        <span className={`${MONO_CLASS} ${FAINT} text-[11.5px] break-all`}>{sub ?? name}</span>
      </span>
    </button>
  );
}

const RW_TONE = { r: 'info', w: 'caution', rw: 'caution' } as const;

/** Методы API кнопками (прототип tdMthList): метод, адрес, «читает / меняет», описание. */
export function MethodList({
  items,
  methods,
}: {
  items: readonly TdocMethodRef[];
  methods: Db['methods'];
}) {
  const t = useT();
  return (
    <div className="flex flex-col" data-tdoc-methods="">
      {items.map(([id, rw]) => {
        const m = methods[id];
        if (!m) return null;
        return (
          <button
            key={id}
            type="button"
            data-tdoc-method={id}
            className="grid min-h-11 cursor-pointer grid-cols-[62px_minmax(0,1fr)_auto] items-baseline gap-x-2.5 gap-y-0.5 border-0 border-t border-line bg-transparent px-0.5 py-2 text-left text-ink hover:bg-row-hover max-md:grid-cols-[56px_minmax(0,1fr)]"
            onClick={() => tdocWindows.open({ kind: 'method', id })}
          >
            <MethodBadge method={m.m} />
            <span className={`${MONO_CLASS} break-all`}>{m.p}</span>
            <span className="max-md:col-start-2 max-md:justify-self-start">
              <Pill size="sm" tone={RW_TONE[rw]}>
                {t(`tdocs.rw.${rw}`)}
              </Pill>
            </span>
            <span className={`${FAINT} col-[2/4] text-[12.5px] max-md:col-start-2`}>{m.s}</span>
          </button>
        );
      })}
    </div>
  );
}

const statusPill = (t: ReturnType<typeof useT>, status: string) =>
  status === 'actual' ? (
    <Pill size="sm" tone="ok">
      {t('tdocs.st.actual')}
    </Pill>
  ) : (
    <Pill size="sm" tone="plain">
      {t('tdocs.st.planned')}
    </Pill>
  );

function windowTabs<K extends string>(
  t: ReturnType<typeof useT>,
  defs: readonly [K, UiTextKey, IconName, number?][],
): CardTab[] {
  return defs.map(([id, label, icon, n]) => ({
    id,
    label: t(label),
    icon,
    ...(n ? { count: { value: n } } : {}),
  }));
}

function DoneButton() {
  const t = useT();
  const { close } = useWindow();
  return (
    <button type="button" className={buttonClass('cta')} onClick={close}>
      {t('tdocs.done')}
    </button>
  );
}

/** «Собрать запрос» по таблице: окно закрывается, открывается сборщик (прототип `dmcBuild([n])`). */
function BuildButton({ name }: { name: string }) {
  const t = useT();
  const { close } = useWindow();
  return (
    <button
      type="button"
      data-tdoc-build=""
      className={buttonClass('default')}
      onClick={() => {
        close();
        buildStore.open([name]);
      }}
    >
      <Icon name="layers" size="sm" />
      {t('tdocs.build')}
    </button>
  );
}

function ErdButton({ name }: { name: string }) {
  const t = useT();
  const go = useGoErd();
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-2">
      <button
        type="button"
        data-tdoc-erd=""
        className={buttonClass('default', 'sm')}
        onClick={() => go(schemaHash.table(name))}
      >
        <Icon name="db" size="sm" />
        {t('tdocs.act.erd')}
      </button>
      <Hint>{t('tdocs.tw.erd.hint')}</Hint>
    </div>
  );
}

/* ───────────── Окно таблицы ───────────── */

function TableWindow({
  db,
  win,
  open,
}: {
  db: Db;
  win: Extract<TdocWindow, { kind: 'table' }>;
  open: boolean;
}) {
  const t = useT();
  const [tab, setTab] = useState<TableTab>(win.tab ?? 'cols');
  const table = db.idx.table.get(win.name)!;
  const inn = db.idx.inn.get(table.name) ?? [];
  const out = table.columns.filter((c) => c.fk);
  const apiList = db.idx.api.get(table.name) ?? [];
  const tabs = windowTabs<TableTab>(t, [
    ['cols', 'tdocs.tw.tab.cols', 'list', table.columns.length],
    ['rel', 'tdocs.tw.tab.rel', 'link', out.length + inn.length],
    ['logic', 'tdocs.tw.tab.logic', 'shield'],
    ['api', 'tdocs.tw.tab.api', 'code', apiList.length],
  ]);
  const own = tdocOwn(table);
  const info: KeyValueItem[] = [
    {
      id: 'grp',
      label: t('tdocs.tables.col.grp'),
      value: db.idx.group.get(table.group ?? '') ?? table.group ?? '—',
    },
    { id: 'st', label: t('tdocs.tables.col.st'), value: statusPill(t, table.status) },
    { id: 'own', label: t('tdocs.tables.col.own'), value: t(`tdocs.own.${own}`) },
    { id: 'n', label: t('tdocs.tw.n'), value: String(table.columns.length) },
  ];
  // Окно открыто с поля «Все поля»: строка поля подсвечена и прокручена к середине.
  useEffect(() => {
    if (!win.col || !open) return;
    const timer = setTimeout(() => {
      document
        .querySelector(`[data-tdoc-col="${CSS.escape(win.col!)}"]`)
        ?.scrollIntoView({ block: 'center' });
    }, 60);
    return () => clearTimeout(timer);
  }, [win.col, open]);

  const body = (() => {
    if (tab === 'cols') {
      return (
        <MiniTable
          label={t('tdocs.tw.tab.cols')}
          empty="—"
          columns={[
            { key: 'f', label: t('tdocs.fields.col.ru') },
            { key: 'type', label: t('tdocs.fields.col.type') },
            { key: 'key', label: t('tdocs.fields.col.key') },
            { key: 'req', label: t('tdocs.fields.col.req') },
            { key: 'desc', label: t('tdocs.tables.col.desc') },
          ]}
          rows={table.columns.map((c) => {
            const en = db.idx.enumOf.get(c.type);
            const fk = c.fk ? c.fk.split('.')[0]! : '';
            const hl = c.name === win.col;
            return {
              key: c.name,
              cells: {
                f: (
                  <span data-tdoc-col={c.name} data-hl={hl ? '' : undefined}>
                    <b className={hl ? 'rounded bg-warn-bg px-1' : undefined}>{c.ru}</b>
                    <span className={`${MONO_CLASS} ${FAINT} block text-[11.5px]`}>{c.name}</span>
                  </span>
                ),
                type: (
                  <>
                    {en ? (
                      <>
                        <button
                          type="button"
                          data-tdoc-enum={en.name}
                          title={t('tdocs.tw.enum.title')}
                          className={linkButtonClass()}
                          onClick={() => tdocWindows.open({ kind: 'enum', name: en.name })}
                        >
                          {t('tdocs.tw.enum', { name: en.ru })}
                        </button>
                        <span className={`${FAINT} block max-w-[280px] text-[11.5px]`}>
                          {en.values
                            .slice(0, 6)
                            .map((v) => v.ru)
                            .join(', ')}
                          {en.values.length > 6 ? ' …' : ''}
                        </span>
                      </>
                    ) : (
                      <span className={MONO_CLASS}>{c.type}</span>
                    )}
                    {c.default ? (
                      <span
                        className={`${MONO_CLASS} ${FAINT} block`}
                        title={t('tdocs.tw.default.title')}
                      >
                        = {c.default}
                      </span>
                    ) : null}
                  </>
                ),
                key: (
                  <span className="flex flex-wrap items-center gap-1">
                    {c.pk ? (
                      <Pill size="sm" tone="info">
                        PK
                      </Pill>
                    ) : null}
                    {fk ? (
                      <button
                        type="button"
                        data-tdoc-fk={fk}
                        className={linkButtonClass()}
                        onClick={() => tdocWindows.open({ kind: 'table', name: fk })}
                      >
                        → {db.idx.ru(fk)}
                      </button>
                    ) : null}
                    {c.unique ? (
                      <Pill size="sm" tone="plain">
                        UQ
                      </Pill>
                    ) : null}
                  </span>
                ),
                req: c.null ? (
                  <span className={FAINT}>{t('tdocs.fw.definer.no')}</span>
                ) : (
                  t('tdocs.yes')
                ),
                desc: (
                  <span className="block min-w-[220px]">
                    {c.desc ?? ''}
                    {c.status && c.status !== 'actual' && table.status === 'actual' ? (
                      <>
                        {' '}
                        <Pill size="sm" tone="plain">
                          {t('tdocs.st.planned')}
                        </Pill>
                      </>
                    ) : null}
                  </span>
                ),
              },
            };
          })}
        />
      );
    }
    if (tab === 'rel') {
      return (
        <>
          <div className="grid grid-cols-2 gap-3.5 max-md:grid-cols-1">
            <div className="flex min-w-0 flex-col gap-1.5">
              <h4 className={H4}>{t('tdocs.tw.out', { n: out.length })}</h4>
              {out.length ? (
                out.map((c) => {
                  const to = c.fk!.split('.')[0]!;
                  return (
                    <div key={c.name} className="mb-2 flex flex-col gap-[3px] text-[12.5px]">
                      <span className={FAINT}>
                        {c.ru} <span className={MONO_CLASS}>{c.name}</span> →
                      </span>
                      <TableButton name={to} ru={db.idx.ru(to)} />
                      {c.onDelete ? (
                        <span className={`${FAINT} text-[11.5px]`}>
                          {t('tdocs.tw.on_delete', { v: c.onDelete })}
                        </span>
                      ) : null}
                    </div>
                  );
                })
              ) : (
                <span className={FAINT}>—</span>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <h4 className={H4}>{t('tdocs.tw.in', { n: inn.length })}</h4>
              {inn.length ? (
                inn.map((x) => (
                  <div
                    key={`${x.t.name}.${x.c.name}`}
                    className="mb-2 flex flex-col gap-[3px] text-[12.5px]"
                  >
                    <span className={FAINT}>
                      {x.c.ru} <span className={MONO_CLASS}>{x.c.name}</span>{' '}
                      {t('tdocs.tw.in.word')}
                    </span>
                    <TableButton name={x.t.name} ru={x.t.ru} />
                  </div>
                ))
              ) : (
                <span className={FAINT}>—</span>
              )}
            </div>
          </div>
          <ErdButton name={table.name} />
        </>
      );
    }
    if (tab === 'logic') {
      const logic = tdocLines(table.logic);
      const uniques = tdocLines(table.uniques);
      const indexes = tdocLines(table.indexes);
      const mono = 'td-ul font-mono text-[12px] [overflow-wrap:anywhere]';
      return (
        <>
          <Box title={t('tdocs.tw.desc')}>
            <p className="m-0 leading-[1.6]">{table.desc || '—'}</p>
          </Box>
          {logic.length ? (
            <Box title={t('tdocs.tw.logic')}>
              <ul className="td-ul">
                {logic.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </Box>
          ) : null}
          <Box title={t('tdocs.tw.rls')}>
            <p className="m-0">
              {t(own === 'org' ? 'tdocs.tw.rls.org' : 'tdocs.tw.rls.platform')} {table.rls ?? ''}
            </p>
          </Box>
          {uniques.length ? (
            <Box title={t('tdocs.tw.uniques')}>
              <ul className={mono}>
                {uniques.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </Box>
          ) : null}
          {indexes.length ? (
            <Box title={t('tdocs.tw.indexes')}>
              <ul className={mono}>
                {indexes.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </Box>
          ) : null}
          <Box title={t('tdocs.tw.from')}>
            <ul className="td-ul">
              {table.migration ? (
                <li>
                  {t('tdocs.tw.from.mig')} <span className={MONO_CLASS}>{table.migration}</span>
                </li>
              ) : null}
              {table.issue ? <li>{t('tdocs.tw.from.issue', { v: table.issue })}</li> : null}
              {table.source ? <li>{t('tdocs.tw.from.source', { v: table.source })}</li> : null}
            </ul>
          </Box>
        </>
      );
    }
    return apiList.length ? (
      <>
        <p className="m-0 text-muted">{t('tdocs.tw.api.hint')}</p>
        <MethodList items={apiList} methods={db.methods} />
      </>
    ) : (
      <p className="m-0 text-muted">{t('tdocs.tw.api.none')}</p>
    );
  })();

  return (
    <Modal
      open={open}
      onClose={tdocWindows.close}
      kind="card"
      size="wide"
      label={table.ru}
      title={
        <>
          {table.ru}{' '}
          <span className={`${MONO_CLASS} ${FAINT} text-[16px] font-semibold break-all`}>
            {table.name}
          </span>
        </>
      }
      sub={tdocFirstSentence(table.desc)}
      tabs={{
        items: tabs,
        active: tab,
        onSelect: (next) => setTab(next as TableTab),
        label: t('tdocs.tw.tab.cols'),
      }}
      footer={
        <>
          <Hint>{t('tdocs.readonly')}</Hint>
          <div className="flex-1" />
          {table.status === 'actual' ? <BuildButton name={table.name} /> : null}
          <DoneButton />
        </>
      }
    >
      <div data-tdoc-table={table.name} className="flex min-w-0 flex-col gap-2.5">
        <KeyValues items={info} />
        <div data-tdoc-tab={tab} className="flex min-w-0 flex-col gap-2.5">
          {body}
        </div>
      </div>
    </Modal>
  );
}

/* ───────────── Окно списка значений ───────────── */

function EnumWindow({ db, name, open }: { db: Db; name: string; open: boolean }) {
  const t = useT();
  const e = db.idx.enumOf.get(name)!;
  const uses = db.idx.uses.get(name) ?? [];
  return (
    <Modal
      open={open}
      onClose={tdocWindows.close}
      kind="card"
      size="mid"
      label={e.ru}
      title={e.ru}
      sub={t('tdocs.ew.sub', { name: e.name })}
      footer={<DoneButton />}
    >
      <div data-tdoc-enum-window={e.name} className="flex min-w-0 flex-col gap-2.5">
        {e.desc ? <p className="m-0 leading-[1.6]">{e.desc}</p> : null}
        <MiniTable
          label={e.ru}
          empty="—"
          columns={[
            { key: 'v', label: t('tdocs.ew.col.v') },
            { key: 'code', label: t('tdocs.ew.col.code') },
            { key: 'desc', label: t('tdocs.ew.col.desc') },
          ]}
          rows={e.values.map((v) => ({
            key: v.v,
            cells: {
              v: <b>{v.ru}</b>,
              code: <span className={MONO_CLASS}>{v.v}</span>,
              desc: v.desc ?? '',
            },
          }))}
        />
        <h4 className={H4}>{t('tdocs.ew.use', { n: uses.length })}</h4>
        {uses.length ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-1.5">
            {uses.map((x) => (
              <TableButton
                key={`${x.t.name}.${x.c.name}`}
                name={x.t.name}
                ru={`${x.t.ru} → ${x.c.ru}`}
                sub={`${x.t.name}.${x.c.name}`}
              />
            ))}
          </div>
        ) : (
          <span className={FAINT}>{t('tdocs.ew.use.none')}</span>
        )}
      </div>
    </Modal>
  );
}

/* ───────────── Окно функции базы ───────────── */

function FnWindow({ db, fn, open }: { db: Db; fn: Schema['functions'][number]; open: boolean }) {
  const t = useT();
  const key = tdocFnKey(fn.name);
  const methods = db.idx.fnApi.get(key) ?? [];
  return (
    <Modal
      open={open}
      onClose={tdocWindows.close}
      kind="card"
      size="mid"
      label={fn.name}
      title={<span className={MONO_CLASS}>{fn.name}</span>}
      sub={fn.ru || t('tdocs.fw.sub')}
      footer={<DoneButton />}
    >
      <div data-tdoc-fn-window={key} className="flex min-w-0 flex-col gap-2.5">
        <KeyValues
          items={[
            {
              id: 'def',
              label: t('tdocs.fns.col.def'),
              value: t(fn.definer ? 'tdocs.fw.definer.yes' : 'tdocs.fw.definer.no'),
            },
            {
              id: 'mig',
              label: t('tdocs.tables.col.mig'),
              value: fn.migration || '—',
              mono: true,
            },
          ]}
        />
        {fn.desc ? <p className="m-0 leading-[1.6]">{fn.desc}</p> : null}
        <h4 className={H4}>{t('tdocs.fw.methods', { n: methods.length })}</h4>
        {methods.length ? (
          <MethodList items={methods} methods={db.methods} />
        ) : (
          <span className={FAINT}>{t('tdocs.fw.methods.none')}</span>
        )}
      </div>
    </Modal>
  );
}

/* ───────────── Окно модуля ───────────── */

/** «Перейти в модуль» Админки: окно закрывается переходом. */
function GoModuleButton({ id }: { id: string }) {
  const t = useT();
  const router = useRouter();
  const { leave } = useWindow();
  return (
    <button
      type="button"
      data-tdoc-mod-go=""
      className={buttonClass('default')}
      onClick={() => {
        leave();
        router.replace(`${APP_PATH}/${id}`);
      }}
    >
      <Icon name="right" size="sm" />
      {t('tdocs.mods.act.go')}
    </button>
  );
}

/** Описание экрана модуля (`kbUi`) тем же блоком, что в статье «Базы знаний» (прототип kbScreenHtml). */
const screenArticle = (id: string, screen: NonNullable<AdminTdocModule['screen']>): KbArticle => ({
  id: `tdoc-${id}`,
  section: '',
  title: '',
  module: id,
  read: false,
  blocks: [{ type: 'screen', module: id }],
  screens: { [id]: screen },
  learn: {},
});

function ModuleLearn({ m }: { m: AdminTdocModule }) {
  const t = useT();
  const { open } = useVideo();
  return (
    <>
      <h4 className={H4}>{t('tdocs.mods.steps', { n: m.steps.length })}</h4>
      {m.steps.length ? (
        <ol className="td-ul">
          {m.steps.map((s, i) => (
            <li key={i}>
              <b>{s.title}</b>{' '}
              <Pill size="sm" tone={s.look ? 'info' : 'plain'}>
                {t(s.look ? 'tdocs.mods.step.look' : 'tdocs.mods.step.do')}
              </Pill>
              {s.perm ? (
                <span className={FAINT}> {t('tdocs.mods.step.perm', { perm: s.perm })}</span>
              ) : null}
              {s.why ? <span className={`${FAINT} block`}>{s.why}</span> : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="m-0 text-muted">{t('tdocs.mods.steps.none')}</p>
      )}
      <h4 className={H4}>{t('tdocs.mods.videos', { n: m.videos.length })}</h4>
      {m.videos.length ? (
        <div className="flex flex-col gap-1.5">
          {m.videos.map((v) => (
            <div key={v.id} className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-tdoc-video={v.id}
                className={buttonClass('default', 'sm')}
                onClick={() => open(v.id)}
              >
                <Icon name="play" size="sm" />
                {v.title}
              </button>
              <Pill size="sm" tone={v.published ? 'ok' : 'plain'}>
                {t(v.published ? 'video.col.published' : 'video.draft')}
              </Pill>
            </div>
          ))}
        </div>
      ) : (
        <p className="m-0 text-muted">{t('tdocs.mods.videos.none')}</p>
      )}
      <Hint>{t('tdocs.mods.learn.hint')}</Hint>
    </>
  );
}

function ModuleWindow({ db, mkey, open }: { db: Db; mkey: string; open: boolean }) {
  const t = useT();
  const client = useQueryClient();
  const info = usePreviewInfo();
  const def = tdocModuleOf(mkey)!;
  const q = useQuery(tdocModuleQuery(mkey));
  const editor = useArticleEditor(() => {
    void client.invalidateQueries({ queryKey: tdocModuleQuery(mkey).queryKey });
  });
  const [tab, setTab] = useState<ModuleTab>('about');
  const m = q.data;
  const icon: IconName = isModuleId(def.id) ? MODULES[def.id].icon : 'right';
  const tabs = windowTabs<ModuleTab>(t, [
    ['about', 'tdocs.mods.tab.about', 'book'],
    ['screen', 'tdocs.mods.tab.screen', 'layers', def.tabs],
    ['learn', 'tdocs.mods.tab.learn', 'grad', m ? m.steps.length + m.videos.length : 0],
    ['tbl', 'tdocs.mods.tab.tbl', 'db', m?.tables.length ?? 0],
    ['api', 'tdocs.mods.tab.api', 'code', m?.methods.length ?? 0],
  ]);
  const mode: TdocModuleMode = def.mode;
  const kv: KeyValueItem[] = m
    ? [
        { id: 'mode', label: t('tdocs.mods.col.mode'), value: t(`tdocs.mods.mode.${mode}`) },
        { id: 'perm', label: t('tdocs.mods.col.perm'), value: m.perm },
        ...(m.feat ? [{ id: 'feat', label: t('tdocs.mods.col.feat'), value: m.feat }] : []),
        { id: 'tz', label: t('tdocs.mods.col.tz'), value: m.tz || '—' },
      ]
    : [];
  const body = (): ReactNode => {
    if (!m) return null;
    if (tab === 'about') {
      return m.article ? (
        <KbArticleBody article={m.article} info={info} />
      ) : (
        <>
          <p className="m-0 leading-[1.6]">{t(def.desc)}</p>
          <Note tone="beta" icon="alert">
            {t('tdocs.mods.no_art')}
          </Note>
        </>
      );
    }
    if (tab === 'screen') {
      return m.screen ? (
        <KbArticleBody article={screenArticle(m.id, m.screen)} info={info} />
      ) : (
        <p className="m-0 text-muted">{t('tdocs.mods.no_screen')}</p>
      );
    }
    if (tab === 'learn') return <ModuleLearn m={m} />;
    if (tab === 'tbl') {
      return m.tables.length ? (
        <>
          <p className="m-0 text-muted">{t('tdocs.mods.tbl.hint')}</p>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-1.5">
            {m.tables.map((x) => (
              <TableButton key={x.name} name={x.name} ru={x.ru} />
            ))}
          </div>
        </>
      ) : (
        <p className="m-0 text-muted">{t('tdocs.mods.tbl.none')}</p>
      );
    }
    return m.methods.length ? (
      <MethodList items={m.methods} methods={db.methods} />
    ) : (
      <p className="m-0 text-muted">{t('tdocs.mods.api.none')}</p>
    );
  };
  return (
    <>
      <Modal
        open={open}
        onClose={tdocWindows.close}
        kind="card"
        size="wide"
        label={t(def.title)}
        title={
          <span className="inline-flex items-center gap-2">
            <Icon name={icon} />
            {t(def.title)}
          </span>
        }
        sub={t(def.desc)}
        tabs={{
          items: tabs,
          active: tab,
          onSelect: (next) => setTab(next as ModuleTab),
          label: t('tdocs.mods.tab.about'),
        }}
        footer={
          <>
            {m?.article ? (
              <button
                type="button"
                data-tdoc-mod-edit=""
                className={buttonClass('ghost')}
                onClick={() => editor.edit(m.article!.id)}
              >
                <Icon name="edit" size="sm" />
                {t('tdocs.about.edit')}
              </button>
            ) : null}
            <div className="flex-1" />
            {mode === 'adm' && isModuleId(def.id) ? <GoModuleButton id={def.id} /> : null}
            <DoneButton />
          </>
        }
      >
        <div data-tdoc-module={mkey} className="flex min-w-0 flex-col gap-2.5">
          {q.isError ? <Note tone="bad">{t('tdocs.load_error')}</Note> : null}
          {m ? <KeyValues items={kv} /> : null}
          <div data-tdoc-tab={tab} className="flex min-w-0 flex-col gap-2.5">
            {body()}
          </div>
        </div>
      </Modal>
      {editor.node}
    </>
  );
}

/* ───────────── Хост окон ───────────── */

/** Что открыть и есть ли оно в описании базы: нет — уведомление, окна нет. */
function missingText(db: Db, win: TdocWindow): UiTextKey | null {
  if (win.kind === 'table') return db.idx.table.has(win.name) ? null : 'tdocs.tw.missing';
  if (win.kind === 'enum') return db.idx.enumOf.has(win.name) ? null : 'tdocs.ew.missing';
  if (win.kind === 'fn') {
    const k = tdocFnKey(win.name);
    return db.schema.functions.some((f) => tdocFnKey(f.name) === k) ? null : 'tdocs.fw.missing';
  }
  if (win.kind === 'module') return tdocModuleOf(win.key) ? null : 'tdocs.load_error';
  return null;
}

/**
 * Окна документации в разметке экрана: экран «Документации платформы» и консоль «Витрины данных».
 * Рисует только первый смонтированный хост.
 */
export function TdocWindowsHost() {
  const id = useMemo(() => Symbol('tdoc-windows'), []);
  useEffect(() => tdocWindows.claim(id), [id]);
  const host = useSyncExternalStore(
    tdocWindows.subscribe,
    () => tdocWindows.isHost(id),
    () => false,
  );
  const s = useSyncExternalStore(tdocWindows.subscribe, tdocWindows.get, () => null);
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const erd = useErdPlace();
  const needsDb = !!s && s.win.kind !== 'method';
  const { db, failed } = useDb();
  const missing = host && s?.open && db ? missingText(db, s.win) : null;
  useEffect(() => {
    if (!missing) return;
    toast(t(missing), { icon: 'alert', bad: true });
    tdocWindows.close();
  }, [missing, t, toast]);
  useEffect(() => {
    if (!host || !s?.open || !needsDb || !failed) return;
    toast(t('tdocs.load_error'), { icon: 'alert', bad: true });
    tdocWindows.close();
  }, [host, s, needsDb, failed, t, toast]);
  if (!host || !s) return null;
  const key = `tdw-${s.n}`;
  const w = s.win;
  if (w.kind === 'method') {
    return (
      <MethodCard
        key={key}
        id={w.id}
        open={s.open}
        onClose={tdocWindows.close}
        leaves={!erd}
        onGo={(hash) => {
          techDocsStore.go(hash);
          if (!erd) router.replace(tabHref('tdocs', 'erd'));
        }}
        onTable={(name) => tdocWindows.open({ kind: 'table', name })}
        onFn={(name) => tdocWindows.open({ kind: 'fn', name })}
      />
    );
  }
  if (!db || missingText(db, w)) return null;
  if (w.kind === 'table') return <TableWindow key={key} db={db} win={w} open={s.open} />;
  if (w.kind === 'enum') return <EnumWindow key={key} db={db} name={w.name} open={s.open} />;
  if (w.kind === 'fn') {
    const k = tdocFnKey(w.name);
    const fn = db.schema.functions.find((f) => tdocFnKey(f.name) === k)!;
    return <FnWindow key={key} db={db} fn={fn} open={s.open} />;
  }
  return <ModuleWindow key={key} db={db} mkey={w.key} open={s.open} />;
}
