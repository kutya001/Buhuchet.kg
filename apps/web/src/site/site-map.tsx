'use client';

import type { SitePoint } from '@buhuchet/domain';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useT } from '../l10n/provider';
import type { SiteMode } from './render';

/*
 * Карта сайта организации (прототип v212–v214 site-map.js; замечания заказчика к v212): плитки
 * OpenStreetMap, метка офиса, «+» и «−», листание мышью и пальцем. Сторонних скриптов нет: страница сама
 * раскладывает квадраты 256 × 256. На странице колесо приближает только с Ctrl (не мешает листать сайт),
 * в окне «Указать на карте» (`onPick`) — всегда, нажатие ставит метку. В просмотре шаблона карта не грузится.
 * Плитки — по правилам OpenStreetMap: подпись «© OpenStreetMap» со ссылкой (docs/deviations.md п. О-212).
 */

const TILE = (z: number, x: number, y: number) =>
  `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
const Z_MIN = 3;
const Z_MAX = 19;
const mx = (lng: number, z: number) => ((lng + 180) / 360) * 256 * 2 ** z;
const my = (lat: number, z: number) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * 2 ** z;
};
const mLng = (x: number, z: number) => (x / (256 * 2 ** z)) * 360 - 180;
const mLat = (y: number, z: number) => {
  const n = Math.PI - (2 * Math.PI * y) / (256 * 2 ** z);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
};

export interface SiteMapProps {
  pt: SitePoint | null;
  mode: SiteMode;
  label: string;
  /** Окно «Указать на карте»: нажатие ставит метку. */
  onPick?: (pt: SitePoint) => void;
  zoom?: number;
  center?: SitePoint;
}

export function SiteMap({ pt, mode, label, onPick, zoom = 16, center }: SiteMapProps) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const tilesRef = useRef<HTMLDivElement>(null);
  const pinRef = useRef<HTMLSpanElement>(null);
  const still = mode === 'prev';
  const c = pt ?? center ?? { lat: 42.8746, lng: 74.6122 };
  const pickRef = useRef(onPick);
  useLayoutEffect(() => {
    pickRef.current = onPick;
  });

  useEffect(() => {
    const el = ref.current;
    const box = tilesRef.current;
    const pin = pinRef.current;
    if (still || !el || !box || !pin) return;
    const M = { lat: c.lat, lng: c.lng, z: zoom, mk: pt ? { ...pt } : null };
    const tiles = new Map<string, HTMLImageElement>();
    // Масштаб редактора (просмотр «ПК» уменьшен): перевод сдвига пальца в пиксели карты.
    const zf = () => {
      const r = el.getBoundingClientRect();
      return el.offsetWidth ? r.width / el.offsetWidth : 1;
    };
    const draw = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      const z = M.z;
      const n = 2 ** z;
      const L = mx(M.lng, z) - w / 2;
      const T = my(M.lat, z) - h / 2;
      const need = new Set<string>();
      for (let tx = Math.floor(L / 256); tx <= Math.floor((L + w) / 256); tx++) {
        for (let ty = Math.floor(T / 256); ty <= Math.floor((T + h) / 256); ty++) {
          if (ty < 0 || ty >= n) continue;
          const key = `${z}/${tx}/${ty}`;
          need.add(key);
          let im = tiles.get(key);
          if (!im) {
            im = document.createElement('img');
            im.alt = '';
            im.draggable = false;
            im.decoding = 'async';
            const img = im;
            im.onerror = () => {
              img.style.visibility = 'hidden';
            };
            im.src = TILE(z, ((tx % n) + n) % n, ty);
            tiles.set(key, im);
            box.appendChild(im);
          }
          im.style.transform = `translate(${Math.round(tx * 256 - L)}px,${Math.round(ty * 256 - T)}px)`;
        }
      }
      for (const [k, im] of tiles) {
        if (!need.has(k)) {
          im.remove();
          tiles.delete(k);
        }
      }
      if (M.mk) {
        pin.hidden = false;
        pin.style.transform = `translate(${Math.round(mx(M.mk.lng, z) - L)}px,${Math.round(my(M.mk.lat, z) - T)}px)`;
      } else pin.hidden = true;
    };
    const zoomBy = (d: number, px?: number, py?: number) => {
      const nz = Math.max(Z_MIN, Math.min(Z_MAX, M.z + d));
      if (nz === M.z) return;
      // Приближение к точке под пальцем: она остаётся на месте.
      if (px != null && py != null) {
        const ox = px - el.clientWidth / 2;
        const oy = py - el.clientHeight / 2;
        const x = mx(M.lng, M.z) + ox;
        const y = my(M.lat, M.z) + oy;
        const k = 2 ** (nz - M.z);
        M.lng = mLng(x * k - ox, nz);
        M.lat = mLat(y * k - oy, nz);
      }
      M.z = nz;
      draw();
    };
    const zoomButtons = [...el.querySelectorAll<HTMLButtonElement>('[data-lmz]')];
    const onZoom = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      zoomBy(Number((e.currentTarget as HTMLElement).dataset.lmz));
    };
    const stop = (e: PointerEvent) => e.stopPropagation();
    for (const b of zoomButtons) {
      b.addEventListener('click', onZoom);
      b.addEventListener('pointerdown', stop);
    }
    let drag: {
      x: number;
      y: number;
      lat: number;
      lng: number;
      moved: boolean;
      id: number;
    } | null = null;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('.st-lm-z,.st-lm-at')) return;
      drag = { x: e.clientX, y: e.clientY, lat: M.lat, lng: M.lng, moved: false, id: e.pointerId };
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // указатель уже отпущен — листать нечего
      }
    };
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const f = zf();
      const dx = (e.clientX - drag.x) / f;
      const dy = (e.clientY - drag.y) / f;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      el.classList.add('st-lm-drag');
      M.lng = mLng(mx(drag.lng, M.z) - dx, M.z);
      M.lat = mLat(my(drag.lat, M.z) - dy, M.z);
      draw();
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      drag = null;
      el.classList.remove('st-lm-drag');
      const pick = pickRef.current;
      if (!d.moved && pick) {
        const r = el.getBoundingClientRect();
        const f = zf();
        const px = (e.clientX - r.left) / f;
        const py = (e.clientY - r.top) / f;
        const L = mx(M.lng, M.z) - el.clientWidth / 2;
        const T = my(M.lat, M.z) - el.clientHeight / 2;
        M.mk = { lat: +mLat(T + py, M.z).toFixed(6), lng: +mLng(L + px, M.z).toFixed(6) };
        draw();
        pick(M.mk);
      }
    };
    const cancel = () => {
      drag = null;
      el.classList.remove('st-lm-drag');
    };
    // Колесо: в окне выбора — всегда, на странице — только с Ctrl, чтобы карта не мешала листать сайт.
    const wheel = (e: WheelEvent) => {
      if (!pickRef.current && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const f = zf();
      zoomBy(e.deltaY < 0 ? 1 : -1, (e.clientX - r.left) / f, (e.clientY - r.top) / f);
    };
    const dbl = (e: MouseEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const f = zf();
      zoomBy(1, (e.clientX - r.left) / f, (e.clientY - r.top) / f);
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', cancel);
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('dblclick', dbl);
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(draw) : null;
    ro?.observe(el);
    draw();
    return () => {
      ro?.disconnect();
      for (const b of zoomButtons) {
        b.removeEventListener('click', onZoom);
        b.removeEventListener('pointerdown', stop);
      }
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', cancel);
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('dblclick', dbl);
      for (const im of tiles.values()) im.remove();
    };
  }, [still, c.lat, c.lng, zoom, pt?.lat, pt?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div
      ref={ref}
      className={['st-lmap', still && 'st-lm-st', onPick && 'st-lm-pick'].filter(Boolean).join(' ')}
      role={onPick ? 'application' : 'img'}
      aria-label={
        onPick ? t('site.map.pick') : t('site.map.label', { label: label || t('site.map.office') })
      }
    >
      <div className="st-lm-t" ref={tilesRef} />
      <span className="st-lm-pin" ref={pinRef} hidden={!pt}>
        <svg viewBox="0 0 28 38" aria-hidden="true">
          <path d="M14 37C5 24 1 18 1 13a13 13 0 0 1 26 0c0 5-4 11-13 24z" />
          <circle cx="14" cy="13" r="5" fill="#fff" />
        </svg>
      </span>
      {still ? null : (
        <>
          <div className="st-lm-z">
            <button type="button" data-lmz="1" aria-label={t('site.map.in')}>
              +
            </button>
            <button type="button" data-lmz="-1" aria-label={t('site.map.out')}>
              −
            </button>
          </div>
          <span className="st-lm-at">
            ©{' '}
            <a
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noopener noreferrer"
            >
              OpenStreetMap
            </a>
          </span>
        </>
      )}
    </div>
  );
}
