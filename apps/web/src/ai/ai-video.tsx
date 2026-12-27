'use client';

import { buttonClass, Icon, linkButtonClass } from '@buhuchet/ui';
import { useKb } from '../kb/kb-provider';
import { useCatalogVideo } from '../kb/video/video-help';
import { useVideo } from '../kb/video/video-window';
import { useT } from '../l10n/provider';

/** Ролик «Как работать с Claude» и статья «Подключение ИИ». */
const VIDEO = 'vd-claude';
const ARTICLE = 'a_ai';

/**
 * «Как подключить: видео» и статья рядом (версия 224, П3; прототип `aiVidHtml`): в настройках организации, во вкладке
 * «Журнал ИИ» и в «Мой ИИ», в том числе при выключенном ИИ. Видео снято или закрыто — остаётся статья.
 */
export function AiVideoLinks() {
  const t = useT();
  const kb = useKb();
  const player = useVideo();
  const video = useCatalogVideo(VIDEO);
  return (
    <div data-ai-video="" className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {video ? (
        <button
          type="button"
          data-ai-video-open=""
          className={buttonClass('default', 'sm')}
          onClick={() => player.open(video.id)}
        >
          <Icon name="pl" size="sm" />
          {t('ai.vid.open')}
        </button>
      ) : null}
      <button
        type="button"
        data-ai-article=""
        className={linkButtonClass()}
        onClick={() => kb.openArticle({ id: ARTICLE })}
      >
        <Icon name="book" size="sm" />
        {t('ai.vid.article')}
      </button>
    </div>
  );
}
