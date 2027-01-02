'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useEffectEvent } from 'react';
import { dropAddressParam, linkedRecordId } from '../../record-link';
import { SiteAppealsWindowsHost } from '../../shell/lazy-windows';
import { openAppealCard } from './appeals-store';

/**
 * Окна обращений поверх любого экрана организации: карточка, «Закрыть обращение» и «Новый контрагент» из неё.
 * Ссылка из Telegram и строка колокольчика — `?appeal=<номер>`: карточка открывается, номер уходит из адреса.
 */
export function SiteAppealsHost() {
  const param = useSearchParams().get('appeal');
  const openLinked = useEffectEvent((value: string) => {
    dropAddressParam('appeal');
    const id = linkedRecordId(value);
    if (id) openAppealCard(id);
  });
  useEffect(() => {
    if (param) openLinked(param);
  }, [param]);
  return <SiteAppealsWindowsHost />;
}
