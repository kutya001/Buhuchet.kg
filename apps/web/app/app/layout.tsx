import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  MAX_COOKIE,
  NAV_COOKIE,
  parseMaxPrefs,
  parseNavHidden,
  parseTree,
  parseWide,
  TREE_COOKIE,
  WIDE_COOKIE,
} from '../../src/shell/prefs';
import { PageTexts } from '../../src/l10n/page-texts-server';
import { ProgramTexts } from '../../src/l10n/program-texts';
import { BrandIntro } from '../../src/shell/brand-intro';
import { RETURN_HEADER } from '../../src/auth/return-to';
import { appPathRedirect } from '../../src/shell/modules';
import { requestNow, requireMe } from '../../src/shell/server';
import { Shell } from '../../src/shell/shell';

/**
 * Страницы за входом: /app/<модуль>/<вкладка>. Кто вошёл и выбор на этом устройстве (свёрнутая левая
 * панель, «На всю ширину», раскрытые ветки, развёрнутые окна) читаются на сервере — страница сразу приходит с меню, без мигания; часы
 * первого показа — время сервера, дальше их ведут часы устройства. При каждом входе в программу (загрузка её
 * страницы или переход после входа) — заставка с логотипом, знак улетает в меню (прототип v78, buIntro).
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const me = await requireMe();
  // Только при загрузке страницы (`Sec-Fetch-Dest: document`): переход внутри сайта проверяет
  // страница модуля, а переход макета посреди такого перехода зацикливал запросы страницы.
  const head = await headers();
  const target =
    head.get('sec-fetch-dest') === 'document' ? appPathRedirect(me, head.get(RETURN_HEADER)) : null;
  if (target) redirect(target);
  const store = await cookies();
  return (
    <PageTexts page="program">
      <BrandIntro />
      <ProgramTexts>
        <Shell
          me={me}
          initialNavHidden={parseNavHidden(store.get(NAV_COOKIE)?.value)}
          initialWide={parseWide(store.get(WIDE_COOKIE)?.value)}
          initialOpen={parseTree(store.get(TREE_COOKIE)?.value, me.modules)}
          initialMax={parseMaxPrefs(store.get(MAX_COOKIE)?.value)}
          serverNow={requestNow()}
        >
          {children}
        </Shell>
      </ProgramTexts>
    </PageTexts>
  );
}
