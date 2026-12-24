'use client';

import { type VideoGuide, type VideoSegment } from '@buhuchet/domain';
import type { VideoPlay, VideoView } from '@buhuchet/shared';
import { PHONE_QUERY, useMediaQuery } from '@buhuchet/ui';
import { useEffect, useRef, type RefObject } from 'react';
import { useT } from '../../l10n/provider';
import type { Translate } from '../../l10n/translate';
import { mountPlayer, type PlayerControl, type PlayerTexts } from './player';
import { sendVideoMeta } from './video-data';
// Стили окна видео — здесь: плеер есть в каждом окне, в том числе у гостя лендинга и контрагента.
import './video.css';

/*
 * Плеер в окне видео: у сотрудника, гостя лендинга, контрагента на его странице и в Админке. Отдельно от
 * окна сотрудника (`video-window.tsx`): публичным страницам не нужны ни «База знаний», ни реестр модулей.
 */

/** Тексты плеера из словаря. */
export function playerTexts(t: Translate): PlayerTexts {
  return {
    watch: t('video.watch'),
    watchSpace: t('video.watch_space'),
    pause: t('video.pause'),
    timeline: t('video.timeline'),
    mute: t('video.mute'),
    unmute: t('video.unmute'),
    sound: t('video.sound'),
    volume: t('video.volume'),
    subtitles: t('video.subtitles'),
    rate: t('video.rate'),
    full: t('video.full'),
    unfull: t('video.unfull'),
    resumeTitle: t('video.resume.title'),
    resumeGo: (time) => t('video.resume.go', { time }),
    resumeZero: t('video.resume.zero'),
    errYt: t('video.err.yt'),
    errYtText: t('video.err.yt_text'),
    errNet: t('video.err.net'),
    retry: t('video.retry'),
  };
}

export interface WindowVideo {
  id: string;
  title: string;
  kind: 'instr' | 'pres';
  source: 'file' | 'yt';
  ytId: string | null;
  duration: number | null;
  description: string;
}

/**
 * Плеер в окне: создаётся один раз на окно. `report` — сообщать серверу длительность и «YouTube
 * недоступно» (вошедший; на лендинге и в предпросмотре формы — нет, у формы своя `onDuration`).
 */
export function PlayerHost({
  video,
  play,
  track,
  view,
  report = track !== 'guest',
  auto = true,
  start,
  onSave,
  onInfo,
  onStart,
  onGuestEnd,
  onDuration,
  guide,
  subtitles = false,
  onSubtitles,
  control: controlRef,
  onTick,
}: {
  video: WindowVideo;
  play: VideoPlay;
  track: 'user' | 'guest' | null;
  view: VideoView | null;
  report?: boolean;
  /** false — не запускать сразу (карточка видео в Админке). */
  auto?: boolean;
  /** Играть с этой секунды. */
  start?: number;
  onSave?: (segs: VideoSegment[], pos: number, final: boolean) => void;
  onInfo?: (segs: readonly VideoSegment[], done: boolean) => void;
  onStart?: () => void;
  onGuestEnd?: (pct: number) => void;
  onDuration?: (seconds: number) => void;
  /** Разделы (черты на шкале) и субтитры. */
  guide?: VideoGuide;
  subtitles?: boolean;
  onSubtitles?: (on: boolean) => void;
  /** Управление плеером снаружи: время и переход к разделу. */
  control?: RefObject<PlayerControl | null>;
  onTick?: (t: number) => void;
}) {
  const t = useT();
  const phone = useMediaQuery(PHONE_QUERY);
  const host = useRef<HTMLDivElement>(null);
  const ctl = useRef<PlayerControl | null>(null);
  // Обработчики — последние, плеер создаётся один раз на окно.
  const handlers = useRef({
    onSave,
    onInfo,
    onStart,
    onGuestEnd,
    onDuration,
    onTick,
    onSubtitles,
  });
  useEffect(() => {
    handlers.current = {
      onSave,
      onInfo,
      onStart,
      onGuestEnd,
      onDuration,
      onTick,
      onSubtitles,
    };
  });
  const ytReported = useRef(false);
  useEffect(() => ctl.current?.setSubtitles(subtitles), [subtitles]);

  useEffect(() => {
    if (!host.current) return;
    const control = mountPlayer(host.current, {
      video,
      source:
        play.kind === 'file' ? { kind: 'file', url: play.url } : { kind: 'yt', ytId: play.ytId },
      texts: playerTexts(t),
      track,
      initial: view ? { segs: view.segs, pos: view.pos, done: !!view.doneAt } : undefined,
      phone,
      auto,
      ...(start === undefined ? {} : { start }),
      marks: guide?.chapters.map((c) => c.start),
      cues: guide?.cues,
      subtitles,
      onSubtitles: onSubtitles && ((on) => handlers.current.onSubtitles?.(on)),
      onTick: (s) => handlers.current.onTick?.(s),
      onSave: (segs, pos, final) => handlers.current.onSave?.(segs, pos, final),
      onInfo: (segs, done) => handlers.current.onInfo?.(segs, done),
      onStart: () => handlers.current.onStart?.(),
      onGuestEnd: (pct) => handlers.current.onGuestEnd?.(pct),
      // Длительность и «YouTube недоступно» сообщает только вошедший (лендинг ничего не меняет).
      onDuration: (d) => {
        handlers.current.onDuration?.(d);
        if (report) sendVideoMeta(video.id, { duration: d });
      },
      onYt: !report
        ? undefined
        : (ok) => {
            if (ok && ytReported.current) return;
            ytReported.current = true;
            sendVideoMeta(video.id, { ytOk: ok });
          },
    });
    ctl.current = control;
    if (controlRef) controlRef.current = control;
    // Клавиши на ПК: пробел — пауза, ← → — на 5 секунд, пока фокус в этом окне и не в поле ввода.
    const onKey = (e: KeyboardEvent) => {
      if (phone || e.ctrlKey || e.metaKey || e.altKey) return;
      const dialog = host.current?.closest('[role="dialog"]');
      const target = e.target as HTMLElement | null;
      if (!dialog || !target || !dialog.contains(target)) return;
      if (target.closest('input:not([type=range]),select,textarea,[contenteditable]')) return;
      if (control.key(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      control.destroy();
      ctl.current = null;
      if (controlRef) controlRef.current = null;
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
    // Плеер — один на окно: окно с другим видео — новый ключ компонента.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={host} className="vid-p" />;
}
