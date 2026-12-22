'use client';

import {
  formatDateRu,
  siteOneHas,
  siteListMove,
  siteMoveIn,
  type SiteBlockKind,
  type UiTextKey,
} from '@buhuchet/domain';
import type { SiteSnapshot } from '@buhuchet/shared';
import { buttonClass, Hint, Icon, iconButtonClass, ICONS } from '@buhuchet/ui';
import type { KeyboardEvent, MouseEvent, PointerEvent, RefObject } from 'react';
import { useEditor } from './editor-context';
import { ghostHtml, justDragged, startDrag, startLongPress, type DropTarget } from './drag';
import { ADD_KINDS, BLOCK_ICONS, blockName, isFixedKind } from './model';

/*
 * Колонка «Блоки страницы» (доработки 20.12.2026, сайт П3; прототип v212–v214 site-editor.js: список в
 * `renderSite`, `seAddHtml`, `seAddBlock`, `seListMove`, `seGhostDrag`): порядок блоков, перетаскивание за ⋮⋮
 * (мышью и пальцем), «…» и правая кнопка — действия, долгое нажатие пальцем — те же действия. «Добавить блок»
 * — плитки: нажатие ставит блок после выбранного (или перед подвалом), плитку можно перетащить в список или на
 * страницу; блоки «по одному», которые уже есть, — серые «уже на странице».
 */

type Snap = Parameters<typeof siteListMove>[0];

export function BlockList({
  listRef,
  canvasRef,
}: {
  listRef: RefObject<HTMLDivElement | null>;
  canvasRef: RefObject<HTMLDivElement | null>;
}) {
  const ed = useEditor();
  const t = ed.t;
  const blocks = ed.snap.blocks;
  const kindOf = (id: string) => blocks.find((b) => b.id === id)?.k ?? null;
  const ghost = (k: SiteBlockKind) => ghostHtml(ICONS[BLOCK_ICONS[k]], blockName(t, k));

  // Перенос в списке: на место в списке или к блоку на странице (как перетаскивание на странице).
  const moveTo = (id: string, tgt: DropTarget) =>
    ed.change((d) => {
      const next =
        'at' in tgt
          ? siteListMove(d as unknown as Snap, id, tgt.at)
          : siteMoveIn(d as unknown as Snap, id, tgt.tid, tgt.zone);
      return next as unknown as SiteSnapshot;
    }, 'drop');

  const onListPointer = (e: PointerEvent<HTMLDivElement>) => {
    if (ed.ro) return;
    const target = e.target as HTMLElement;
    const grip = target.closest<HTMLElement>('[data-se-lgrip]');
    if (grip && e.button === 0) {
      e.preventDefault();
      const id = grip.dataset.seLgrip!;
      const k = kindOf(id);
      if (!k) return;
      startDrag(e.nativeEvent, {
        ghost: ghost(k),
        list: listRef.current,
        canvas: canvasRef.current,
        id,
        kindOf,
        done: (tgt) => {
          moveTo(id, tgt);
          ed.pick(id);
        },
      });
      return;
    }
    // Долгое нажатие пальцем — меню блока (не на ⋮⋮ и не на «…»).
    if (e.pointerType !== 'touch' || target.closest('[data-se-more]')) return;
    const row = target.closest<HTMLElement>('[data-se-pick]');
    const id = row?.dataset.sePick;
    if (!id) return;
    startLongPress(e.nativeEvent, (x, y) => ed.menu(id, { x, y }));
  };

  const onListClick = (e: MouseEvent<HTMLDivElement>) => {
    if (justDragged()) return;
    const target = e.target as HTMLElement;
    const more = target.closest<HTMLElement>('[data-se-more]');
    if (more) {
      e.stopPropagation();
      ed.menu(more.dataset.seMore!, { anchor: more });
      return;
    }
    const row = target.closest<HTMLElement>('[data-se-pick]');
    if (row) ed.pick(row.dataset.sePick!, true);
  };

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-se-pick]');
    if (row && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      ed.pick(row.dataset.sePick!, true);
    }
  };

  const onListContext = (e: MouseEvent<HTMLDivElement>) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-se-pick]');
    if (!row || ed.ro) return;
    e.preventDefault();
    ed.menu(row.dataset.sePick!, { x: e.clientX, y: e.clientY });
  };

  return (
    <>
      <h3>{t('site.ed.blocks')}</h3>
      <div
        ref={listRef}
        className="se-bls"
        onPointerDown={onListPointer}
        onClick={onListClick}
        onKeyDown={onListKey}
        onContextMenu={onListContext}
      >
        {blocks.map((b, i) => {
          const fixed = isFixedKind(b.k);
          const name = blockName(t, b.k);
          const dup = !!siteOneHas({ blocks: blocks.slice(0, i) } as Snap, b.k);
          return (
            <div
              key={b.id}
              className={[
                'se-bl',
                ed.sel === b.id && 'on',
                b.hide && 'hid',
                fixed && 'fx',
                dup && 'dup',
              ]
                .filter(Boolean)
                .join(' ')}
              data-se-pick={b.id}
              role="button"
              tabIndex={0}
              aria-pressed={ed.sel === b.id}
            >
              {ed.ro || fixed ? (
                <span className="se-blg0">
                  <Icon name={BLOCK_ICONS[b.k]} size="sm" />
                </span>
              ) : (
                <>
                  <span className="se-blg" data-se-lgrip={b.id} title={t('site.ed.lgrip')}>
                    <Icon name="grip" size="sm" />
                  </span>
                  <Icon name={BLOCK_ICONS[b.k]} size="sm" />
                </>
              )}
              <span className="grow">
                {name}
                {dup ? <span className="se-dupn">{t('site.ed.dup_n')}</span> : null}
              </span>
              {b.hide ? <Icon name="eyeoff" size="sm" /> : null}
              {ed.ro || fixed ? null : (
                <button
                  type="button"
                  className={iconButtonClass('sm')}
                  data-se-more={b.id}
                  aria-label={t('site.ed.bacts', { name })}
                >
                  <Icon name="more" size="sm" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {ed.ro ? null : <AddPalette listRef={listRef} canvasRef={canvasRef} />}
      <Views />
    </>
  );
}

/** «Добавить блок»: плитки видов блоков (`seAddHtml`). */
function AddPalette({
  listRef,
  canvasRef,
}: {
  listRef: RefObject<HTMLDivElement | null>;
  canvasRef: RefObject<HTMLDivElement | null>;
}) {
  const ed = useEditor();
  const t = ed.t;
  const snap = ed.snap as unknown as Snap;
  const sel = ed.block(ed.sel);
  const after = sel && sel.k !== 'foot' ? blockName(t, sel.k) : '';
  const kindOf = (id: string) => ed.snap.blocks.find((b) => b.id === id)?.k ?? null;

  const onPointer = (e: PointerEvent<HTMLDivElement>) => {
    const tile = (e.target as HTMLElement).closest<HTMLElement>('[data-se-tile]');
    if (!tile || e.button > 0 || e.pointerType === 'touch' || tile.classList.contains('off'))
      return;
    const k = tile.dataset.seTile as SiteBlockKind;
    startDrag(e.nativeEvent, {
      ghost: ghostHtml(ICONS[BLOCK_ICONS[k]], blockName(t, k)),
      list: listRef.current,
      canvas: canvasRef.current,
      kindOf,
      done: (tgt) => ed.addBlock(k, tgt),
    });
  };
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const tile = (e.target as HTMLElement).closest<HTMLElement>('[data-se-tile]');
    if (!tile || justDragged()) return;
    ed.addBlock(tile.dataset.seTile as SiteBlockKind);
  };

  return (
    <div className="se-pal">
      <button
        type="button"
        className={`${buttonClass('default', 'sm')} se-addb${ed.palette ? ' on' : ''}`}
        aria-expanded={ed.palette}
        data-se-add=""
        onClick={() => ed.setPalette(!ed.palette)}
      >
        <Icon name="plus" size="sm" />
        <span className="grow text-left">{t('site.ed.add')}</span>
        <Icon name={ed.palette ? 'up' : 'down'} size="sm" />
      </button>
      {ed.palette ? (
        <>
          <p className="hint text-muted">
            {after ? t('site.ed.add_after', { name: after }) : t('site.ed.add_end')}
            {ed.mobile ? '' : t('site.ed.add_drag')}
          </p>
          <div className="se-tiles" onPointerDown={onPointer} onClick={onClick}>
            {ADD_KINDS.map((k) => {
              const has = siteOneHas(snap, k);
              const name = blockName(t, k);
              return (
                <button
                  key={k}
                  type="button"
                  className={`se-tile${has ? ' off' : ''}`}
                  data-se-tile={k}
                  title={
                    has
                      ? has.hide
                        ? t('site.ed.shown_again', { name })
                        : t('site.ed.one', { name })
                      : t(`site.bl.d.${k}` as UiTextKey)
                  }
                >
                  <Icon name={BLOCK_ICONS[k]} size="sm" />
                  <span>{name}</span>
                  {has ? (
                    <small>{has.hide ? t('site.ed.tile_hid') : t('site.ed.tile_has')}</small>
                  ) : null}
                </button>
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
}

/** «Просмотры за 30 дней»: число и столбики по дням, без сторонних счётчиков (прототип `seViewsHtml`, П6). */
function Views() {
  const { t, state } = useEditor();
  const total = state.views.reduce((sum, v) => sum + v.n, 0);
  const max = Math.max(1, ...state.views.map((v) => v.n));
  return (
    <div className="se-views" data-se-views={total}>
      <div className="flex items-center gap-2">
        <b className="grow">{t('site.ed.views')}</b>
        <b className="tabular-nums">{total}</b>
      </div>
      <div className="se-spark" aria-hidden="true">
        {state.views.map((v) => (
          <i
            key={v.day}
            style={{ height: `${Math.round((v.n / max) * 100)}%` }}
            title={t('site.ed.views.day', { day: formatDateRu(v.day), n: v.n })}
          />
        ))}
      </div>
      {state.published ? null : <Hint>{t('site.ed.views.hint')}</Hint>}
    </div>
  );
}
