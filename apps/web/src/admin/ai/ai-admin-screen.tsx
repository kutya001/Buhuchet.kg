'use client';

import { AiAdminLogTab } from '../../ai/ai-log-grid';
import { AiAccess } from './ai-access';
import { AiConnections } from './ai-connections';

/** Админка → «ИИ» (доработки 25.12.2026, П12; прототип v221 `admin/ai-admin.js`). */
export function AiAdminScreen({ tab }: { tab: string }) {
  if (tab === 'log') return <AiAdminLogTab />;
  return tab === 'acc' ? <AiAccess /> : <AiConnections />;
}
