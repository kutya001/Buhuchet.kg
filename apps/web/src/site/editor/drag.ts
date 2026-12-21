import { siteDropZone, type SiteBlockKind, type SiteDropZone } from '@buhuchet/domain';

/*
 * Перетаскивание и размеры блоков в конструкторе (прототип v212–v214 site-editor.js: `seGhostDrag`,
 * `seDragStart`, `seResizeStart`): ярлык под пальцем или мышью, черта — куда встанет блок, рамка и подпись
 * ширины или высоты. Только DOM: что делать с результатом, решает экран.
 */

/** Куда бросили: место в списке слева или блок на странице с зоной (перед, после, слева, справа). */
export type DropTarget = { at: number } | { tid: string; zone: SiteDropZone };

const el = (cls: string, html = '') => {
  const d = document.createElement('div');
  d.className = cls;
  if (html) d.innerHTML = html;
  document.body.appendChild(d);
  return d;
};
const drop = (...xs: (HTMLElement | null)[]) => xs.forEach((x) => x?.remove());
const line = (ind: HTMLElement, l: number, t: number, w: number, h: number) => {
  ind.hidden = false;
  Object.assign(ind.style, { left: `${l}px`, top: `${t}px`, width: `${w}px`, height: `${h}px` });
};

/** Зона на блоке страницы под точкой (`seDropZone`): края — встать рядом, верх и низ — перед и после. */
function zoneAt(ev: PointerEvent, sec: HTMLElement, k: SiteBlockKind): SiteDropZone {
  const r = sec.getBoundingClientRect();
  return siteDropZone(k, (ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height);
}

/** Черта у блока страницы: сбоку — на высоту блока, сверху и снизу — на ширину ряда. */
function canvasLine(ind: HTMLElement, sec: HTMLElement, zone: SiteDropZone) {
  const r = sec.getBoundingClientRect();
  if (zone === 'left' || zone === 'right') {
    line(ind, (zone === 'left' ? r.left : r.right) - 3, r.top, 6, r.height);
    return;
  }
  const rr = (sec.closest('.st-gr') ?? sec).getBoundingClientRect();
  line(ind, rr.left, (zone === 'before' ? rr.top : rr.bottom) - 3, rr.width, 6);
}

/** Прокрутка колонки, когда тянут у её края. */
function edgeScroll(box: HTMLElement | null, y: number, pad: number, step: number) {
  if (!box) return;
  const r = box.getBoundingClientRect();
  if (y < r.top + pad) box.scrollTop -= step;
  else if (y > r.bottom - pad) box.scrollTop += step;
}

interface DragOpts {
  /** Ярлык: значок и название блока (готовая разметка). */
  ghost: string;
  list: HTMLElement | null;
  canvas: HTMLElement | null;
  /** Перетаскиваемый блок (из списка или на странице); у плитки «Добавить блок» — нет. */
  id?: string;
  kindOf: (id: string) => SiteBlockKind | null;
  done: (t: DropTarget) => void;
  /** Начать сразу (ярлык на странице), а не после сдвига на 6 px (список, плитки). */
  now?: boolean;
}

/** Тянуть блок или плитку: цель — строка списка слева (выше или ниже её середины) или блок на странице. */
export function startDrag(e: PointerEvent, o: DragOpts): void {
  const x0 = e.clientX;
  const y0 = e.clientY;
  let on = false;
  let ghost: HTMLElement | null = null;
  let ind: HTMLElement | null = null;
  let tgt: DropTarget | null = null;
  const row = o.id ? o.list?.querySelector<HTMLElement>(`[data-se-pick="${o.id}"]`) : null;
  const sec = o.id ? o.canvas?.querySelector<HTMLElement>(`[data-sb="${o.id}"]`) : null;
  const go = () => {
    on = true;
    ghost = el('se-ghost', o.ghost);
    ind = el('se-dropl');
    ind.hidden = true;
    document.body.classList.add('se-dragging');
    row?.classList.add('drag');
    sec?.classList.add('st-dragging');
  };
  const mv = (ev: PointerEvent) => {
    if (!on) {
      if (!o.now && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      go();
    }
    if (!ghost || !ind) return;
    ghost.style.transform = `translate(${ev.clientX + 14}px,${ev.clientY + 10}px)`;
    const lr = o.list?.getBoundingClientRect();
    if (lr && ev.clientX >= lr.left && ev.clientX <= lr.right) {
      edgeScroll(o.list?.closest('.se-list') as HTMLElement | null, ev.clientY, 28, 10);
    } else edgeScroll(o.canvas, ev.clientY, 44, 16);
    ghost.hidden = true;
    const hit = document.elementFromPoint(ev.clientX, ev.clientY);
    ghost.hidden = false;
    tgt = null;
    ind.hidden = true;
    const r0 = hit?.closest<HTMLElement>('[data-se-pick]');
    if (r0 && o.list?.contains(r0)) {
      const rows = [...o.list.querySelectorAll<HTMLElement>('[data-se-pick]')];
      const ri = rows.indexOf(r0);
      const r = r0.getBoundingClientRect();
      let at = ri + (ev.clientY > r.top + r.height / 2 ? 1 : 0);
      at = Math.max(1, Math.min(rows.length - 1, at));
      const y = at < rows.length ? rows[at]!.getBoundingClientRect().top : r.bottom;
      tgt = { at };
      line(ind, r.left, y - 2, r.width, 4);
      return;
    }
    const s = hit?.closest<HTMLElement>('[data-sb]');
    if (!s || !o.canvas?.contains(s) || s.dataset.sb === o.id) return;
    const k = o.kindOf(s.dataset.sb ?? '');
    if (!k) return;
    const zone = zoneAt(ev, s, k);
    tgt = { tid: s.dataset.sb!, zone };
    canvasLine(ind, s, zone);
  };
  const end = (ev: PointerEvent) => {
    document.removeEventListener('pointermove', mv);
    document.removeEventListener('pointerup', end);
    document.removeEventListener('pointercancel', end);
    if (!on) return;
    drop(ghost, ind);
    document.body.classList.remove('se-dragging');
    row?.classList.remove('drag');
    sec?.classList.remove('st-dragging');
    markDragged();
    if (tgt && ev.type === 'pointerup') o.done(tgt);
  };
  document.addEventListener('pointermove', mv);
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
  if (o.now) mv(e);
}

let draggedAt = 0;
const markDragged = () => {
  draggedAt = Date.now();
};
/** Нажатие сразу после перетаскивания — не нажатие (`SE.dragAt`). */
export const justDragged = (ms = 350): boolean => Date.now() - draggedAt < ms;
export const noteDragged = markDragged;

/**
 * Тянуть край блока (`seResizeStart`): правый — ширина по сетке из 12 колонок (3–12), нижний — высота
 * 120–900 px с шагом 10. Отпустили — `done` с новым значением (или null, если не изменилось).
 */
export function startResize(
  e: PointerEvent,
  o: {
    sec: HTMLElement;
    kind: 'w' | 'h';
    width: number;
    height: number;
    min: number;
    max: number;
    badge: (v: number) => string;
    done: (v: number | null) => void;
  },
): void {
  const { sec } = o;
  const cell = sec.classList.contains('st-cell');
  const grid = (cell ? sec.closest('.st-g12') : sec.querySelector('.st-in')) ?? sec;
  const gr = grid.getBoundingClientRect();
  const sr = sec.getBoundingClientRect();
  const wrap = sec.closest<HTMLElement>('.st-wrap');
  const zf = wrap?.offsetWidth ? wrap.getBoundingClientRect().width / wrap.offsetWidth : 1;
  const col = gr.width / 12;
  const left = cell ? sr.left : gr.left;
  const badge = el('se-rzbadge');
  const box = el('se-rzbox');
  document.body.classList.add('se-dragging');
  const h0 = sec.offsetHeight;
  const was = o.kind === 'w' ? o.width : o.height;
  let val = o.kind === 'w' ? o.width : o.height || Math.round(h0 / 10) * 10;
  const mv = (ev: PointerEvent) => {
    if (o.kind === 'w') {
      val = Math.max(3, Math.min(12, Math.round((ev.clientX - left) / col)));
      Object.assign(box.style, {
        left: `${left}px`,
        top: `${sr.top}px`,
        width: `${Math.round(val * col)}px`,
        height: `${sr.height}px`,
      });
    } else {
      val = Math.max(
        o.min,
        Math.min(o.max, Math.round((h0 + (ev.clientY - e.clientY) / zf) / 10) * 10),
      );
      sec.style.minHeight = `${val}px`;
      box.style.display = 'none';
    }
    badge.textContent = o.badge(val);
    badge.style.transform = `translate(${ev.clientX + 14}px,${ev.clientY + 12}px)`;
  };
  const end = (ev: PointerEvent) => {
    document.removeEventListener('pointermove', mv);
    document.removeEventListener('pointerup', end);
    document.removeEventListener('pointercancel', end);
    drop(badge, box);
    document.body.classList.remove('se-dragging');
    sec.style.minHeight = '';
    markDragged();
    o.done(ev.type === 'pointerup' && val !== was ? val : null);
  };
  document.addEventListener('pointermove', mv);
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
  mv(e);
}

/**
 * Долгое нажатие пальцем — меню блока (прототип `lp` в `seBind`, ТЗ ed370): 550 мс без сдвига больше 8 px.
 * Нажатие, которое придёт при отпускании пальца, съедается, чтобы не закрыть только что открытое меню.
 */
export function startLongPress(e: PointerEvent, fire: (x: number, y: number) => void): void {
  const x0 = e.clientX;
  const y0 = e.clientY;
  let fired = false;
  let tm: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    tm = null;
    fired = true;
    markDragged();
    fire(x0, y0 + 14);
  }, 550);
  const mv = (ev: PointerEvent) => {
    if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 8) stop();
  };
  const stop = () => {
    if (tm) clearTimeout(tm);
    tm = null;
    document.removeEventListener('pointermove', mv);
    document.removeEventListener('pointerup', stop);
    document.removeEventListener('pointercancel', stop);
    if (!fired) return;
    const eat = (ev: MouseEvent) => {
      if (!(ev.target as HTMLElement | null)?.closest?.('[role=menu]')) {
        ev.stopPropagation();
        ev.preventDefault();
      }
      document.removeEventListener('click', eat, true);
    };
    document.addEventListener('click', eat, true);
    setTimeout(() => document.removeEventListener('click', eat, true), 600);
  };
  document.addEventListener('pointermove', mv);
  document.addEventListener('pointerup', stop);
  document.addEventListener('pointercancel', stop);
}

/** Ярлык перетаскивания: значок программы и название блока (текст экранирован). */
export function ghostHtml(svgBody: string, name: string): string {
  const esc = name.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true">${svgBody}</svg><span>${esc}</span>`;
}
