'use client';

import { videoTime, type VideoGuide, type VideoSegment } from '@buhuchet/domain';
import type { VideoItem, VideoPlay } from '@buhuchet/shared';
import { Icon, Modal, Pill, useToast } from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ApiFailure } from '../../api-client';
import { closeSlot, openSlot, type DialogSlot } from '../../dialog-slot';
import { useT } from '../../l10n/provider';
import type { Translate } from '../../l10n/translate';
import { KB_STATE_KEY, kbArticlesQuery } from '../kb-data';
import { openVideo, refreshVideos, saveVideoProgress } from './video-data';
import { FooterButton, GoneWindow, VideoFooter } from './video-guest';
import { GuideLayout, SubtitlesSwitch, useGuide, VideoAbout } from './video-guide';
import { VideoProgress } from './video-parts';
import { PlayerHost } from './video-player';

/*
 * Окно видео (прототип v79 modules/video.js `vidOpen`): одно окно для всех видео — База знаний, «?»
 * модуля, статьи, новости, шаги уроков, лендинг. Крестик и Esc закрывают, нажатие мимо окна — нет. У
 * сотрудника секунды учитываются и сохраняются; у администратора платформы — нет (строка об этом);
 * у гостя лендинга и контрагента на его странице — только число запусков и процент для сводки.
 */

export interface VideoControls {
  /**
   * Открыть окно видео по коду. `start` — сразу с этой секунды, без вопроса «Продолжить с…» (кнопка
   * «Видео» у шага урока, прототип v220 `data-vat`).
   */
  open: (id: string, opts?: { start?: number | null }) => void;
}

export const VideoContext = createContext<VideoControls>({ open: () => {} });

export const useVideo = () => useContext(VideoContext);

function subLine(t: Translate, v: VideoItem): ReactNode {
  return (
    <>
      {t(`video.kind.${v.kind}`)}
      {v.module ? ` · ${v.moduleTitle}` : ''}
      {v.duration ? ` · ${videoTime(v.duration)}` : ''}
      {v.status === 'draft' ? (
        <>
          {' · '}
          <Pill size="sm">{t('video.draft')}</Pill>
        </>
      ) : v.off ? (
        <>
          {' · '}
          <Pill size="sm" tone="bad">
            {t('video.off')}
          </Pill>
        </>
      ) : null}
    </>
  );
}

interface OpenedSlot {
  video: VideoItem;
  play: VideoPlay;
  guide: VideoGuide;
  session: string | null;
  start: number | undefined;
}

/** Окно видео вошедшего пользователя. */
function UserVideoWindow({
  data,
  open,
  onClose,
  hrefOf,
  currentModule,
  openArticle,
  goTo,
}: {
  data: OpenedSlot;
  open: boolean;
  onClose: () => void;
  hrefOf: (module: string) => string | null;
  currentModule: string | null;
  openArticle: (id: string) => void;
  goTo: (href: string) => void;
}) {
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const { video: v, play, session, guide } = data;
  const view = useGuide(guide);
  const tracked = session !== null;
  const [line, setLine] = useState<{ segs: readonly VideoSegment[]; done: boolean }>({
    segs: v.view?.segs ?? [],
    done: !!v.view?.doneAt,
  });
  // У ссылки YouTube длительность бывает известна только с первого просмотра.
  const [duration, setDuration] = useState(v.duration);
  const articles = useQuery({ ...kbArticlesQuery, enabled: !!v.article }).data;
  const article = v.article ? articles?.find((a) => a.id === v.article) : undefined;
  const moduleHref =
    v.kind === 'instr' && v.module && v.module !== currentModule ? hrefOf(v.module) : null;
  const doneShown = useRef(!!v.view?.doneAt);

  const onSave = useCallback(
    (segs: VideoSegment[], pos: number, final: boolean) => {
      if (!session) return;
      void saveVideoProgress(v.id, session, segs, pos, final)
        .then((saved) => {
          if (saved.done && !doneShown.current) {
            doneShown.current = true;
            const step = saved.steps[0];
            toast(
              step
                ? t('video.done_step', { title: step.title })
                : t('video.done_toast', { title: v.title }),
              { icon: 'grad' },
            );
            if (saved.steps.length) void client.invalidateQueries({ queryKey: KB_STATE_KEY });
          }
          if (final || saved.done) refreshVideos(client);
        })
        .catch(() => {});
    },
    [session, v.id, v.title, toast, t, client],
  );

  const short =
    article && article.title.length > 34 ? `${article.title.slice(0, 32)}…` : article?.title;
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="wide"
      sticky
      noMax
      swipeHead
      title={v.title}
      sub={subLine(t, { ...v, duration })}
      footer={
        <VideoFooter>
          {article ? (
            <FooterButton
              icon="book"
              label={t('video.article', { title: short ?? '' })}
              onClick={(close) => {
                close();
                openArticle(article.id);
              }}
            />
          ) : null}
          {moduleHref ? (
            <FooterButton
              icon="right"
              label={t('video.go_module')}
              onClick={(_, leave) => {
                leave();
                goTo(moduleHref);
              }}
            />
          ) : null}
        </VideoFooter>
      }
    >
      <GuideLayout guide={guide} view={view}>
        <PlayerHost
          {...view.player}
          video={v}
          play={play}
          track={tracked ? 'user' : null}
          view={v.view}
          start={data.start}
          onSave={onSave}
          onInfo={(segs, done) => setLine({ segs, done })}
          onDuration={setDuration}
        />
        <div className="vid-i">
          <div className="vid-r">
            <div className="vid-l">
              {tracked ? (
                <VideoProgress duration={duration} segs={line.segs} done={line.done} you />
              ) : (
                <span className="inline-flex items-center gap-1.5 text-muted">
                  <Icon name="info" size="sm" />
                  {t('video.admin_note')}
                </span>
              )}
            </div>
            {guide.cues.length ? <SubtitlesSwitch view={view} /> : null}
          </div>
          <VideoAbout text={v.description} />
        </div>
      </GuideLayout>
    </Modal>
  );
}

/**
 * Окно видео в оболочке: `useVideo().open(id)` — из «?», вкладки «Видео», статей, новостей, уроков и
 * ссылки `#video/<код>`. Недоступно по модулям — уведомление; снято или удалено — окно «Видео снято с
 * публикации».
 */
export function useVideoRuntime(shell: {
  hrefOf: (module: string) => string | null;
  currentModule: string | null;
  openArticle: (id: string) => void;
  videoTabHref: string | null;
  goTo: (href: string) => void;
}): { controls: VideoControls; overlays: ReactNode } {
  const t = useT();
  const toast = useToast();
  const [slot, setSlot] = useState<DialogSlot<OpenedSlot> | null>(null);
  const [gone, setGone] = useState<DialogSlot<true> | null>(null);
  const open = useCallback(
    (id: string, opts?: { start?: number | null }) => {
      const start = opts?.start ?? undefined;
      void openVideo(id)
        .then((opened) => setSlot(openSlot({ ...opened, start })))
        .catch((err: unknown) => {
          if (err instanceof ApiFailure && err.status === 403) {
            toast(t('video.denied'), { icon: 'lock' });
          } else if (err instanceof ApiFailure && err.status === 404) {
            setGone(openSlot(true as const));
          } else {
            toast(t('video.load_error'), { bad: true, icon: 'alert' });
          }
        });
    },
    [toast, t],
  );
  const controls = useMemo(() => ({ open }), [open]);
  const overlays = (
    <>
      {slot ? (
        <UserVideoWindow
          key={`video-${slot.n}`}
          data={slot.data}
          open={slot.open}
          onClose={() => setSlot(closeSlot)}
          hrefOf={shell.hrefOf}
          currentModule={shell.currentModule}
          openArticle={shell.openArticle}
          goTo={shell.goTo}
        />
      ) : null}
      {gone ? (
        <GoneWindow
          key={`video-gone-${gone.n}`}
          open={gone.open}
          onClose={() => setGone(closeSlot)}
          allHref={shell.videoTabHref}
          goTo={shell.goTo}
        />
      ) : null}
    </>
  );
  return { controls, overlays };
}
