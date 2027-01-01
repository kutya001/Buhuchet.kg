import { AI_LINE_STATES } from '@buhuchet/domain';
import { z } from 'zod';
import { AdminTelegramCastMore } from './admin-telegram';
import { Tyiyn, Uuid } from './common';
import { KbArticle } from './kb';

/*
 * Предложения изменений от ИИ и «Сообщение клиенту» в два шага (доработки 25.12.2026, П6, П11; прототип
 * v221 `modules/ai-dlg.js`): окно `?ai=<номер>`, «Принять», «Отклонить», «Принять текст», «Отправить».
 */

/** Строк в одном предложении (прототип v221, `AI_ROWS_MAX`). */
export const AI_PROPOSAL_LINES_MAX = 50;
/** Строк в одном «Принять»: раньше в предложении было до 200 строк, и такие ещё ждут решения. */
export const AI_ACCEPT_LINES_MAX = 200;
/** «Сообщение клиенту»: знаков в тексте, сообщений одному клиенту в час и клиентов в одном предложении. */
export const AI_MESSAGE_MAX = 1000;
export const AI_MESSAGES_PER_HOUR = 5;
export const AI_MESSAGE_CLIENTS_MAX = 50;

export const AiProposalParam = z.object({ id: Uuid });

/**
 * Строка предложения, которую человек сохраняет обычной формой (П15): поле `aiLine` в теле метода экрана — запись
 * получит «через ИИ», а строка закроется как принятая.
 */
export const AiLineRef = z.strictObject({ proposalId: Uuid, lineId: Uuid });
export type AiLineRef = z.infer<typeof AiLineRef>;

/** «Сдан» через «Открыть отчёт» (`need.form` вида `rep_done`): какой отчёт, дата и сумма, которую назвал ИИ. */
export const AiReportSubmitForm = z.object({
  reportId: Uuid,
  date: z.iso.date(),
  amount: Tyiyn.nullable(),
});
export type AiReportSubmitForm = z.infer<typeof AiReportSubmitForm>;

/** Что увидит клиент и кому уйдёт сообщение. */
export const AiProposalMessage = z.object({
  contractorId: Uuid,
  name: z.string(),
  inn: z.string(),
  text: z.string(),
  /** Имена подключённых Telegram клиента. */
  recipients: z.array(z.string()),
  heading: z.string(),
  sub: z.string(),
  /** Подпись кнопки под сообщением. */
  button: z.string(),
});
export type AiProposalMessage = z.infer<typeof AiProposalMessage>;

export const AiProposalLine = z.object({
  id: Uuid,
  /** Ячейки по столбцам `head`. */
  cells: z.array(z.string()),
  state: z.enum(AI_LINE_STATES),
  /** Почему строку нельзя записать или отправить сейчас; у решённой — почему не записана. */
  why: z.string().nullable(),
  /** Сохраняют обычной формой: кнопка («Дополнить», «Открыть отчёт») и чего не хватает. */
  need: z
    .object({
      button: z.string(),
      text: z.string(),
      /** Что подставить в форму: у каждого вида своё, разбирает форма строки. */
      form: z.record(z.string(), z.unknown()).optional(),
    })
    .nullable(),
  /** Что открыть у записанной строки: вид записи и номер. */
  open: z.object({ k: z.string(), id: z.string() }).nullable(),
  message: AiProposalMessage.nullable(),
});
export type AiProposalLine = z.infer<typeof AiProposalLine>;

export const AiProposal = z.object({
  id: Uuid,
  /** «№ 12»: по номеру предложение просят показать снова в чате (версия 224, П1). */
  no: z.number().int(),
  kind: z.string(),
  /** Решают по шагам: сообщение клиенту. */
  steps: z.boolean(),
  title: z.string(),
  note: z.string(),
  aiName: z.string(),
  /** `text` — текст клиенту принят, отправка ждёт; `expired` — срок вышел. */
  state: z.enum(['wait', 'text', 'done', 'rejected', 'expired']),
  direct: z.boolean(),
  createdAt: z.iso.datetime(),
  /** День, когда предложение без ответа закроется. */
  till: z.iso.date(),
  decidedAt: z.iso.datetime().nullable(),
  /** Почему принять сейчас нельзя ничего: выключатель, право, раздел закрыт. */
  stop: z.string().nullable(),
  /** Сегодня не хватит предела строк (П16): сколько ещё можно записать и предел в сутки. */
  limit: z.object({ left: z.number().int(), max: z.number().int() }).nullable(),
  /** Подсказки под таблицей. */
  hints: z.array(z.string()),
  head: z.array(z.string()),
  /** Третий и четвёртый столбцы — «Было» и «Станет». */
  diff: z.boolean(),
  /** «Готовый вид статьи»: какой она станет или стала (версия 224, П6). */
  preview: KbArticle.nullable(),
  /** «Вернуть прежний текст» статьи ещё можно. */
  restore: z.boolean(),
  /** Рассылка, к которой добавляют картинку на экране «Рассылка». */
  cast: z
    .object({
      org: Uuid.nullable(),
      title: z.string(),
      text: z.string(),
      more: AdminTelegramCastMore.nullable(),
      video: z.string().nullable(),
    })
    .nullable(),
  /** Ведомость и выплата фирмы целиком: её видят до «Принять» (доработки 01.01.2027, П14). */
  table: z
    .object({
      head: z.array(z.string()),
      rows: z.array(z.array(z.string())),
      note: z.string(),
    })
    .nullable(),
  lines: z.array(AiProposalLine),
});
export type AiProposal = z.infer<typeof AiProposal>;

export const AiProposalAccept = z.strictObject({
  lines: z.array(Uuid).min(1).max(AI_ACCEPT_LINES_MAX),
});
/** Сколько строк записано; 0 — ничего, с причиной первой строки. */
export const AiProposalAccepted = z.object({
  written: z.number().int().nonnegative(),
  why: z.string().nullable(),
  proposal: AiProposal,
});
export type AiProposalAccepted = z.infer<typeof AiProposalAccepted>;

/** «Принять текст»: каким клиентам писать и что; остальные строки предложения — не писать. */
export const AiMessageTexts = z.strictObject({
  lines: z
    .array(
      z.strictObject({
        id: Uuid,
        text: z
          .string()
          .trim()
          .min(1)
          .max(AI_MESSAGE_MAX)
          .refine((s) => !s.includes('\u0000')),
      }),
    )
    .min(1)
    .max(AI_ACCEPT_LINES_MAX),
});
export type AiMessageTexts = z.infer<typeof AiMessageTexts>;

/** «Скопировать текст»: клиент без Telegram. */
export const AiMessageCopied = z.strictObject({ line: Uuid });

/** Кому ушло; пусто — почему. */
export const AiMessageSent = z.object({
  sent: z.array(z.object({ contractorId: Uuid, name: z.string() })),
  why: z.string().nullable(),
  proposal: AiProposal,
});
export type AiMessageSent = z.infer<typeof AiMessageSent>;
