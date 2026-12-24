'use client';

import { isMenuModuleId, KB_MODULE_TITLES, videoTime } from '@buhuchet/domain';
import type { LandingVideo, LandingVideoOpened, PageVideo } from '@buhuchet/shared';
import { buttonClass, EmptyState, Icon, Modal, useToast, useWindow } from '@buhuchet/ui';
import { useCallback, useState, type ReactNode } from 'react';
import { ApiFailure } from '../../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../../dialog-slot';
import { useT } from '../../l10n/provider';
import { landingPlay, landingStart, landingWatched } from './video-data';
import { GuideLayout, hasGuide, SubtitlesSwitch, useGuide, VideoAbout } from './video-guide';
import { PlayerHost } from './video-player';

/*
 * Окно видео без входа — лендинг и «Помощь» на странице контрагента (прототип `vidOpen(id, {guest:true})`),
 * и общее с окном сотрудника: нижняя строка и «Видео снято с публикации».
 */

export function VideoFooter({ children }: { children?: ReactNode }) {
  const t = useT();
  const { close } = useWindow();
  return (
    <>
      {children}
      <div className="flex-1" />
      <button type="button" className={buttonClass('cta')} onClick={close}>
        {t('video.close')}
      </button>
    </>
  );
}

export function FooterButton({
  icon,
  label,
  onClick,
}: {
  icon: 'book' | 'right' | 'film';
  label: string;
  onClick: (close: () => void, leave: () => void) => void;
}) {
  const { close, leave } = useWindow();
  return (
    <button type="button" className={buttonClass('ghost')} onClick={() => onClick(close, leave)}>
      <Icon name={icon} size="sm" />
      {label}
    </button>
  );
}

/** «Видео снято с публикации» (прототип: видео нет, удалено или снято). */
export function GoneWindow({
  open,
  onClose,
  text,
  allHref,
  goTo,
}: {
  open: boolean;
  onClose: () => void;
  text?: string;
  allHref: string | null;
  goTo: (href: string) => void;
}) {
  const t = useT();
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="narrow"
      noMax
      title={t('video.gone.title')}
      footer={
        <VideoFooter>
          {allHref ? (
            <FooterButton
              icon="film"
              label={t('video.all')}
              onClick={(_, leave) => {
                leave();
                goTo(allHref);
              }}
            />
          ) : null}
        </VideoFooter>
      }
    >
      <EmptyState icon="film" title={t('video.gone.title')} text={text ?? t('video.gone.text')} />
    </Modal>
  );
}

/** Видео без входа: у лендинга — с видом и модулем, у страницы контрагента — без них. */
type GuestVideo = PageVideo & Partial<Pick<LandingVideo, 'kind' | 'module'>>;

/** Откуда брать видео без входа и куда сообщать о просмотре. */
export interface GuestVideoSource {
  play: (id: string) => Promise<LandingVideoOpened>;
  started: (id: string) => void;
  /** Окно закрыто: сколько процентов проигралось. */
  watched: (id: string, pct: number) => void;
  /** Видео больше не отдаётся (сняли, страница закрылась) — текст окна и что сделать, когда его закроют. */
  goneText?: string;
  onGone?: () => void;
}

const LANDING: GuestVideoSource = {
  play: landingPlay,
  started: landingStart,
  watched: landingWatched,
};

/**
 * Окно видео без входа (прототип `vidOpen(id, {guest:true})`, на странице контрагента — ещё `client:true`):
 * без строки просмотра и кнопок статьи и модуля; запуск и досмотренный процент уходят в сводку «Гости
 * лендинга и контрагенты».
 */
export function useGuestVideo(
  videos: readonly GuestVideo[],
  source: GuestVideoSource = LANDING,
): {
  open: (id: string) => void;
  overlay: ReactNode;
} {
  const t = useT();
  const toast = useToast();
  const [slot, setSlot] = useState<GuestSlot | null>(null);
  const [gone, setGone] = useState<DialogSlot<true> | null>(null);
  const open = useCallback(
    (id: string) => {
      const video = videos.find((x) => x.id === id);
      if (!video) return;
      void source
        .play(id)
        .then((opened) => setSlot(openSlot({ video, ...opened })))
        .catch((err: unknown) => {
          // Видео сняли, пока страница была открыта, — окно «Видео снято с публикации» (прототип `vidOpen`).
          if (err instanceof ApiFailure && err.status === 404) {
            setGone(openSlot(true as const));
          } else toast(t('video.load_error'), { bad: true, icon: 'alert' });
        });
    },
    [videos, source, toast, t],
  );
  const overlay = (
    <>
      {slot ? (
        <GuestWindow
          key={`guest-video-${slot.n}`}
          slot={slot}
          source={source}
          onClose={() => setSlot(closeSlot)}
        />
      ) : null}
      {gone ? (
        <GoneWindow
          key={`guest-gone-${gone.n}`}
          open={gone.open}
          onClose={() => {
            setGone(closeSlot);
            source.onGone?.();
          }}
          text={source.goneText}
          allHref={null}
          goTo={() => {}}
        />
      ) : null}
    </>
  );
  return { open, overlay };
}

type GuestSlot = DialogSlot<{ video: GuestVideo } & LandingVideoOpened>;

function GuestWindow({
  slot,
  source,
  onClose,
}: {
  slot: GuestSlot;
  source: GuestVideoSource;
  onClose: () => void;
}) {
  const t = useT();
  const { video: v, play, guide } = slot.data;
  const view = useGuide(guide);
  return (
    <Modal
      open={slot.open}
      onClose={onClose}
      kind="card"
      size="wide"
      sticky
      noMax
      swipeHead
      title={v.title}
      sub={`${v.kind ? t(`video.kind.${v.kind}`) : t('video.client_kind')}${v.module && isMenuModuleId(v.module) ? ` · ${t(KB_MODULE_TITLES[v.module])}` : ''}${v.duration ? ` · ${videoTime(v.duration)}` : ''}`}
      footer={<VideoFooter />}
    >
      <GuideLayout guide={guide} view={view}>
        <PlayerHost
          {...view.player}
          video={{ ...v, kind: v.kind ?? 'pres' }}
          play={play}
          track="guest"
          view={null}
          onStart={() => source.started(v.id)}
          onGuestEnd={(pct) => source.watched(v.id, pct)}
        />
        {v.description || hasGuide(guide) ? (
          <div className="vid-i">
            {guide.cues.length ? (
              <div className="vid-r">
                <div className="vid-l" />
                <SubtitlesSwitch view={view} />
              </div>
            ) : null}
            <VideoAbout text={v.description} />
          </div>
        ) : null}
      </GuideLayout>
    </Modal>
  );
}
