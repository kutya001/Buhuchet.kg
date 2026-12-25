import type { ReactNode } from 'react';

/** Строка таблицы доступов ИИ (прототип `.ai-t2 .ai-tr`): название и ответ. */
export const AI_ROW =
  'grid grid-cols-[minmax(0,1fr)_90px] items-center gap-3 border-t border-line px-3 py-2 first:border-t-0 max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-2.5';
export const AI_CELL = 'flex items-center justify-center gap-2 max-md:justify-start';

/** Таблица доступов: на телефоне заголовков нет. */
export function AiTable({
  label,
  heads,
  children,
}: {
  label: string;
  heads: readonly string[];
  children: ReactNode;
}) {
  return (
    <div role="table" aria-label={label} className="overflow-hidden rounded-xl border border-line">
      <div
        role="row"
        className={`${AI_ROW} bg-pane-alt text-[12px] font-[650] text-muted max-md:hidden`}
      >
        {heads.map((h, i) => (
          <span role="columnheader" key={h} className={i ? 'text-center' : undefined}>
            {h}
          </span>
        ))}
      </div>
      {children}
    </div>
  );
}
