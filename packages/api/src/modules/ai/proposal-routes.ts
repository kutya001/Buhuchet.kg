import { createRoute, type RouteHandler } from '@hono/zod-openapi';
import type { AiCaller } from '@buhuchet/db';
import {
  AiMessageCopied,
  AiMessageSent,
  AiMessageTexts,
  AiProposal,
  AiProposalAccept,
  AiProposalAccepted,
  AiProposalParam,
} from '@buhuchet/shared';
import type { Context } from 'hono';
import type { z } from 'zod';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import { error } from '../org/profile';
import { proposalKindOf as kindOf } from './proposal-kinds';
import { acceptTexts, copyText, proposalMessages, sendTexts } from './proposal-message';
import {
  acceptProposal,
  proposalView,
  rejectProposal,
  restoreProposal,
  sessionCaller,
} from './proposals';

/*
 * Окно «Предложение от ИИ» (доработки 25.12.2026, П6, П11). Сотруднику и администратору платформы: видит и
 * решает только тот, чей ИИ прислал предложение; чужое — 404, владельцу организации тоже. Сам ИИ этих методов
 * не зовёт: «Принять» нажимает человек.
 */

const tags = ['ai'];
const json = <S extends z.ZodType>(schema: S) => ({ 'application/json': { schema } });
const body = <S extends z.ZodType>(schema: S) => ({ required: true, content: json(schema) });

const failures = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Подключение ИИ выключено, раздел закрыт или нет права', content: error },
  404: { description: 'Нет такого предложения или оно чужое', content: error },
} as const;

/** Решает человек с экрана: запрос инструмента ИИ сюда не проходит. */
export function callerOf(deps: ApiDeps, c: Context<AppEnv>): Promise<AiCaller> {
  const session = c.get('session');
  if (!session || session.via) return apiFail(403, 'forbidden', 'Нет права на это действие');
  return sessionCaller(deps, session, c.get('access'));
}

const view = (deps: ApiDeps, caller: AiCaller, id: string) =>
  proposalView(deps, caller, kindOf, id, proposalMessages);

export const proposalRoute = createRoute({
  method: 'get',
  path: '/ai/proposals/{id}',
  tags,
  summary: 'Предложение от ИИ: «Было / Станет» и что мешает принять строку',
  request: { params: AiProposalParam },
  responses: {
    200: { description: 'Предложение', content: json(AiProposal) },
    ...failures,
  },
});

export const proposalHandler =
  (deps: ApiDeps): RouteHandler<typeof proposalRoute, AppEnv> =>
  async (c) =>
    c.json(await view(deps, await callerOf(deps, c), c.req.valid('param').id), 200);

export const acceptRoute = createRoute({
  method: 'post',
  path: '/ai/proposals/{id}/accept',
  tags,
  summary: '«Принять»: записать отмеченные строки; второе нажатие ничего не меняет',
  request: { params: AiProposalParam, body: body(AiProposalAccept) },
  responses: {
    200: { description: 'Сколько строк записано', content: json(AiProposalAccepted) },
    400: { description: 'Неверные данные', content: error },
    ...failures,
    409: { description: 'Сообщение клиенту принимают по шагам', content: error },
  },
});

export const acceptHandler =
  (deps: ApiDeps): RouteHandler<typeof acceptRoute, AppEnv> =>
  async (c) => {
    const { id } = c.req.valid('param');
    const caller = await callerOf(deps, c);
    const { written, why } = await acceptProposal(
      deps,
      caller,
      kindOf,
      id,
      c.req.valid('json').lines,
    );
    return c.json({ written, why, proposal: await view(deps, caller, id) }, 200);
  };

export const rejectRoute = createRoute({
  method: 'post',
  path: '/ai/proposals/{id}/reject',
  tags,
  summary: '«Отклонить»: ничего не записано и не отправлено',
  request: { params: AiProposalParam },
  responses: {
    200: { description: 'Предложение', content: json(AiProposal) },
    ...failures,
  },
});

export const rejectHandler =
  (deps: ApiDeps): RouteHandler<typeof rejectRoute, AppEnv> =>
  async (c) => {
    const { id } = c.req.valid('param');
    const caller = await callerOf(deps, c);
    await rejectProposal(deps, caller, kindOf, id);
    return c.json(await view(deps, caller, id), 200);
  };

export const restoreRoute = createRoute({
  method: 'post',
  path: '/ai/proposals/{id}/restore',
  tags,
  summary: '«Вернуть прежний текст» статьи, которую поправили через ИИ; второй раз не возвращает',
  request: { params: AiProposalParam },
  responses: {
    200: { description: 'Предложение', content: json(AiProposal) },
    ...failures,
    409: {
      description: 'Уже возвращено, статью правили позже или возвращать нечего',
      content: error,
    },
  },
});

export const restoreHandler =
  (deps: ApiDeps): RouteHandler<typeof restoreRoute, AppEnv> =>
  async (c) => {
    const { id } = c.req.valid('param');
    const caller = await callerOf(deps, c);
    await restoreProposal(deps, caller, kindOf, id);
    return c.json(await view(deps, caller, id), 200);
  };

export const textRoute = createRoute({
  method: 'post',
  path: '/ai/proposals/{id}/text',
  tags,
  summary: '«Принять текст» сообщения клиенту: шаг 1 из 2, ничего не уходит',
  request: { params: AiProposalParam, body: body(AiMessageTexts) },
  responses: {
    200: { description: 'Предложение', content: json(AiProposal) },
    400: { description: 'Пустой или длинный текст; никто не выбран', content: error },
    ...failures,
    409: { description: 'Предложение уже закрыто или это не сообщение', content: error },
  },
});

export const textHandler =
  (deps: ApiDeps): RouteHandler<typeof textRoute, AppEnv> =>
  async (c) => {
    const { id } = c.req.valid('param');
    const caller = await callerOf(deps, c);
    await acceptTexts(deps, caller, kindOf, id, c.req.valid('json'));
    return c.json(await view(deps, caller, id), 200);
  };

export const sendRoute = createRoute({
  method: 'post',
  path: '/ai/proposals/{id}/send',
  tags,
  summary: '«Отправить» принятый текст в Telegram клиента: шаг 2 из 2, второй раз не уходит',
  request: { params: AiProposalParam },
  responses: {
    200: { description: 'Кому ушло и почему не всем', content: json(AiMessageSent) },
    ...failures,
    409: { description: 'Это не сообщение клиенту', content: error },
  },
});

export const sendHandler =
  (deps: ApiDeps): RouteHandler<typeof sendRoute, AppEnv> =>
  async (c) => {
    const { id } = c.req.valid('param');
    const caller = await callerOf(deps, c);
    const done = await sendTexts(deps, caller, kindOf, id);
    return c.json({ ...done, proposal: await view(deps, caller, id) }, 200);
  };

export const copiedRoute = createRoute({
  method: 'post',
  path: '/ai/proposals/{id}/copied',
  tags,
  summary: '«Скопировать текст»: клиента без Telegram сотрудник известит сам',
  request: { params: AiProposalParam, body: body(AiMessageCopied) },
  responses: {
    200: { description: 'Предложение', content: json(AiProposal) },
    400: { description: 'Неверные данные', content: error },
    ...failures,
    409: { description: 'Это не сообщение клиенту', content: error },
  },
});

export const copiedHandler =
  (deps: ApiDeps): RouteHandler<typeof copiedRoute, AppEnv> =>
  async (c) => {
    const { id } = c.req.valid('param');
    const caller = await callerOf(deps, c);
    await copyText(deps, caller, kindOf, id, c.req.valid('json').line);
    return c.json(await view(deps, caller, id), 200);
  };
