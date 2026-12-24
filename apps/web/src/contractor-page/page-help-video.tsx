'use client';

import { videoTime } from '@buhuchet/domain';
import { LandingVideoOpened, type PageVideo, type PageVideoSeenInput } from '@buhuchet/shared';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { apiFailure } from '../api-client';
import { CoverFrame } from '../kb/video/video-cover';
import { useGuestVideo, type GuestVideoSource } from '../kb/video/video-guest';
import { useT } from '../l10n/provider';
import type { PageAddress } from './page-telegram';

/*
 * «Видео» в «Помощи» страницы контрагента (решение заказчика 24.12.2026; прототип v220 modules/cp-help.js,
 * `vidClient`): обложка, название, длительность; нажатие открывает то же окно видео, что на лендинге, поверх
 * «Помощи», после закрытия остаётся «Помощь». Запросы идут под адрес страницы: только туда браузер
 * отправляет cookie, открытую по коду.
 */

const videoPath = (a: PageAddress, id: string, what: 'cover' | 'play' | 'seen') =>
  `/${a.slug}/inn/${a.inn}/videos/${encodeURIComponent(id)}/${what}`;

/** Счёт просмотра без имён: запрос доживёт до ответа и при закрытии страницы. */
function sendSeen(a: PageAddress, id: string, seen: PageVideoSeenInput) {
  void fetch(videoPath(a, id, 'seen'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(seen),
    keepalive: true,
  }).catch(() => undefined);
}

export function PageHelpVideos({
  videos,
  address,
}: {
  videos: readonly PageVideo[];
  address: PageAddress;
}) {
  const t = useT();
  const router = useRouter();
  const source = useMemo<GuestVideoSource>(
    () => ({
      play: async (id) => {
        const res = await fetch(videoPath(address, id, 'play'));
        if (!res.ok) throw await apiFailure(res);
        return LandingVideoOpened.parse(await res.json());
      },
      started: (id) => sendSeen(address, id, { start: true }),
      watched: (id, pct) =>
        sendSeen(address, id, { pct: Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10 }),
      goneText: t('video.client_gone'),
      // Видео сняли или страница закрылась (код сменили) — страница покажет, как есть сейчас. Обновляется
      // после закрытия окна: с последним видео из «Помощи» уходит весь блок, а с ним и окно.
      onGone: () => router.refresh(),
    }),
    [address, router, t],
  );
  const { open, overlay } = useGuestVideo(videos, source);
  return (
    <>
      <div className="pgh-vid" data-pub-help-videos="">
        {videos.map((v) => (
          <button
            key={v.id}
            type="button"
            className="vh-c"
            data-pub-help-video={v.id}
            onClick={() => open(v.id)}
          >
            {/* Без своей обложки — рисованная: к YouTube страница обращается только в окне видео. */}
            <CoverFrame
              id={v.id}
              title={v.title}
              image={v.cover ? videoPath(address, v.id, 'cover') : null}
              size="sm"
              duration={v.duration}
            />
            <span className="vh-t">
              <b>{v.title}</b>
              <span className="text-muted">{videoTime(v.duration)}</span>
            </span>
          </button>
        ))}
      </div>
      {overlay}
    </>
  );
}
