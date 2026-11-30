'use client';

import { Segments } from '@buhuchet/ui';
import type { ReactNode } from 'react';
import { VideoViewsTab } from '../kb/video/video-views';
import { useT } from '../l10n/provider';
import { tabSubs } from '../shell/modules';
import { tabSubStore, useTabSub, useTabSubParam } from '../shell/tab-sub';
import { KbAdmArtsTab } from './kbadm-arts';
import { KbAdmCpPageTab } from './kbadm-cppage';
import { KbAdmNewsTab } from './kbadm-io';
import { KbAdmLevelsTab } from './kbadm-levels';
import { KbAdmShowsTab } from './kbadm-shows';
import { KbAdmStepsTab } from './kbadm-steps';
import { KbAdmVideoTab } from './kbadm-video';

/** Раздел вкладки с подписью и подсказкой из словаря (прототип v170 `KBA_SEG`). */
type Sub = 'steps' | 'shows' | 'list' | 'views';

/**
 * Переключатель разделов над вкладкой (прототип v170 `kbaSub`, `.row.kba-sub`): «Шаги / Показы» в
 * «Уроках», «Список / Просмотры» в «Видео»; справа — что в разделе.
 */
function SubRow({ tab, sub }: { tab: string; sub: Sub }) {
  const t = useT();
  const subs = tabSubs('kbadm', tab) as readonly Sub[];
  return (
    <div className="flex flex-wrap items-center gap-2.5" data-kba-sub={sub}>
      <Segments
        label={t('kbadm.seg.label')}
        value={sub}
        onChange={(v) => tabSubStore.set('kbadm', tab, v)}
        options={subs.map((k) => ({
          value: k,
          label: t(`kbadm.seg.${k}`),
          title: t(`kbadm.seg.${k}.hint`),
        }))}
      />
      <span className="min-w-0 flex-[1_1_320px] text-[12.5px] text-muted">
        {t(`kbadm.seg.${sub}.hint`)}
      </span>
    </div>
  );
}

/**
 * Админка → «Материалы для пользователей» (доработки 29.11.2026, блок 6; прототип v170
 * admin/kb-content.js): 6 вкладок в группах «Обучение», «Публикации», «Контрагенты»; прежние вкладки
 * «Показы» и «Просмотры видео» — разделами «Уроков» и «Видео».
 */
export function KbAdmScreen({ tab }: { tab: string }) {
  useTabSubParam('kbadm', tab);
  const sub = useTabSub('kbadm', tab) as Sub | null;
  const withSub = (body: ReactNode) => (
    <div className="flex flex-col gap-3">
      {sub ? <SubRow tab={tab} sub={sub} /> : null}
      {body}
    </div>
  );
  if (tab === 'steps') return withSub(sub === 'shows' ? <KbAdmShowsTab /> : <KbAdmStepsTab />);
  if (tab === 'video')
    return withSub(sub === 'views' ? <VideoViewsTab admin /> : <KbAdmVideoTab />);
  if (tab === 'levels') return <KbAdmLevelsTab />;
  if (tab === 'arts') return <KbAdmArtsTab />;
  if (tab === 'news') return <KbAdmNewsTab />;
  if (tab === 'cppage') return <KbAdmCpPageTab />;
  return <KbAdmStepsTab />;
}
