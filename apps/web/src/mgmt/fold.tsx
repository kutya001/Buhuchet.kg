'use client';

import { Icon } from '@buhuchet/ui';
import { useSyncExternalStore, type ReactNode } from 'react';

/* Раскрытые строки «Учёта» помнятся, пока открыта программа (прототип `S.maFo`, `S.maSo`). */
let opened: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

export function setFolds(ids: readonly string[], open: boolean): void {
  if (ids.every((id) => opened.has(id) === open)) return;
  const next = new Set(opened);
  for (const id of ids) {
    if (open) next.add(id);
    else next.delete(id);
  }
  opened = next;
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useFolds = (): ReadonlySet<string> =>
  useSyncExternalStore(
    subscribe,
    () => opened,
    () => opened,
  );

/** Строка, которая раскрывается: слева название, справа сумма и стрелка. */
export function Fold({
  id,
  head,
  children,
  className = '',
}: {
  id: string;
  head: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const open = useFolds().has(id);
  return (
    <details
      data-fold={id}
      open={open}
      onToggle={(e) => setFolds([id], e.currentTarget.open)}
      className={`border-b border-line last:border-b-0 ${className}`}
    >
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2.5 rounded-md px-1 py-2 hover:bg-row-hover [&::-webkit-details-marker]:hidden">
        {head}
        <Icon
          name="down"
          size="sm"
          className={`flex-none text-muted transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
        />
      </summary>
      {/* Содержимое строится только у раскрытой строки: записей бывает много. */}
      {open ? children : null}
    </details>
  );
}
