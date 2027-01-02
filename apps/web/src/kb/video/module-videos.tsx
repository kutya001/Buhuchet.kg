'use client';

import { videosByTab } from '@buhuchet/domain';
import { buttonClass, Modal, useWindow } from '@buhuchet/ui';
import { useT } from '../../l10n/provider';
import { useModuleVideos } from './video-help';
import { ItemProgress, VideoCover } from './video-parts';
import { useVideo } from './video-window';
import { closeModuleVideos, useModuleVideosRequest } from './module-videos-store';

/**
 * «Видео: Учёт» (доработки 02.01.2027, Ф6; прототип v229 `vidModGo`): у модуля несколько роликов и у них
 * есть вкладки — список, первым ролик открытой вкладки. Открывает его «Видео» в «?» модуля.
 */
export function ModuleVideosDialog() {
  const t = useT();
  const req = useModuleVideosRequest();
  const list = useModuleVideos(req?.module);
  if (!req) return null;
  return (
    <Modal
      open={req.open}
      onClose={closeModuleVideos}
      size="mid"
      title={t('video.tabs.title', { title: req.title })}
      sub={t('video.tabs.sub')}
      footer={<Footer />}
    >
      <div className="vh-l" data-module-videos={req.module}>
        {videosByTab(list, req.tabs, req.tab).map(({ video, place, here }) => (
          <Card
            key={video.id}
            video={video}
            place={place.kind === 'tab' ? place.label : t(`video.tabs.${place.kind}`)}
            here={here}
          />
        ))}
      </div>
    </Modal>
  );
}

function Card({
  video,
  place,
  here,
}: {
  video: ReturnType<typeof useModuleVideos>[number];
  place: string;
  here: boolean;
}) {
  const t = useT();
  const player = useVideo();
  return (
    <button
      type="button"
      className="vh-c"
      data-video-open={video.id}
      onClick={() => player.open(video.id)}
    >
      <VideoCover video={video} size="sm" isNew={video.isNew} />
      <span className="vh-t">
        <span className="text-muted">
          {place}
          {here ? ` · ${t('video.tabs.here')}` : null}
        </span>
        <b>{video.title}</b>
        <ItemProgress video={video} />
      </span>
    </button>
  );
}

function Footer() {
  const t = useT();
  const { close } = useWindow();
  return (
    <>
      <div className="grow" />
      <button type="button" className={buttonClass('cta')} onClick={close}>
        {t('btn.close')}
      </button>
    </>
  );
}
