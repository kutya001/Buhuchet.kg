import type { AiCaller, AiLogAnswer, AiLogOpen } from '@buhuchet/db';
import type { AiAction, AiActionStop, AiLogResult, AiSection, AiStop } from '@buhuchet/domain';
import type { z } from 'zod';
import type { ApiDeps } from '../../deps';

/*
 * Инструмент ИИ (доработки 25.12.2026, П5): что Claude может попросить у платформы. Инструмент сам к базе не
 * ходит: он читает методы API этого же приложения (`ctx.get`) — те же права, область «Свои / Все»
 * и правила, что у экрана. Проверку входа, раздела и предела запросов и запись в журнал делает `run-tool.ts`.
 */

export type Tr = (key: string, params?: Record<string, string | number>) => string;

/** Отказ с понятной причиной: уходит Claude текстом и в журнал с итогом «Отказ». */
export class AiRefusal extends Error {}
/** Неверные условия запроса или не найдено: Claude поправит их и спросит снова; в журнале — «Ошибка». */
export class AiToolError extends Error {}

export interface AiToolAnswer {
  /** Ответ: текст, таблица, примечание — он же пишется в журнал целиком. */
  answer: AiLogAnswer;
  /** Что записать в журнал вместо ответа: переписку бота туда не копируем (версия 224, П6). */
  logged?: AiLogAnswer;
  /** Что ещё скрыть в журнале, кроме телефонов, почты и «@имя»: имя в Telegram без «@» (версия 226). */
  secrets?: readonly string[];
  /** Сколько строк получил ИИ. */
  rows?: number;
  /** Ссылка на карточку для каждой строки таблицы — Claude получит её последним столбцом. */
  rowLinks?: readonly (string | null)[];
  /** Ссылки на экраны под ответом. */
  links?: readonly { label: string; url: string }[];
  /** «Открыть запись» в журнале. */
  open?: AiLogOpen;
  /** Предложение, записанное сразу: из журнала его отменяют (П16). */
  proposalId?: string;
  lineIds?: readonly string[];
  /** Предложение ждёт решения: показать его окном в чате (версия 224, П1). */
  waits?: string;
  /** Раздел для журнала, когда он у ответа свой: «Показать предложение» об «Учёте» скрыто от администратора платформы. */
  logSection?: string;
  /** Итог в журнале, если это не просто ответ. */
  result?: AiLogResult;
}

export type AiQuery = Record<string, string | number | boolean | undefined | null>;

export interface AiToolContext {
  deps: ApiDeps;
  caller: AiCaller;
  t: Tr;
  /** Сегодня по Бишкеку. */
  today: string;
  /** Полный адрес страницы сайта: `link('/app/reports/all?report=…')`. */
  link(path: string): string;
  /** Прочитать метод API: `path` без `/api` — только постоянный путь из кода, номера — `encodeURIComponent`. */
  get<S extends z.ZodType>(schema: S, path: string, query?: AiQuery): Promise<z.infer<S>>;
}

export interface AiTool<S extends z.ZodObject = z.ZodObject> {
  name: string;
  /** Кому: сотруднику или администратору платформы — набор выбирает сервер по учётной записи (П12). */
  who: 'staff' | 'admin';
  /** Раздел доступов; `dict` и `help` открыты всем, у администратора — код раздела Админки. */
  section: AiSection | 'dict' | 'help' | (string & {});
  /** Что меняет у сотрудника: действие должен открыть его роли владелец (П13). */
  act?: AiAction;
  /** Меняет или предлагает изменение у администратора: нужен переключатель «Предлагать изменения». */
  write?: boolean;
  /** Само ничего не меняет, но открывает окно одобрения: «только чтение» о таком говорить нельзя. */
  shows?: boolean;
  /** Ключ словаря: «Что запросил» в журнале и название инструмента в Claude. */
  title: string;
  /** Описание для Claude: когда звать и что вернётся. */
  description: string;
  input: S;
  /** «Условия запроса» словами — для журнала. */
  describe(args: z.infer<S>, t: Tr): string;
  run(args: z.infer<S>, ctx: AiToolContext): Promise<AiToolAnswer>;
}

export const defineAiTool = <S extends z.ZodObject>(tool: AiTool<S>): AiTool =>
  tool as unknown as AiTool;

export const AI_STOP_KEYS: Readonly<Record<AiStop, string>> = {
  platform_off: 'ai.stop.platform',
  sub_closed: 'ai.stop.sub',
  org_off: 'ai.stop.org',
  no_right: 'ai.stop.right',
};

/** «Право 1» или «Право 2». */
export const rightsText = (ids: readonly string[], name: (id: string) => string, t: Tr): string =>
  ids.map((p) => `«${name(p)}»`).join(` ${t('ai.stop.or')} `);

/** Почему раздел закрыт — словами; `permName` — название права из каталога. */
export function sectionStopText(
  stop: AiActionStop,
  section: string,
  t: Tr,
  permName: (id: string) => string,
  act?: AiAction,
): string {
  if (stop.why === 'act_closed') {
    return t('ai.stop.act_closed', { действие: t(`ai.act.${act}`) });
  }
  if (stop.why === 'act_owner') return t('ai.stop.act_owner');
  if (stop.why === 'act_right') {
    return t('ai.stop.act_right', {
      права: rightsText(stop.permissions, permName, t),
    });
  }
  const name = t(`ai.sec.${section}`);
  return stop.why === 'no_right'
    ? t('ai.stop.sec_right', { право: permName(stop.permission), раздел: name })
    : t(`ai.stop.sec_${stop.why}`, { раздел: name });
}
