'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useEffectEvent } from 'react';
import { dropAddressParam } from '../record-link';

/**
 * Ссылка на окно «Мой профиль» из ответа ИИ (доработки 25.12.2026, П10): `?profile=1` — профиль,
 * `?profile=ai` — «Мой ИИ». Признак уходит из адреса: обновление страницы окно заново не открывает.
 */
export function ProfileLink({ onOpen }: { onOpen: (view: 'profile' | 'ai') => void }) {
  const value = useSearchParams().get('profile');
  const open = useEffectEvent((v: string) => {
    dropAddressParam('profile');
    onOpen(v === 'ai' ? 'ai' : 'profile');
  });
  useEffect(() => {
    if (value) open(value);
  }, [value]);
  return null;
}
