import { z } from 'zod';

/**
 * Что оболочка читает на каждом экране: числа у вкладок меню, колокольчик, новости, свой уровень
 * «Базы знаний» (docs/decisions.md п. О-129). Браузер просит их одним запросом `GET /api/reads?of=…`,
 * сервер вызывает каждый метод отдельно, с его правами. Только чтение без параметров; новый счётчик
 * оболочки — строкой сюда, иначе он уйдёт отдельным запросом.
 */
export const SHELL_READS = {
  cps: '/api/contractors/tab-counts',
  reports: '/api/reports/tab-counts',
  staff: '/api/staff/tab-counts',
  tasks: '/api/tasks/summary',
  fin: '/api/fin/summary',
  projects: '/api/projects/summary',
  kpi: '/api/kpi/missing-summary',
  sent: '/api/files/sent/count',
  appeals: '/api/site-appeals/counts',
  requests: '/api/requests/counts',
  bell: '/api/bell/count',
  news: '/api/news/unread',
  kb: '/api/kb/me',
  months: '/api/mgmt/closings/months',
} as const;

export const ShellReadKey = z.enum(
  Object.keys(SHELL_READS) as [keyof typeof SHELL_READS, ...(keyof typeof SHELL_READS)[]],
);
export type ShellReadKey = z.infer<typeof ShellReadKey>;

/** `of` — ключи через запятую, каждый один раз. */
export const ShellReadsQuery = z.object({
  of: z
    .string()
    .max(200)
    .transform((v) => [...new Set(v.split(','))])
    .pipe(z.array(ShellReadKey).min(1)),
});

/** Ответ каждого метода как есть: статус и тело. */
export const ShellReads = z.object({
  items: z.partialRecord(ShellReadKey, z.object({ status: z.number().int(), body: z.unknown() })),
});
export type ShellReads = z.infer<typeof ShellReads>;
