'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Ключ повтора окна денег (аудит 06.12, Н-4 и Н-82): новый при каждом открытии окна, один и тот же у
 * повторных нажатий «Сохранить» в этом открытии. Повтор запроса после обрыва связи сервер узнаёт по
 * ключу и не пишет вторую запись.
 */
export function useRequestKey(open: boolean): string {
  const [key, setKey] = useState(() => crypto.randomUUID());
  const was = useRef(open);
  useEffect(() => {
    if (open && !was.current) setKey(crypto.randomUUID());
    was.current = open;
  }, [open]);
  return key;
}
