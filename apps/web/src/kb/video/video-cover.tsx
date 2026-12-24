'use client';

import { videoTime } from '@buhuchet/domain';
import { Icon, type IconName } from '@buhuchet/ui';
import { useState } from 'react';
import { useT } from '../../l10n/provider';
import './video.css';

/*
 * Рамка обложки 16:9 (прототип `vidCover`). Отдельно от `video-parts.tsx`: странице контрагента не нужен
 * реестр модулей со всеми их текстами (`apps/web/src/l10n/page-texts.test.ts`).
 */

/** Оттенок рисованной обложки — по коду видео (прототип `vidHue`). */
export function videoHue(key: string): number {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) % 360;
  return 190 + (h % 60);
}

/** Картинка или, если её нет, рисованная обложка со значком и названием; поверх — «▶» и длительность. */
export function CoverFrame({
  id,
  title,
  image,
  icon = 'film',
  size,
  isNew = false,
  play = true,
  duration,
  className = '',
}: {
  id: string;
  title: string;
  image: string | null;
  icon?: IconName;
  size?: 'sm' | 'xs';
  isNew?: boolean;
  play?: boolean;
  duration: number | null;
  className?: string;
}) {
  const t = useT();
  // Картинка не загрузилась (нет связи с YouTube, файл убран) — обложка рисуется, как без картинки.
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <span
      className={`vcv ${size ?? ''} ${className}`}
      style={{ ['--vh' as string]: videoHue(id || title) }}
    >
      {image && broken !== image ? (
        // Обложка — своё хранилище или i.ytimg.com; размеры задаёт рамка 16:9.
        <img src={image} alt="" loading="lazy" decoding="async" onError={() => setBroken(image)} />
      ) : (
        <span className="vcv-g" aria-hidden="true">
          <span className="vcv-ic">
            <Icon name={icon} />
          </span>
          <span className="vcv-t">{title}</span>
        </span>
      )}
      {play ? (
        <span className="vcv-p" aria-hidden="true">
          <Icon name="pl" />
        </span>
      ) : null}
      {duration ? <span className="vcv-d">{videoTime(duration)}</span> : null}
      {isNew ? <span className="vcv-n">{t('video.new')}</span> : null}
    </span>
  );
}
