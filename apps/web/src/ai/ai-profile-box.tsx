'use client';

import { formatMomentRu } from '@buhuchet/domain';
import { Box, buttonClass, Hint, Icon, Pill } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useT } from '../l10n/provider';
import { aiMineQuery } from './ai-data';

/**
 * «Мой ИИ» в «Мой профиль» (доработки 25.12.2026, П3; прототип v221 `aiMyBox`): подключён ли Claude и сколько
 * предложений ждёт. Блока нет, пока подключение выключено или у роли нет права «Подключать свой ИИ».
 */
export function AiProfileBox({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  const mine = useQuery(aiMineQuery).data;
  if (!mine || mine.stop) return null;
  const live = mine.connections.find((c) => !c.closedAt);
  const waits = mine.waiting.length;
  return (
    <div data-profile-ai="">
      <Box title={t('ai.my.title')}>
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
