'use client';

import { pluralForm } from '@buhuchet/domain';
import { linkButtonClass, Note } from '@buhuchet/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useT } from '../l10n/provider';
import { presetHref } from '../lists/preset';
import { adminRequestCountsQuery } from './requests-data';

/**
 * Админка → «Справочники платформы» → «Запросы» (доработки 28.11.2026: запросы пользователей, блок 6;
 * прототип v169 `renderPDicts`): запросы теперь в модуле «Запросы»; ссылка — новые запросы на
 * добавление (вкладка «Новые» с фильтром «Вид: Добавить в справочник»).
 */
export function PdictsRequestsNote() {
  const t = useT();
  const router = useRouter();
  const counts = useQuery(adminRequestCountsQuery);
  const n = counts.data?.dictNew ?? 0;
  return (
    <Note icon="msg">
      <span data-pdicts-rq="">
        {t('rq.pdicts.note')}{' '}
        <button
          type="button"
          data-pdicts-rq-link=""
          className={linkButtonClass()}
          onClick={() =>
            router.push(presetHref('reqs', 'new', { kind: { type: 'enum', vals: ['dict'] } }))
          }
        >
          {t(pluralForm(n) === 'one' ? 'rq.pdicts.link_one' : 'rq.pdicts.link', { n })}
        </button>
      </span>
    </Note>
  );
}
