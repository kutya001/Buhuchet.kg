'use client';

import { videoAt, videoTime, type VideoGuide } from '@buhuchet/domain';
import { linkButtonClass, reducedMotion, Segments, SWITCH_CLASS, useToast } from '@buhuchet/ui';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { useT } from '../../l10n/provider';
import type { PlayerControl } from './player';

/*
 * Просмотр видео с тайм-кодами (решение заказчика 23.12.2026; прототип v216 modules/video-guide.js):
 * рядом с плеером — разделы с пояснениями и текст видео, идущий раздел подсвечен, нажатие переводит
 * видео к нему; под картинкой — субтитры, если их
 * включили переключателем. Нет ни разделов, ни субтитров — окно видео обычное.
 */

export const hasGuide = (g: VideoGuide) => g.chapters.length > 0 || g.cues.length > 0;

/** Запомнить на этом устройстве (прототип `store`: `vid.cc`, `vid.all`). */
function useDeviceFlag(key: string): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return window.localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  });
  const save = (next: boolean) => {
    setOn(next);
    try {
      window.localStorage.setItem(key, next ? '1' : '0');
    } catch {
      // Память браузера закрыта (частное окно): выбор действует до закрытия окна.
    }
  };
  return [on, save];
}

interface GuideView {
  player: {
    guide: VideoGuide;
    subtitles: boolean;
    onSubtitles: (on: boolean) => void;
    control: RefObject<PlayerControl | null>;
    onTick: (t: number) => void;
  };
  subtitles: boolean;
  setSubtitles: (on: boolean) => void;
  /** Номер идущего раздела и последней начатой фразы; −1 — ещё нет. */
  chapter: number;
  cue: number;
  jump: (t: number) => void;
}

/** Связка плеера и списка разделов: что идёт сейчас и переход по нажатию. */
export function useGuide(guide: VideoGuide): GuideView {
  const t = useT();
  const toast = useToast();
  const control = useRef<PlayerControl | null>(null);
  // Выключены (по умолчанию) — решение заказчика 24.12.2026. Ключ новый: прежний `bh_vid_sub` хранил
  // «включено» версии 216 и не читается.
  const [subtitles, setSubtitles] = useDeviceFlag('bh_vid_cc');
  const [at, setAt] = useState({ chapter: -1, cue: -1 });
  const onTick = useCallback(
    (time: number) => {
      const chapter = videoAt(guide.chapters, time);
      const cue = videoAt(guide.cues, time);
      setAt((was) => (was.chapter === chapter && was.cue === cue ? was : { chapter, cue }));
    },
    [guide],
  );
  const jump = (time: number) => {
    if (control.current?.jump(time) === false) {
      toast(t('video.jump_yt'), { icon: 'alert', bad: true });
    }
  };
  return {
    player: { guide, subtitles, onSubtitles: setSubtitles, control, onTick },
    subtitles,
    setSubtitles,
    ...at,
    jump,
  };
}

/** Окно видео: с разделами или субтитрами — список рядом с видео, на узком экране — под ним. */
export function GuideLayout({
  guide,
  view,
  children,
}: {
  guide: VideoGuide;
  view: GuideView;
  children: ReactNode;
}) {
  const on = hasGuide(guide);
  return (
    <div className={`vid-w vid-m${on ? ' vid-g' : ''}`}>
      {children}
      {on ? <GuidePanel guide={guide} view={view} /> : null}
    </div>
  );
}

/** Человек сам прокрутил список — он не двигается ещё 6 секунд. */
const HAND_HOLD_MS = 6000;

function GuidePanel({ guide, view }: { guide: VideoGuide; view: GuideView }) {
  const t = useT();
  const { chapters, cues } = guide;
  const [tab, setTab] = useState<'ch' | 'tx'>(chapters.length ? 'ch' : 'tx');
  const [all, setAll] = useDeviceFlag('bh_vid_all');
  const panel = useRef<HTMLElement>(null);
  const hold = useRef(0);
  const current = tab === 'ch' ? view.chapter : view.cue;

  useEffect(() => {
    const el = panel.current;
    const body = el?.closest<HTMLElement>('[data-window-body]');
    const byHand = () => {
      hold.current = performance.now() + HAND_HOLD_MS;
    };
    const targets = [el, body].filter((x): x is HTMLElement => !!x);
    for (const x of targets) {
      x.addEventListener('wheel', byHand, { passive: true });
      x.addEventListener('touchmove', byHand, { passive: true });
    }
    return () => {
      for (const x of targets) {
        x.removeEventListener('wheel', byHand);
        x.removeEventListener('touchmove', byHand);
      }
    };
  }, []);

  // Идущий раздел остаётся на виду: прокручивается только список, а на узком экране — содержимое окна.
  // Окно открылось на первом разделе — ничего не прокручивается: сверху описание видео.
  const shown = useRef<{ key: string; current: number } | null>(null);
  useLayoutEffect(() => {
    const key = `${tab}:${current}`;
    const first = (shown.current?.current ?? -1) < 0;
    if (shown.current?.key === key) return;
    shown.current = { key, current };
    if (first || current < 0 || performance.now() < hold.current) return;
    const el = panel.current;
    const list = el?.querySelector<HTMLElement>('.vg-l');
    const item = list?.children[current];
    const body = el?.closest<HTMLElement>('[data-window-body]');
    if (!el || !list || !item) return;
    const own =
      list.scrollHeight > list.clientHeight + 4 && getComputedStyle(list).overflowY !== 'visible';
    const scroller = own ? list : body;
    if (!scroller) return;
    const a = item.getBoundingClientRect();
    const b = scroller.getBoundingClientRect();
    // На узком экране верх окна закрывает прилипшее видео.
    const video = el.parentElement?.querySelector('.vid-p')?.getBoundingClientRect();
    const top = own || !video ? b.top : Math.max(b.top, Math.min(video.bottom, b.bottom));
    if (a.top >= top && a.bottom <= b.bottom) return;
    scroller.scrollTo({
      top: Math.max(0, scroller.scrollTop + (a.top - top) - 12),
      behavior: reducedMotion() ? 'auto' : 'smooth',
    });
  }, [tab, current]);

  const go = (time: number) => {
    hold.current = 0;
    view.jump(time);
  };

  return (
    <aside ref={panel} className="vg" aria-label={t('video.guide.label')}>
      <div className="vg-in">
        <div className="vg-h">
          {chapters.length && cues.length ? (
            <Segments
              label={t('video.guide.switch')}
              value={tab}
              onChange={(next) => {
                hold.current = 0;
                setTab(next);
              }}
              options={[
                { value: 'ch', label: t('video.guide.chapters') },
                { value: 'tx', label: t('video.guide.text') },
              ]}
            />
          ) : (
            <b>{t(chapters.length ? 'video.guide.chapters' : 'video.guide.text_title')}</b>
          )}
          {tab === 'ch' ? (
            <button
              type="button"
              className={linkButtonClass()}
              aria-pressed={all}
              onClick={() => setAll(!all)}
            >
              {t(all ? 'video.guide.fold' : 'video.guide.all')}
            </button>
          ) : null}
        </div>
        {tab === 'ch' ? (
          <ol className={`vg-l${all ? ' all' : ''}`} data-vg="ch">
            {chapters.map((c, i) => (
              <li key={c.start} className={i === current ? 'on' : undefined}>
                <GuideRow start={c.start} current={i === current} onGo={go}>
                  <b>{c.title}</b>
                </GuideRow>
                <div className="vg-x">
                  <p>{c.text}</p>
                  {c.steps.length ? (
                    <ol>
                      {c.steps.map((s, n) => (
                        <li key={n}>{s}</li>
                      ))}
                    </ol>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <ol className="vg-l vg-tx" data-vg="tx">
            {cues.map((c, i) => (
              <li key={i} className={i === current ? 'on' : undefined}>
                <GuideRow start={c.start} current={i === current} onGo={go}>
                  {c.text}
                </GuideRow>
              </li>
            ))}
          </ol>
        )}
      </div>
    </aside>
  );
}

function GuideRow({
  start,
  current,
  onGo,
  children,
}: {
  start: number;
  current: boolean;
  onGo: (t: number) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="vg-c"
      aria-current={current ? 'true' : undefined}
      onClick={() => onGo(start)}
    >
      <span className="vg-t">{videoTime(start)}</span>
      <span className="vg-b">{children}</span>
    </button>
  );
}

/**
 * «Субтитры» под видео — на телефоне (в панели плеера там только значок) и у YouTube, где своей панели
 * нет; на ПК переключатель — в панели плеера.
 */
export function SubtitlesSwitch({ view, yt }: { view: GuideView; yt: boolean }) {
  const t = useT();
  return (
    <label className={`vid-sub${yt ? ' yt' : ''}`}>
      <input
        type="checkbox"
        role="switch"
        className={SWITCH_CLASS}
        checked={view.subtitles}
        onChange={(e) => view.setSubtitles(e.target.checked)}
        // После нажатия мышью фокус — на плеер: пробел снова ставит паузу.
        onClick={(e) => {
          if (!e.detail) return;
          const box = e.currentTarget
            .closest('[role="dialog"]')
            ?.querySelector<HTMLElement>('.vp-box');
          box?.focus({ preventScroll: true });
        }}
      />
      <span>{t('video.subtitles')}</span>
    </label>
  );
}

/** «О чём видео» — описание под плеером. */
export function VideoAbout({ text }: { text: string }) {
  const t = useT();
  if (!text) return null;
  return (
    <div className="vid-ab">
      <b>{t('video.about')}</b>
      <p className="vid-d">{text}</p>
    </div>
  );
}
