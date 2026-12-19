'use client';

import { isAdminValueDict } from '@buhuchet/domain';
import { ModuleStub } from '../shell/module-stub';
import { CalendarList } from './calendar-list';
import { GkedTab } from './gked-tab';
import { AvgWageTab } from './avg-wage-tab';
import { BikTab } from './bik-tab';
import { LawActsTab } from './law-acts-tab';
import { LoadsList } from './loads-list';
import { PdictsHead } from './pdicts-head';
import { PermsTab } from './perms-tab';
import { RoletplTab } from './roletpl-tab';
import { StatusesTab } from './statuses-tab';
import { TaxesTab } from './taxes-tab';
import { TemplatesTab } from './templates-tab';
import { PdictsRequestsNote } from '../requests/pdicts-requests';
import { ValueDictList } from './value-list';

/**
 * Админка → «Справочники платформы» (ТЗ «Админка» → «Справочники платформы»; прототип
 * admin/platform-dicts.js renderPDicts): над вкладкой — шапка справочника, под ней — список значений,
 * «Загрузки» из Excel или «Запросы» организаций. Вкладки, правку которых добавят следующие задачи,
 * пока показывают заглушку.
 */
export function PlatformDictsAdmin({ tabId }: { tabId: string }) {
  let body;
  if (tabId === 'requests') body = <PdictsRequestsNote />;
  else if (tabId === 'loads') body = <LoadsList />;
  else if (tabId === 'gked') body = <GkedTab />;
  else if (isAdminValueDict(tabId)) body = <ValueDictList key={tabId} dict={tabId} />;
  else if (tabId === 'taxes') body = <TaxesTab />;
  else if (tabId === 'acts') body = <LawActsTab />;
  else if (tabId === 'smz') body = <AvgWageTab />;
  else if (tabId === 'bik') body = <BikTab />;
  else if (tabId === 'calendar') body = <CalendarList />;
  else if (tabId === 'statuses') body = <StatusesTab />;
  else if (tabId === 'roletpl') body = <RoletplTab />;
  else if (tabId === 'perms') body = <PermsTab />;
  else if (tabId === 'templates') body = <TemplatesTab />;
  else body = <ModuleStub moduleId="pdicts" handleAdd={false} />;
  return (
    <div className="flex flex-col gap-3.5">
      <PdictsHead tabId={tabId} />
      {body}
    </div>
  );
}
