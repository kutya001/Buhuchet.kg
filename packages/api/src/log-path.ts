/*
 * Путь запроса для журнала сервера. Ключ ссылки «Задать пароль» (`/api/auth/setup/<ключ>`) — пропуск в
 * учётную запись владельца на 7 дней: в журнал (stdout, журналы Vercel и Docker) пишется шаблон пути,
 * а не ключ (доработки 14.11.2026, блок 1; docs/deviations.md п. Т-18). Адрес ссылки на дашборд
 * (`/api/d/<адрес>`) — половина пропуска к данным организации (вторая — код), в базе он только хешем
 * (доработки 11.12.2026, блок 8, пункт 1; docs/decisions.md п. О-97) — в журнал тоже не пишется.
 */
const SECRET_PATHS: readonly [RegExp, string][] = [
  [/^(\/api\/auth\/setup\/)[^/]*/, '$1:token'],
  [/^(\/api\/d\/)[^/]+/, '$1:slug'],
];

export function logPath(path: string): string {
  return SECRET_PATHS.reduce((p, [re, to]) => p.replace(re, to), path);
}
