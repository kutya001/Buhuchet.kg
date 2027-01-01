'use client';

import { Icon } from './icon';
import type { IconName } from './icons';

/** Вариант переключателя: значение, подпись и значок. */
export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
  /** Подсказка кнопки при наведении (что входит в «Важные»). */
  title?: string;
  /** Вариант недоступен (причина — в `title`): «Со следующего месяца» в последнем месяце подписки. */
  disabled?: boolean;
}

/** Размер кнопок: обычный (`.seg`) и маленький (`.seg.sm`, область группы прав). */
const SEGMENT_SIZES = {
  md: 'min-h-[26px] px-2.5 py-1 text-[12.5px] max-md:min-h-11',
  sm: 'min-h-6 px-2 py-[3px] text-[12px] max-md:min-h-11',
} as const;

/**
 * Переключатель из кнопок (прототип css/controls.css `.seg`, `.seg.sm`): выбранная кнопка светлая с
 * тенью. Для компоновки форм на телефоне помечен `data-segments`. `fill` — кнопки на всю ширину
 * (на телефоне в заголовке группы прав); `'wrap'` — на всю ширину с переносом, подпись слева (шаги окна
 * «Ввод из Excel», прототип `.kx-steps`). `disabled` — выбор закрыт (причину показывает экран рядом).
 */
export function Segments<T extends string>({
  options,
  value,
  onChange,
  label,
  fill = false,
  size = 'md',
  disabled = false,
}: {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Название группы кнопок для экранного диктора. */
  label: string;
  fill?: boolean | 'wrap';
  size?: keyof typeof SEGMENT_SIZES;
  disabled?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      data-segments=""
      className={`gap-0.5 rounded-lg border border-line bg-pane-alt p-[3px] ${fill === 'wrap' ? 'flex flex-wrap' : fill ? 'flex' : 'inline-flex'}`}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          data-segment={o.value}
          aria-pressed={o.value === value}
          title={o.title}
          disabled={disabled || o.disabled}
          onClick={() => onChange(o.value)}
          className={`inline-flex cursor-pointer items-center disabled:cursor-default disabled:opacity-60 gap-1.5 rounded-md border-0 ${SEGMENT_SIZES[size]} font-[550] focus-visible:outline-2 focus-visible:outline-accent ${fill === 'wrap' ? 'flex-[1_1_auto] justify-start' : fill ? 'flex-1 justify-center' : 'justify-center'} ${o.value === value ? 'bg-raised text-ink shadow-flat-strong' : 'bg-transparent text-muted'}`}
        >
          {o.icon ? <Icon name={o.icon} size="sm" /> : null}
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  );
}
