'use client';

import {
  formatDateRu,
  formatMomentRu,
  SITE_PHOTO_SOURCE_MB,
  SITE_PHOTOS_MAX,
  SITE_ROW_MAX,
  siteAddBlock,
  siteBlockAction,
  siteIsOne,
  siteSame,
  type SiteBlockKind,
  type SiteDropZone,
} from '@buhuchet/domain';
import type { SiteSnapshot, SiteState } from '@buhuchet/shared';
import {
  ActionMenu,
  buttonClass,
  ConfirmDialog,
  Icon,
  Note,
  Pill,
  PHONE_QUERY,
  Segments,
  useMediaQuery,
  useToast,
  type ActionEntry,
  type MenuPlace,
} from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, callApi } from '../../api-client';
import { useErrorText, useT } from '../../l10n/provider';
import { orgLogoQuery } from '../../org/org-data';
import type { SiteRenderOrg } from '../render';
import { BlockList } from './block-list';
import { Canvas } from './canvas';
import {
  HistoryDialog,
  IconDialog,
  MapDialog,
  PublishDialog,
  ReadyDialog,
  SettingsDialog,
  siteLink,
  TeamDialog,
  TemplateDialog,
  ThemeDialog,
} from './dialogs';
import { EditorContext, useEditor, type EditorApi, type EditorDialog } from './editor-context';
import { blockName, isFixedKind, newSiteId, setPath, snapOf } from './model';
import { photoFileProblem, PhotoCropDialog, PhotoShelfDialog } from './photos';
import { SettingsPanel } from './settings-panel';
import { useSiteEditor } from './use-site-editor';
import '../site.css';

/*
 * «Моя организация» → «Сайт» (доработки 20.12.2026, сайт П3–П6; прототип v212–v214 site-editor.js `renderSite`,
 * `seBind`, `seBlockMenu`, `seBlockAct`, `seAddBlock`): слева блоки, в середине страница, как её увидит посетитель
 * (тексты правятся прямо на ней), справа настройки выбранного блока; на телефоне — по очереди. Правки сами
 * сохраняются в черновик, посетители видят их после «Опубликовать».
 */

type Mob = 'list' | 'page' | 'set';
type AddResult = ReturnType<typeof siteAddBlock>;
type Snap = Parameters<typeof siteBlockAction>[0];

const asSnap = (d: SiteSnapshot) => d as unknown as Snap;
const fromSnap = (s: Snap) => s as unknown as SiteSnapshot;

export function SiteEditorTab() {
  const t = useT();
  const editor = useSiteEditor();
  if (editor.failed) {
    return (
      <Note tone="bad" icon="alert">
        {editor.failed}
      </Note>
    );
  }
  if (!editor.state || !editor.draft) {
    return <p className="py-10 text-center text-[13px] text-muted">{t('site.ed.loading')}</p>;
  }
  return <Editor editor={editor} state={editor.state} snap={editor.draft} />;
}

function Editor({
  editor,
  state,
  snap,
}: {
  editor: ReturnType<typeof useSiteEditor>;
  state: SiteState;
  snap: SiteSnapshot;
}) {
  const t = useT();
  const toastApi = useToast();
  const errorText = useErrorText();
  const mobile = useMediaQuery(PHONE_QUERY);
  const ro = editor.ro;
  const [selRaw, setSel] = useState<string | null>(null);
  // Выбранный блок пропал (удалён, «Шаг назад») — ничего не выбрано.
  const sel = selRaw && snap.blocks.some((b) => b.id === selRaw) ? selRaw : null;
  const [mob, setMob] = useState<Mob>('page');
  // Первый вход — окно выбора шаблона (прототип `s.seen`).
  const [stack, setStack] = useState<EditorDialog[]>(() =>
    state.first && !editor.ro ? [{ k: 'tpl', first: true }] : [],
  );
  // «Первый вход» может прийти и после открытия редактора (ответ первого запроса позже второго).
  const [tplAsked, setTplAsked] = useState(state.first);
  if (state.first && !tplAsked) {
    setTplAsked(true);
    // Окно выбора шаблона — одно: второй признак «первый вход» его не повторяет.
    if (!editor.ro)
      setStack((s) => (s.some((d) => d.k === 'tpl') ? s : [{ k: 'tpl', first: true }, ...s]));
  }
  const [palette, setPalette] = useState(false);
  const [menu, setMenu] = useState<{ id: string; place: MenuPlace } | null>(null);
  const [more, setMore] = useState<HTMLElement | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadDone = useRef<((id: string) => void) | undefined>(undefined);
  const logo = useQuery({ ...orgLogoQuery, enabled: !!state.org.logo });
  const toast = useCallback(
    (message: string, bad = false) => toastApi(message, bad ? { bad: true } : undefined),
    [toastApi],
  );

  const org: SiteRenderOrg = useMemo(
    () => ({
      name: state.org.name,
      head: state.org.head,
      phone: state.org.phone,
      email: state.org.email,
      address: state.org.address,
      cppage: state.org.cppage,
      logo: state.org.logo ? (logo.data?.url ?? null) : null,
    }),
    [state.org, logo.data],
  );

  const open = useCallback((d: EditorDialog) => setStack((s) => [...s, d]), []);
  const closeAt = useCallback((i: number) => setStack((s) => s.slice(0, i)), []);
  const close = useCallback(() => setStack((s) => s.slice(0, -1)), []);

  const pick = useCallback(
    (id: string | null, scroll = false) => {
      setSel(id);
      if (!id || !scroll) return;
      if (mobile) {
        setMob('set');
        return;
      }
      const el = canvasRef.current?.querySelector(`#sb-${CSS.escape(id)}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    },
    [mobile],
  );

  const { change } = editor;
  const setField = useCallback(
    (blockId: string, path: string, v: unknown, key?: string) =>
      change(
        (d) => {
          const b = d.blocks.find((x) => x.id === blockId);
          if (b) setPath(b as unknown as Record<string, unknown>, path, v);
        },
        key ?? `f:${blockId}:${path}`,
      ),
    [change],
  );

  const addBlock = useCallback(
    (k: SiteBlockKind, place: { at?: number; tid?: string; zone?: SiteDropZone } = {}) => {
      const name = blockName(t, k);
      const box: { r?: AddResult } = {};
      change((d) => {
        const r = siteAddBlock(
          asSnap(d),
          k,
          { name: state.org.name, head: state.org.head },
          () => newSiteId('b'),
          { ...place, after: sel },
        );
        box.r = r;
        return 'snap' in r ? fromSnap(r.snap) : d;
      }, 'add');
      const r = box.r;
      if (!r) return;
      if ('rowFull' in r) {
        toast(t('site.ed.row_full', { n: SITE_ROW_MAX }), true);
        return;
      }
      if ('exists' in r) {
        if (r.hidden) {
          change((d) => {
            const b = d.blocks.find((x) => x.id === r.exists);
            if (b) b.hide = false;
          }, 'hide');
          setSel(r.exists);
          toast(t('site.ed.shown_again', { name }));
        } else {
          pick(r.exists, true);
          toast(t('site.ed.picked', { name }));
        }
        return;
      }
      setSel(r.id);
      toast(t('site.ed.added', { name }));
    },
    [change, pick, sel, state.org.name, state.org.head, t, toast],
  );

  const blockAct = useCallback(
    (id: string, action: 'up' | 'down' | 'hide' | 'show' | 'copy' | 'del') => {
      const b = snap.blocks.find((x) => x.id === id);
      if (!b || isFixedKind(b.k)) return;
      if (action === 'del') {
        open({ k: 'del', block: id });
        return;
      }
      const box: { sel?: string | null; none?: boolean } = {};
      change(
        (d) => {
          const r = siteBlockAction(asSnap(d), id, action, () => newSiteId('b'));
          if (!r) {
            box.none = true;
            return d;
          }
          box.sel = r.sel;
          return fromSnap(r.snap);
        },
        action === 'up' || action === 'down' ? 'mv' : action === 'show' ? 'hide' : action,
      );
      if (box.none && action === 'copy') {
        toast(t('site.ed.one', { name: blockName(t, b.k) }), true);
        return;
      }
      if (box.sel !== undefined) setSel(box.sel);
    },
    [change, open, snap, t, toast],
  );

  const upload = useCallback(
    (done?: (id: string) => void) => {
      if (state.photos.length >= SITE_PHOTOS_MAX) {
        toast(t('site.ed.p.max', { n: SITE_PHOTOS_MAX }), true);
        return;
      }
      uploadDone.current = done;
      fileRef.current?.click();
    },
    [state.photos.length, t, toast],
  );

  const onFile = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const problem = await photoFileProblem(file);
    if (problem === 'big') {
      toast(t('site.ed.p.big', { n: SITE_PHOTO_SOURCE_MB }), true);
      return;
    }
    if (problem === 'type') {
      toast(t('site.ed.p.type'), true);
      return;
    }
    open({ k: 'crop', file, done: uploadDone.current });
    uploadDone.current = undefined;
  };

  const photos = state.photos;
  const photo = useCallback(
    (id: string | null | undefined) => {
      const p = id ? photos.find((x) => x.id === id) : undefined;
      return p ? { url: `/api/org/site/photos/${p.id}`, shape: p.shape } : null;
    },
    [photos],
  );

  const { patchState, setVersion, flush, reload, version } = editor;
  const api_: EditorApi = {
    t,
    state,
    snap,
    ro,
    mobile,
    org,
    change,
    setField,
    sel,
    pick,
    open,
    close,
    photo,
    addBlock,
    blockAct,
    palette,
    setPalette,
    upload,
    menu: (id, place) => {
      if (!ro && snap.blocks.some((b) => b.id === id)) setMenu({ id, place });
    },
    block: (id) => (id ? (snap.blocks.find((b) => b.id === id) ?? null) : null),
    toast,
    flush,
    addPhoto: (p) => patchState((s) => ({ ...s, photos: [...s.photos, p] })),
    dropPhoto: (id) => patchState((s) => ({ ...s, photos: s.photos.filter((x) => x.id !== id) })),
    version,
    reload,
    saved: (v, patch) => {
      setVersion(v);
      patchState((s) => ({ ...s, ...patch, version: v }));
    },
  };

  const review = async () => {
    if (!(await flush())) return;
    const res = await callApi(() =>
      api.api.org.site.review.$post({ json: { version: version() } }),
    );
    if (!res.ok) {
      toast(errorText(res.error), true);
      return;
    }
    await reload({ keepDraft: true });
    toast(t('site.ed.n.review_done'));
  };

  const published = state.published;
  const changed = !published || !siteSame(snap, published);
  const off = state.visibility === 'off';
  const visible = state.visibility === 'ok' || state.visibility === 'noforms';
  const link = siteLink(state.org.slug);
  const formsBlocks = snap.blocks.some((b) => (b.k === 'write' || b.k === 'cab') && !b.hide);

  const pill = off ? (
    <Pill tone="bad">{t('site.ed.st.off')}</Pill>
  ) : !published ? (
    <Pill tone="plain">{t('site.ed.st.draft')}</Pill>
  ) : changed ? (
    <Pill tone="caution">{t('site.ed.st.changed')}</Pill>
  ) : (
    <Pill tone="ok">{t('site.ed.st.pub')}</Pill>
  );

  const notes: ReactNode[] = [];
  if (off) {
    notes.push(
      <Note key="off" tone="bad" icon="ban">
        <span className="flex flex-wrap items-center gap-2">
          <span className="grow">
            <b>{t('site.ed.n.off', { why: state.offReason ?? '' })}</b>
            <br />
            {state.reviewAt
              ? t('site.ed.n.review_sent', { at: formatMomentRu(new Date(state.reviewAt)) })
              : t('site.ed.n.review_ask')}
          </span>
          {state.reviewAt || ro ? null : (
            <button
              type="button"
              className={buttonClass('default', 'sm')}
              onClick={() => void review()}
            >
              <Icon name="send" size="sm" />
              {t('site.ed.n.review')}
            </button>
          )}
        </span>
      </Note>,
    );
  }
  if (state.lockedBy) {
    notes.push(
      <Note key="lock" tone="warn" icon="lock">
        {t('site.ed.n.locked', { name: state.lockedBy })}
      </Note>,
    );
  }
  if (state.visibility === 'noforms' && state.till) {
    notes.push(
      <Note key="sub30" tone="warn" icon="clock">
        {t('site.ed.n.sub30', { till: formatDateRu(state.till) })}
      </Note>,
    );
  }
  if (state.visibility === 'hidden') {
    notes.push(
      <Note key="sub" tone="bad" icon="lock">
        {t('site.ed.n.sub')}
      </Note>,
    );
  }
  if (state.writesOff) {
    notes.push(
      <Note key="wroff" tone="warn" icon="ban">
        {t('site.ed.n.wroff')}
      </Note>,
    );
  }
  // ОТКЛОНЕНИЕ: docs/deviations.md#О-213 — обращения с сайта приходят во втором этапе.
  if (formsBlocks && !state.writesOff) {
    notes.push(
      <Note key="stage" tone="info" icon="info">
        {t('site.ed.n.stage')}
      </Note>,
    );
  }

  const revertReason = !published ? t('site.ed.m.revert_nopub') : t('site.ed.m.revert_none');
  const moreItems: ActionEntry[] = [
    {
      id: 'photos',
      label: t('site.ed.m.photos'),
      icon: 'image',
      sub: t('site.ed.m.photos_d'),
      run: () => open({ k: 'shelf' }),
    },
    {
      id: 'settings',
      label: t('site.ed.m.settings'),
      icon: 'gauge',
      sub: t('site.ed.m.settings_d'),
      run: () => open({ k: 'settings' }),
    },
    {
      id: 'history',
      label: t('site.ed.m.history'),
      icon: 'history',
      sub: t('site.ed.m.history_d'),
      run: () => open({ k: 'history' }),
    },
    ...(ro
      ? []
      : ([
          { id: 'sep', separator: true },
          {
            id: 'revert',
            label: t('site.ed.m.revert'),
            icon: 'x',
            danger: true,
            disabled: !(published && changed),
            reason: revertReason,
            sub: t('site.ed.m.revert_d'),
            run: () => open({ k: 'revert' }),
          },
        ] satisfies ActionEntry[])),
  ];

  return (
    <EditorContext.Provider value={api_}>
      <div className={`se se-m-${mob}`}>
        {notes}
        <div className="se-bar">
          {pill}
          <span className="se-url font-mono">
            <Icon name="globe" size="sm" />
            {link.shown}
          </span>
          <span className="grow" />
          {ro ? null : (
            <button
              type="button"
              className={`btn ${buttonClass('ghost', 'sm')}`}
              disabled={!editor.canUndo}
              title={t('site.ed.undo')}
              onClick={() => {
                if (editor.undo()) toast(t('site.ed.undone'));
              }}
            >
              <Icon name="refresh" size="sm" />
              <span>{t('site.ed.undo')}</span>
            </button>
          )}
          <button
            type="button"
            className={`btn ${buttonClass('default', 'sm')}`}
            disabled={ro}
            title={t('site.ed.theme_tip')}
            data-se-theme=""
            onClick={() => open({ k: 'theme' })}
          >
            <Icon name="sliders" size="sm" />
            <span>{t('site.ed.theme')}</span>
          </button>
          <button
            type="button"
            className={`btn ${buttonClass('default', 'sm')}`}
            aria-label={t('site.ed.more_label')}
            aria-haspopup="menu"
            onClick={(e) => setMore(e.currentTarget)}
          >
            <Icon name="more" size="sm" />
            <span>{t('site.ed.more')}</span>
          </button>
          {visible ? (
            <a
              className={`btn ${buttonClass('default', 'sm')}`}
              href={link.href}
              target="_blank"
              rel="noopener"
            >
              <Icon name="eye" size="sm" />
              <span>{t('site.ed.open')}</span>
            </a>
          ) : null}
          {ro ? null : (
            <button
              type="button"
              className={`btn cta ${buttonClass('cta', 'sm')}`}
              disabled={off}
              title={off ? t('site.ed.publish_off') : undefined}
              onClick={() => open({ k: 'publish' })}
            >
              <Icon name="globe" size="sm" />
              {published ? t('site.ed.publish_ch') : t('site.ed.publish')}
            </button>
          )}
        </div>
        {mobile ? (
          <div className="se-mseg">
            <Segments<Mob>
              label={t('site.ed.seg')}
              size="sm"
              options={[
                { value: 'list', label: t('site.ed.seg.list') },
                { value: 'page', label: t('site.ed.seg.page') },
                { value: 'set', label: t('site.ed.seg.set') },
              ]}
              value={mob}
              onChange={setMob}
            />
          </div>
        ) : null}
        <div className="se-3">
          <section data-box className="se-list rounded-xl border border-line bg-raised px-4 py-3.5">
            <BlockList listRef={listRef} canvasRef={canvasRef} />
          </section>
          <Canvas canvasRef={canvasRef} listRef={listRef} />
          <section data-box className="se-set rounded-xl border border-line bg-raised px-4 py-3.5">
            <SettingsPanel />
          </section>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => void onFile(e.currentTarget)}
        />
      </div>
      {more ? (
        <ActionMenu
          items={moreItems}
          place={{ anchor: more }}
          label={t('site.ed.more_label')}
          onClose={() => setMore(null)}
        />
      ) : null}
      {menu ? <BlockMenu id={menu.id} place={menu.place} onClose={() => setMenu(null)} /> : null}
      {stack.map((d, i) => (
        <DialogOf key={`${i}:${d.k}`} d={d} onClose={() => closeAt(i)} />
      ))}
    </EditorContext.Provider>
  );
}

/** Меню действий блока (`seBlockMenu`): шапка и подвал — только «Настроить». */
function BlockMenu({ id, place, onClose }: { id: string; place: MenuPlace; onClose: () => void }) {
  const ed = useEditor();
  const t = ed.t;
  const b = ed.block(id);
  if (!b) return null;
  const name = blockName(t, b.k);
  const set: ActionEntry = {
    id: 'set',
    label: t(isFixedKind(b.k) ? 'site.ed.a.set_fixed' : 'site.ed.a.set'),
    icon: 'sliders',
    run: () => ed.pick(b.id, true),
  };
  const i = ed.snap.blocks.findIndex((x) => x.id === b.id);
  const one = siteIsOne(b.k);
  const act = (a: Parameters<EditorApi['blockAct']>[1]) => () => ed.blockAct(b.id, a);
  const items: ActionEntry[] = isFixedKind(b.k)
    ? [set]
    : [
        set,
        { id: 's1', separator: true },
        b.hide
          ? {
              id: 'show',
              label: t('site.ed.a.show'),
              icon: 'eye',
              sub: t('site.ed.a.show_d'),
              run: act('show'),
            }
          : {
              id: 'hide',
              label: t('site.ed.a.hide'),
              icon: 'eyeoff',
              sub: t('site.ed.a.hide_d'),
              run: act('hide'),
            },
        { id: 'up', label: t('site.ed.a.up'), icon: 'up', disabled: i <= 1, run: act('up') },
        {
          id: 'down',
          label: t('site.ed.a.down'),
          icon: 'down',
          disabled: i >= ed.snap.blocks.length - 2,
          run: act('down'),
        },
        {
          id: 'copy',
          label: t('site.ed.a.copy'),
          icon: 'copy',
          disabled: one,
          reason: one ? t('site.ed.one', { name }) : undefined,
          run: act('copy'),
        },
        { id: 's2', separator: true },
        { id: 'del', label: t('site.ed.a.del'), icon: 'trash', danger: true, run: act('del') },
      ];
  return (
    <ActionMenu
      items={items}
      place={place}
      label={t('site.ed.bacts', { name })}
      onClose={onClose}
    />
  );
}

/** Окно стека по его виду. */
function DialogOf({ d, onClose }: { d: EditorDialog; onClose: () => void }) {
  switch (d.k) {
    case 'tpl':
      return <TemplateDialog first={d.first} onClose={onClose} />;
    case 'theme':
      return <ThemeDialog onClose={onClose} />;
    case 'settings':
      return <SettingsDialog onClose={onClose} />;
    case 'history':
      return <HistoryDialog onClose={onClose} />;
    case 'publish':
      return <PublishDialog onClose={onClose} />;
    case 'ready':
      return <ReadyDialog first={d.first} onClose={onClose} />;
    case 'icon':
      return <IconDialog cur={d.cur} done={d.done} onClose={onClose} />;
    case 'team':
      return <TeamDialog block={d.block} onClose={onClose} />;
    case 'map':
      return <MapDialog block={d.block} onClose={onClose} />;
    case 'shelf':
      return <PhotoShelfDialog pick={d.pick} onClose={onClose} />;
    case 'crop':
      return <PhotoCropDialog file={d.file} onClose={onClose} onDone={d.done} />;
    case 'del':
      return <DeleteBlockDialog block={d.block} onClose={onClose} />;
    case 'revert':
      return <RevertDialog onClose={onClose} />;
  }
}

function DeleteBlockDialog({ block, onClose }: { block: string; onClose: () => void }) {
  const ed = useEditor();
  const b = ed.block(block);
  if (!b) return null;
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={ed.t('site.ed.del_q', { name: blockName(ed.t, b.k) })}
      text={ed.t('site.ed.del_t')}
      ok={ed.t('site.ed.a.del')}
      danger
      onConfirm={() => {
        ed.change((d) => {
          const r = siteBlockAction(asSnap(d), block, 'del', () => newSiteId('b'));
          return r ? fromSnap(r.snap) : d;
        }, 'del');
        if (ed.sel === block) ed.pick(null);
      }}
    />
  );
}

/** «Отменить изменения» (`seRevert`): черновик — снова опубликованный сайт; вернуть можно «Шагом назад». */
function RevertDialog({ onClose }: { onClose: () => void }) {
  const ed = useEditor();
  const pub = ed.state.published;
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={ed.t('site.ed.revert_q')}
      text={ed.t('site.ed.revert_t')}
      ok={ed.t('site.ed.m.revert')}
      danger
      onConfirm={() => {
        if (pub) ed.change(() => structuredClone(snapOf(pub)), 'revert');
      }}
    />
  );
}
