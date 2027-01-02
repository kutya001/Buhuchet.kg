'use client';

import { formatMomentRu } from '@buhuchet/domain';
import { Box, buttonClass, Hint, Icon, Pill } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useT } from '../l10n/provider';
import { FeatureHelp } from '../org/feature-help';
import { aiMineQuery } from './ai-data';

/**
 * «Мой ИИ» в «Мой профиль» (доработки 25.12.2026, П3; прототип v224 `aiMyBox`): подключён ли Claude и сколько
 * предложений ждёт. Подключение выключено или у роли нет права — причина, видео и статья (версия 224, П3).
 */
export function AiProfileBox({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  const mine = useQuery(aiMineQuery).data;
  if (!mine) return null;
  const title = (
    <>
      {t('ai.my.title')}{' '}
      <FeatureHelp feature="ai" on={mine.stop === null} place={t('ai.my.title')} />
    </>
  );
  if (mine.stop) {
    return (
      <div data-profile-ai="off">
        <Box title={title}>
          <Hint>{mine.stop}</Hint>
        </Box>
      </div>
    );
  }
  const live = mine.connections.find((c) => !c.closedAt);
  const waits = mine.waiting.length;
  return (
    <div data-profile-ai="on">
      <Box title={title}>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="flex min-w-[200px] flex-1 flex-wrap items-center gap-2">
            {live ? (
              <>
                <Pill tone="ok" icon="check">
                  {t('ai.conn.on')}
                </Pill>
                <Hint>
                  {t('ai.my.box_on', {
                    имя: live.name,
                    время: formatMomentRu(new Date(live.lastAt)),
                  })}
                </Hint>
              </>
            ) : (
              <Hint>{t('ai.my.box_none')}</Hint>
            )}
            {waits ? (
              <Pill tone="warn" icon="hourglass">
                {t('ai.my.wait_n', { n: waits })}
              </Pill>
            ) : null}
          </span>
          <button
            type="button"
            data-profile-ai-open=""
            className={buttonClass(live ? 'default' : 'cta', 'sm')}
            onClick={onOpen}
          >
            <Icon name="spark" size="sm" />
            {t(live ? 'ai.my.open' : 'ai.my.connect')}
          </button>
        </div>
      </Box>
    </div>
  );
}
