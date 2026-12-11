'use client';

import { useEffect, useEffectEvent } from 'react';
import { useShell } from '../shell/context';
import { useDmAsk } from './ask-dialog';
import { CatalogTab } from './catalog-tab';
import { useLinkActions } from './link-dialogs';
import { LinksTab } from './links-tab';
import { ConsoleTab } from './console-tab';
import { OutTab } from './out-tab';
import { RequestsTab } from './requests-tab';
import { useTokenActions } from './token-dialogs';
import { TokensTab } from './tokens-tab';
import { useTemplateActions } from './tpl-actions';
import { TemplatesAdminTab } from './tpl-admin-tab';

/**
 * «Витрина данных» (доработки 20.11.2026: Витрина данных; прототип v155 `renderDm`, `dmTabs`, `dmAdd`):
 * «Вывод» (этап 2, П6–П7), «Шаблоны» — у организации каталог, у Админки — список шаблонов с окном
 * шаблона (этап 2, П7; методы — тред сборки, П3), «API Токены» (поток Т, этап 1, П14), у Админки
 * «Журнал запросов» (поток Т, этап 2, П11), у Админки «Консоль» (доработки 27.11.2026: консоль
 * запросов, этап 1, П4). «+ Добавить»:
 * у Админки «Шаблон» и «Токен», у организации «Токен» и «Попросить шаблон»; на вкладке «API Токены»
 * «Токен» открывает сама вкладка. «Ссылки» (доработки 11.12.2026: дашборды, блоки 5 и 6) — у организации
 * по праву «Выдавать ссылки на дашборды», у Админки — ссылки всех организаций; «+ Добавить» → «Ссылка» на
 * вкладке «Ссылки» открывает она сама.
 */
export function DmScreen({ tab }: { tab: string }) {
  const { access, addRequest, clearAddRequest } = useShell();
  const side = access.admin ? 'admin' : 'org';
  const tokens = useTokenActions(side);
  const ask = useDmAsk();
  const templates = useTemplateActions();
  const links = useLinkActions();
  const ownAdd =
    (tab === 'tok' && addRequest?.actionId === 'tok') ||
    (tab === 'lnk' && addRequest?.actionId === 'lnk');

  const request = addRequest?.moduleId === 'dm' && !ownAdd ? addRequest : null;
  const start = useEffectEvent((actionId: string) => {
    if (actionId === 'tok') void tokens.issue();
    if (actionId === 'lnk' && !access.admin) void links.issue();
    if (actionId === 'ask') ask.open();
    if (actionId === 'tpl' && access.admin) void templates.create();
  });
  useEffect(() => {
    if (!request) return;
    start(request.actionId);
    clearAddRequest();
  }, [request, clearAddRequest]);

  let body;
  if (tab === 'tok') body = <TokensTab side={side} />;
  else if (tab === 'lnk' && (access.admin || access.can('dmLinks')))
    body = <LinksTab side={side} />;
  else if (tab === 'log' && access.admin) body = <RequestsTab />;
  else if (tab === 'con' && access.admin)
    body = (
      <ConsoleTab
        toTemplate={templates.fromConsole}
        onTplConsole={(id) => void templates.toConsole(id)}
      />
    );
  else if (tab === 'tpl') {
    body = access.admin ? (
      <TemplatesAdminTab />
    ) : (
      <CatalogTab onAsk={ask.open} onToken={(id) => void tokens.issue(id)} />
    );
  } else body = <OutTab side={side} />;
  return (
    <>
      {body}
      {tab === 'tok' ? null : tokens.node}
      {tab === 'lnk' ? null : links.node}
      {ask.dialog}
      {templates.node}
    </>
  );
}
