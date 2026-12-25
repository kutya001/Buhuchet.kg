import type { AiCaller, AiLogAnswer, AiLogOpen } from '@buhuchet/db';
import type { AiLogResult, AiSection, AiSectionStop, AiStop } from '@buhuchet/domain';
import type { z } from 'zod';
import type { ApiDeps } from '../../deps';

/*
 * Инструмент ИИ (доработки 25.12.2026, П5): что Claude может попросить у платформы. Инструмент сам к базе не
 * ходит: он зовёт методы API этого же приложения (`ctx.get`, `ctx.send`) — те же права, область «Свои / Все»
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
  /** Сколько строк получил ИИ. */
  rows?: number;
  /** Ссылка на карточку для каждой строки таблицы — Claude получит её последним столбцом. */
  rowLinks?: readonly (string | null)[];
  /** Ссылки на экраны под ответом. */
  links?: readonly { label: string; url: string }[];
  /** «Открыть запись» в журнале. */
  open?: AiLogOpen;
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
  /** Изменить методом API: запись получает пометку «через ИИ». */
  send<S extends z.ZodType>(
    schema: S,
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<z.infer<S>>;
}

export interface AiTool<S extends z.ZodObject = z.ZodObject> {
  name: string;
  /** Кому: сотруднику или администратору платформы — набор выбирает сервер по учётной записи (П12). */
  who: 'staff' | 'admin';
  /** Раздел доступов; `dict` и `help` открыты всем, у администратора — код раздела Админки. */
  section: AiSection | 'dict' | 'help' | (string & {});
  /** Меняет или предлагает изменение: нужен ещё переключатель «Предлагать изменения». */
  write?: boolean;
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

/** Почему раздел закрыт — словами; `permName` — название права из каталога. */
export function sectionStopText(
  stop: AiSectionStop,
  section: string,
  t: Tr,
  permName: (id: string) => string,
): string {
  const name = t(`ai.sec.${section}`);
  return stop.why === 'no_right'
    ? t('ai.stop.sec_right', { право: permName(stop.permission), раздел: name })
    : t(`ai.stop.sec_${stop.why}`, { раздел: name });
}
