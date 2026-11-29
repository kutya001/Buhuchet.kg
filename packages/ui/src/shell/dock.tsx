'use client';

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useWindow } from '../modal';

/**
 * Куда на ПК встают «+ Добавить» и соседние кнопки добавления (доработки 29.11.2026, компактный
 * интерфейс, v177; прототип `pgDockInit`, `pgDock` в ui/shell.js): в конец панели над первым списком
 * страницы — в один ряд с «Таблица / Карточки / Доска», «Группировка», «Столбцы», «В Excel», а у
 * экрана со своей строкой инструментов (период «Показателей», шапка календаря) — в конец этой строки.
 * Места объявляют `DockSlot` (панель списка — `prio` 0, своя строка экрана — 1); оболочка ставит
 * кнопки порталом в место с наибольшим `prio`, из равных — в первое по порядку на странице. Места нет
 * (список не на экране) — кнопки остаются строкой под верхней панелью. Списки в окнах места не
 * объявляют. На телефоне — без изменений: «+» внизу экрана.
 */
export interface DockApi {
  claim: (el: HTMLElement, prio: number) => () => void;
  /** Место, куда сейчас встали кнопки (нет — кнопки строкой под верхней панелью). */
  target: HTMLElement | null;
}

export const DockContext = createContext<DockApi | null>(null);

interface Claim {
  el: HTMLElement;
  prio: number;
}

/** Выбор места: наибольший `prio`, из равных — первое в порядке разметки. */
export function pickDock(claims: readonly Claim[]): HTMLElement | null {
  let best: Claim | null = null;
  for (const c of claims) {
    if (!c.el.isConnected) continue;
    if (
      !best ||
      c.prio > best.prio ||
      (c.prio === best.prio &&
        best.el.compareDocumentPosition(c.el) & Node.DOCUMENT_POSITION_PRECEDING)
    )
      best = c;
  }
  return best?.el ?? null;
}

/** Оболочка: места для кнопок и выбранное место (`target`). */
export function useDockHost(): DockApi {
  const claims = useRef<Claim[]>([]);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const update = useCallback(() => {
    const next = pickDock(claims.current);
    setTarget((was) => (was === next ? was : next));
  }, []);
  const claim = useCallback(
    (el: HTMLElement, prio: number) => {
      const entry = { el, prio };
      claims.current = [...claims.current, entry];
      update();
      return () => {
        claims.current = claims.current.filter((c) => c !== entry);
        update();
      };
    },
    [update],
  );
  return useMemo(() => ({ claim, target }), [claim, target]);
}

/** Провайдер мест для кнопок (ставит оболочка). */
export function DockProvider({ value, children }: { value: DockApi; children: ReactNode }) {
  return <DockContext.Provider value={value}>{children}</DockContext.Provider>;
}

/**
 * Место для кнопок добавления в конце панели над списком или своей строки инструментов экрана
 * (`prio={1}`: прижато вправо, пояснение строки — следующей строкой, прототип `.pg-bar>.gdock-r`).
 * Внутри окна, без оболочки и на телефоне (`phone`) места нет.
 */
export function DockSlot({ prio = 0, phone = false }: { prio?: number; phone?: boolean }) {
  const api = useContext(DockContext);
  const { inside } = useWindow();
  const ref = useRef<HTMLDivElement>(null);
  const claim = api?.claim;
  const off = !claim || inside || phone;
  useLayoutEffect(() => {
    const el = ref.current;
    if (off || !el) return;
    return claim(el, prio);
  }, [claim, off, prio]);
  if (off) return null;
  return (
    <div
      ref={ref}
      data-gdock=""
      className={`flex flex-none items-center gap-2 empty:hidden max-md:hidden [&:not(:has(>*>*))]:hidden ${prio > 0 ? 'order-2 ml-auto' : 'ml-1'}`}
    />
  );
}
