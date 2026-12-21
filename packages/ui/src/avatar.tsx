'use client';

import { useState } from 'react';

/** Размеры кружка, точек: 18 — «Профиль» в левой панели, 26 — список, 30 — меню, 64 — карточка и профиль. */
export type AvatarSize = 18 | 26 | 30 | 64;

const SIZE_CLASS: Record<AvatarSize, string> = {
  18: 'h-[18px] w-[18px] text-[10px]',
  26: 'h-[26px] w-[26px] text-[10.5px]',
  30: 'h-[30px] w-[30px] text-[12px]',
  64: 'h-16 w-16 text-[26px]',
};

/**
 * Кружок с инициалами (прототип `.av.round`) или фото профиля (доработки 20.12.2026, П6; прототип v214
 * `empAva`, `.av.av-ph`): сотрудник в списке, карточке, меню и «Мой профиль». Инициалы считает экран
 * (`initials` из `@buhuchet/domain`); фото не загрузилось (ссылка устарела, файла нет) — снова инициалы.
 */
export function Avatar({
  initials,
  size = 26,
  src,
}: {
  initials: string;
  size?: AvatarSize;
  /** Адрес фото; null или пусто — инициалы. */
  src?: string | null;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const photo = src && broken !== src ? src : null;
  return (
    <span
      aria-hidden="true"
      data-avatar={photo ? 'photo' : 'initials'}
      className={`grid flex-none place-items-center overflow-hidden rounded-full bg-btn font-bold tracking-[0.02em] text-muted shadow-flat ${SIZE_CLASS[size]}`}
    >
      {photo ? (
        <img
          src={photo}
          alt=""
          className="block h-full w-full object-cover"
          onError={() => setBroken(photo)}
        />
      ) : (
        initials
      )}
    </span>
  );
}
