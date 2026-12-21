'use client';

import { Icon } from '@buhuchet/ui';

/**
 * «Страница не найдена» по адресу buhuchet.kg/<адрес> (доработки 20.12.2026, сайт П2 и П7; прототип v212
 * site-public.js `nf`): одна и та же у неизвестного адреса, неопубликованного, снятого и скрытого сайта —
 * по ответу нельзя узнать, есть ли организация с таким адресом. Знак платформы — как на экранах страницы
 * контрагента до кода.
 */
export function SiteNotFound({ title, text }: { title: string; text: string }) {
  return (
    <main
      data-site-nf=""
      className="flex min-h-dvh flex-col items-center bg-frame px-4 pt-6 pb-8 max-md:px-3 max-md:pt-3.5"
    >
      <div
        role="status"
        className="mt-[8vh] flex w-[min(420px,100%)] flex-col gap-3 rounded-2xl border border-line bg-raised px-6 py-[26px] shadow-pop max-md:mt-[4vh] max-md:px-[18px] max-md:py-[22px]"
      >
        <div className="flex items-center gap-2 text-[15px] text-accent">
          <Icon name="book" />
          <b>Buhuchet.kg</b>
        </div>
        <h1 className="m-0 text-[20px] font-[720]">{title}</h1>
        <p className="m-0 text-muted">{text}</p>
      </div>
    </main>
  );
}
