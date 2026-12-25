import type { McpServer } from '@modelcontextprotocol/server';
import type { AiCaller } from '@buhuchet/db';
import type { Tr } from './tool';

/**
 * Готовые просьбы (доработки 25.12.2026, П8; прототип v221 `AI_ASKS`, `AIA_ASKS`): в Claude они в списке «+».
 * Просьба — только слова сотрудника; что ответить и что можно, решают инструменты и права.
 */
const STAFF = ['due', 'nosum', 'msg', 'sum', 'day', 'base'] as const;
const ADMIN = ['fail', 'reqs', 'reply', 'leads'] as const;

export function registerAiPrompts(server: McpServer, caller: AiCaller, t: Tr): void {
  for (const id of caller.isPlatformAdmin ? ADMIN : STAFF) {
    const title = t(`ai.ask.${id}.t`);
    server.registerPrompt(id, { title, description: t(`ai.ask.${id}.q`) }, () => ({
      messages: [{ role: 'user', content: { type: 'text', text: t(`ai.ask.${id}.q`) } }],
    }));
  }
}
