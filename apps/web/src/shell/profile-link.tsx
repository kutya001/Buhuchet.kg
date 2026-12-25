'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useEffectEvent } from 'react';
import { dropAddressParam } from '../record-link';

/**
 * Ссылка на окно «Мой профиль» из ответа ИИ (доработки 25.12.2026, П10): `?profile=1` — профиль,
 * `?profile=ai` — «Мой ИИ», `?profile=ai_log` — его журнал. Признак уходит из адреса: обновление страницы окно заново не открывает.
 */
export type ProfileView = 'profile' | 'ai' | 'ai_log';

export function ProfileLink({ onOpen }: { onOpen: (view: ProfileView) => void }) {
  const value = useSearchParams().get('profile');
  const open = useEffectEvent((v: string) => {
    dropAddressParam('profile');
    onOpen(v === 'ai' || v === 'ai_log' ? v : 'profile');
  });
  useEffect(() => {
    if (value) open(value);
  }, [value]);
  return null;
}
