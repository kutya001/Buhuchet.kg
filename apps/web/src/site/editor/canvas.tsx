'use client';

import {
  SITE_HEIGHT_MAX,
  SITE_HEIGHT_MIN,
  SITE_WIDTHS,
  siteBlockWidth,
  siteListMove,
  siteMoveIn,
  type UiTextKey,
} from '@buhuchet/domain';
import type { SiteSnapshot } from '@buhuchet/shared';
import { buttonClass, Icon, ICONS, Segments } from '@buhuchet/ui';
import {
  useEffect,
  useLayoutEffect,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import { employeePhotoSrc } from '../../profile/profile-photo';
import { SiteView } from '../render';
import { mountSiteAnimations } from '../site-anim';
import { SiteMap } from '../site-map';
import { useEditor } from './editor-context';
import { ghostHtml, justDragged, startDrag, startLongPress, startResize } from './drag';
import { BLOCK_ICONS, blockName } from './model';
import { EDIT_PARTS } from './parts';

/*
 * Середина конструктора — страница сайта (доработки 20.12.2026, сайт П3; прототип v212–v214 site-editor.js:
 * `seCanvasHtml`, `seZoom`, обработчики страницы в `seBind`, `seDragStart`, `seResizeStart`). «ПК» — страница
 * шириной 1 100 px, уменьшенная под ширину колонки; «Телефон» — колонка 390 px. Ссылки и кнопки страницы не
 * уводят из редактора; нажатие на блок выбирает его; тексты правятся на месте; ярлык блока — перетащить
 * (выше, ниже, вбок — встать рядом), правый и нижний края — ширина и высота, двойное нажатие нижнего края —
 * высота «Авто». «Анимация» — один раз показать, как блоки появляются у посетителя.
 */

type Snap = Parameters<typeof siteListMove>[0];
type Dev = 'pc' | 'ph';
const PC_WIDTH = 1100;

export function Canvas({
  canvasRef,
  listRef,
}: {
  canvasRef: RefObject<HTMLDivElement | null>;
  listRef: RefObject<HTMLDivElement | null>;
}) {
  const ed = useEditor();
  const t = ed.t;
  const [dev, setDev] = useState<Dev>('pc');
  const [animAt, setAnimAt] = useState<{ n: number; snap: unknown } | null>(null);
  const [, setTick] = useState(0);
  const blocks = ed.snap.blocks;
  const kindOf = (id: string) => blocks.find((b) => b.id === id)?.k ?? null;

  // «Анимация»: один показ; любая правка возвращает страницу без анимаций.
  const anim = animAt && animAt.snap === ed.snap ? animAt.n : 0;
  useEffect(() => {
    const el = canvasRef.current?.querySelector<HTMLElement>('.st-wrap');
    if (!anim || !el) return;
    return mountSiteAnimations(el);
  }, [anim, canvasRef]);

  // Просмотр «ПК» на ПК: страница 1 100 px, уменьшенная под ширину колонки (`seZoom`).
  useLayoutEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const fit = () => {
      const w = cv.querySelector<HTMLElement>('.st-wrap');
      if (!w) return;
      if (dev === 'pc' && !ed.mobile) {
        const z = Math.min(1, (cv.clientWidth - 2) / PC_WIDTH);
        w.style.width = `${PC_WIDTH}px`;
        w.style.setProperty('zoom', String(z));
        w.style.setProperty('--sez', (1 / z).toFixed(3));
      } else {
        w.style.width = '';
        w.style.removeProperty('zoom');
        w.style.removeProperty('--sez');
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(cv);
    return () => ro.disconnect();
  }, [dev, ed.mobile, canvasRef, anim]);

  const moveTo = (
    id: string,
    tgt: { at: number } | { tid: string; zone: Parameters<typeof siteMoveIn>[3] },
  ) =>
    ed.change((d) => {
      const next =
        'at' in tgt
          ? siteListMove(d as unknown as Snap, id, tgt.at)
          : siteMoveIn(d as unknown as Snap, id, tgt.tid, tgt.zone);
      return next as unknown as SiteSnapshot;
    }, 'drop');

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (ed.ro || e.button > 0) return;
    const target = e.target as HTMLElement;
    const grip = target.closest<HTMLElement>('[data-st-drag]');
    const rz = target.closest<HTMLElement>('[data-st-rz]');
    if (grip || rz) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (grip) {
      const id = grip.dataset.stDrag!;
      const k = kindOf(id);
      if (!k) return;
      startDrag(e.nativeEvent, {
        ghost: ghostHtml(ICONS[BLOCK_ICONS[k]], blockName(t, k)),
        list: listRef.current,
        canvas: canvasRef.current,
        id,
        kindOf,
        now: true,
        done: (tgt) => {
          moveTo(id, tgt);
          ed.pick(id);
        },
      });
      return;
    }
    if (rz) {
      const id = rz.dataset.id!;
      const b = ed.block(id);
      const sec = canvasRef.current?.querySelector<HTMLElement>(`[data-sb="${CSS.escape(id)}"]`);
      if (!b || !sec) return;
      const kind = rz.dataset.stRz === 'h' ? 'h' : 'w';
      startResize(e.nativeEvent, {
        sec,
        kind,
        width: siteBlockWidth(b),
        height: b.h,
        min: SITE_HEIGHT_MIN,
        max: SITE_HEIGHT_MAX,
        badge: (v) =>
          kind === 'w'
            ? (SITE_WIDTHS as readonly number[]).includes(v)
              ? v < 12
                ? t('site.w.row', { w: t(`site.w.${v}` as UiTextKey) })
                : t('site.w.12')
              : t('site.w.n', { n: v })
            : t('site.ed.lay.h_px', { n: v }),
        done: (v) => {
          if (v == null) {
            setTick((x) => x + 1);
            return;
          }
          ed.setField(id, kind, v, 'rz');
          ed.pick(id);
        },
      });
      return;
    }
    // Долгое нажатие пальцем на блок — меню (не на тексте, который сейчас правят).
    if (e.pointerType !== 'touch' || target.closest('[data-se]:focus')) return;
    const sec = target.closest<HTMLElement>('[data-sb]');
    const id = sec?.dataset.sb;
    if (id) startLongPress(e.nativeEvent, (x, y) => ed.menu(id, { x, y }));
  };

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if (justDragged()) return;
    const target = e.target as HTMLElement;
    const cv = canvasRef.current;
    const a = target.closest<HTMLElement>('a,button');
    if (a && cv?.contains(a)) {
      e.preventDefault();
      if (a.dataset.stBurger != null) {
        a.closest('.st-head')?.classList.toggle('st-mopen');
        return;
      }
      const go = a.dataset.stGo;
      if (go) {
        cv.querySelector(`#sb-${CSS.escape(go)}`)?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      }
    }
    const sec = target.closest<HTMLElement>('[data-sb]');
    if (sec && ed.sel !== sec.dataset.sb) ed.pick(sec.dataset.sb!);
  };

  const onDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
    const rz = (e.target as HTMLElement).closest<HTMLElement>('[data-st-rz="h"]');
    if (!rz || ed.ro) return;
    const b = ed.block(rz.dataset.id!);
    if (b?.h) ed.setField(b.id, 'h', 0, 'rz');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const grip = (e.target as HTMLElement).closest<HTMLElement>('[data-st-drag]');
    if (!grip || ed.ro) return;
    const b = ed.block(grip.dataset.stDrag!);
    if (!b) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      ed.blockAct(b.id, e.key === 'ArrowUp' ? 'up' : 'down');
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const ws = [...SITE_WIDTHS].sort((x, y) => x - y);
      const i = ws.indexOf(siteBlockWidth(b) as (typeof ws)[number]);
      const j = Math.max(
        0,
        Math.min(ws.length - 1, (i < 0 ? ws.length - 1 : i) + (e.key === 'ArrowRight' ? 1 : -1)),
      );
      ed.setField(b.id, 'w', ws[j], 'w');
    }
  };

  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const text = target.closest('[data-se]');
    // В тексте, который сейчас правят, — обычное меню браузера (проверка орфографии, вставка).
    if (text && document.activeElement === text) return;
    const sec = target.closest<HTMLElement>('[data-sb]');
    if (!sec || ed.ro) return;
    e.preventDefault();
    ed.menu(sec.dataset.sb!, { x: e.clientX, y: e.clientY });
  };

  const s = ed.state;
  return (
    <div className="se-mid">
      <div className="se-dev">
        {ed.mobile ? null : (
          <Segments
            label={t('site.ed.view')}
            size="sm"
            options={[
              { value: 'pc', label: t('site.ed.pc'), icon: 'board' },
              { value: 'ph', label: t('site.ed.ph'), icon: 'phone' },
            ]}
            value={dev}
            onChange={setDev}
          />
        )}
        <span className="text-[12px] text-muted">
          {t(ed.ro ? 'site.ed.ro' : 'site.ed.click_text')}
        </span>
        <span className="grow" />
        <button
          type="button"
          className={buttonClass('ghost', 'sm')}
          title={t('site.ed.anim_tip')}
          data-se-anim=""
          onClick={() => setAnimAt({ n: anim + 1, snap: ed.snap })}
        >
          <Icon name="play" size="sm" />
          <span>{t('site.ed.anim')}</span>
        </button>
      </div>
      <div
        ref={canvasRef}
        className={`se-canvas ${dev}`}
        onPointerDown={onPointerDown}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onKeyDown={onKeyDown}
        onContextMenu={onContextMenu}
        onSubmit={(e) => e.preventDefault()}
      >
        <SiteView
          key={anim}
          snap={ed.snap}
          org={ed.org}
          t={t}
          mode={ed.ro ? 'prev' : 'edit'}
          selected={ed.sel}
          mobile={dev === 'ph' || ed.mobile}
          anim={anim > 0}
          formsOff={s.visibility === 'noforms' && !s.writesOff}
          writesOffByAdmin={s.writesOff}
          photo={ed.photo}
          memberPhoto={(_, __, item) => {
            if (!item.emp || item.profPh === false) return null;
            const m = s.team.find((x) => x.id === item.emp);
            return m ? employeePhotoSrc(m.id, m.photo) : null;
          }}
          cover={(vid) => (s.covers.includes(vid) ? `/api/org/site/yt/${vid}` : null)}
          edit={EDIT_PARTS}
          Map={SiteMap}
        />
      </div>
    </div>
  );
}
