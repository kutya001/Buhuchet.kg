import { createRoute, z, type RouteHandler } from '@hono/zod-openapi';
import { kbCatalog, kbMarkArticleRead, kbReadArticles, kbScreenUi, type Tx } from '@buhuchet/db';
import {
  kbArticleBlocks,
  kbArticleLearn,
  kbArticleText,
  kbProgramSteps,
  kbScreenBlocks,
  kbStepArticle,
  type KbAccess,
  type KbBlock,
  type PermissionId,
  type KbArticleDef,
} from '@buhuchet/domain';
import {
  ApiError,
  KbArticle,
  KbArticleList,
  KbArticleReadRequest,
  KbArticleReadResult,
  KbCode,
} from '@buhuchet/shared';
import type { ApiDeps } from '../../deps';
import type { AppEnv } from '../../env';
import { apiFail } from '../../errors';
import {
  asLearner,
  markSteps,
  offArticles,
  programContext,
  visibleArticles,
  type KbLearner,
} from './state';

const error = { 'application/json': { schema: ApiError } };
const params = z.object({ id: KbCode });
const common = {
  401: { description: 'Нет входа', content: error },
  403: { description: 'Сотрудник организации или администратор платформы', content: error },
} as const;

export const kbArticlesRoute = createRoute({
  method: 'get',
  path: '/kb/articles',
  tags: ['kb'],
  summary: 'Статьи «Базы знаний»',
  responses: {
    200: {
      description:
        'Статьи, видные пользователю (режим, модули меню, права, функции), с текстом без разметки для поиска',
      content: { 'application/json': { schema: KbArticleList } },
    },
    ...common,
  },
});

/**
 * Вкладка «Статьи» (прототип renderKB → arts): поиск по названию и тексту идёт на экране — статей
 * немного, текст без разметки приходит сразу. Статьи о модулях не из меню и о модулях, которых ещё
 * нет, не отдаются.
 */
export function kbArticlesHandler(deps: ApiDeps): RouteHandler<typeof kbArticlesRoute, AppEnv> {
  return async (c) => {
    const items = await asLearner(deps, c, async (tx, learner) => {
      const read = await kbReadArticles(tx, learner.userId);
      const item = (a: KbArticleDef, off: boolean) => ({
        id: a.id,
        section: a.sec,
        title: a.t,
        module: a.mod ?? null,
        text: off ? '' : kbArticleText(a.html),
        read: read.has(a.id),
        off,
      });
      return [
        ...(await visibleArticles(tx, learner.access)).map((a) => item(a, false)),
        ...(await offArticles(tx, learner)).map((a) => item(a, true)),
      ];
    });
    return c.json({ items }, 200);
  };
}

export const kbArticleRoute = createRoute({
  method: 'get',
  path: '/kb/articles/{id}',
  tags: ['kb'],
  summary: 'Статья целиком',
  request: { params },
  responses: {
    200: {
      description: 'Статья блоками (без HTML) и описания экранов модулей из справочника kbUi',
      content: { 'application/json': { schema: KbArticle } },
    },
    ...common,
    404: { description: 'Статьи нет или она не видна пользователю', content: error },
  },
});

/** Что открывается окном: видные статьи, а владельцу — и статьи выключенных функций. */
const openArticles = async (tx: Tx, learner: KbLearner): Promise<KbArticleDef[]> => [
  ...(await visibleArticles(tx, learner.access)),
  ...(await offArticles(tx, learner)),
];

/**
 * Окно статьи (прототип kbArtDlg): текст — блоками, разметку из справочника на страницу не вставляем;
 * метка описания экрана разворачивается из `kbUi` (как в «Показать как»).
 */
export function kbArticleHandler(deps: ApiDeps): RouteHandler<typeof kbArticleRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = await asLearner(deps, c, async (tx, learner) => {
      const article = (await openArticles(tx, learner)).find((a) => a.id === id);
      if (!article) apiFail(404, 'not_found', 'Статья не найдена');
      const read = await kbReadArticles(tx, learner.userId);
      return articleBody(tx, article, read.has(article.id), learner.access);
    });
    return c.json(body, 200);
  };
}

/**
 * Статья для окна (прототип kbArtHtml): текст — блоками, описания экранов из `kbUi`, шаги блоков
 * «Уроки и видео». Её же отдают предпросмотр Админки и «Документация платформы».
 */
export async function articleBody(
  tx: Tx,
  article: { id: string; sec: string; t: string; mod?: string | null; html: string },
  read: boolean,
  access: Pick<KbAccess, 'admin' | 'can'>,
): Promise<KbArticle> {
  const blocks = kbArticleBlocks(article.html);
  const screens: KbArticle['screens'] = {};
  if (blocks.some((b) => b.type === 'screen')) {
    const ui = await kbScreenUi(tx);
    for (const b of blocks)
      if (b.type === 'screen') screens[b.module] = kbScreenBlocks(ui, b.module);
  }
  return {
    id: article.id,
    section: article.sec,
    title: article.t,
    module: article.mod || null,
    read,
    blocks,
    screens,
    learn: await learnOf(tx, blocks, access),
  };
}

/**
 * Шаги блоков «Уроки и видео» статьи (прототип v171 `kbLearnHtml`): каталог читается, только если
 * такой блок есть. Видео блока экран берёт своим запросом — как у кнопки видео.
 */
export async function learnOf(
  tx: Tx,
  blocks: readonly KbBlock[],
  access: Pick<KbAccess, 'admin' | 'can'>,
): Promise<KbArticle['learn']> {
  if (!blocks.some((b) => b.type === 'learn')) return {};
  const { steps } = await kbCatalog(tx);
  return kbArticleLearn(blocks, steps, {
    admin: access.admin,
    can: (p) => access.can(p as PermissionId),
  });
}

export const kbArticleReadRoute = createRoute({
  method: 'post',
  path: '/kb/articles/{id}/read',
  tags: ['kb'],
  summary: 'Статья прочитана до конца',
  request: {
    params,
    body: { required: true, content: { 'application/json': { schema: KbArticleReadRequest } } },
  },
  responses: {
    200: {
      description: 'Статья отмечена прочитанной; связанные шаги «Посмотреть» засчитаны',
      content: { 'application/json': { schema: KbArticleReadResult } },
    },
    400: { description: 'Неверный запрос', content: error },
    ...common,
    404: { description: 'Статьи нет или она не видна пользователю', content: error },
  },
});

/**
 * Статья прочитана — открыта и прокручена до конца (ТЗ); засчитывает шаги «Посмотреть», к которым она
 * привязана, и шаг, из которого её открыли, если это его статья (прототип kbArtRead).
 */
export function kbArticleReadHandler(
  deps: ApiDeps,
): RouteHandler<typeof kbArticleReadRoute, AppEnv> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { stepId } = c.req.valid('json');
    const body = await asLearner(deps, c, async (tx, learner) => {
      const articles = await openArticles(tx, learner);
      const article = articles.find((a) => a.id === id);
      if (!article) apiFail(404, 'not_found', 'Статья не найдена');
      const first = await kbMarkArticleRead(tx, article.id);
      const ctx = await programContext(tx, learner);
      const marks = kbProgramSteps(ctx.program)
        .filter(
          (s) =>
            s.learn &&
            (s.def.art === article.id ||
              (s.def.id === stepId && kbStepArticle(s, articles)?.id === article.id)),
        )
        .map((step) => ({ step, how: 'art' as const }));
      const result = await markSteps(tx, ctx, marks, deps.clock.now(), { congrats: true });
      return { ...result, first };
    });
    return c.json(body, 200);
  };
}
