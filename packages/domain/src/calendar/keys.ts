/**
 * Ключи настроек вида календаря (`cal.<место>`). Отдельный файл без зависимостей: его читает
 * `common/list.ts`, а правила календаря тянут шкалы статусов — иначе круговой импорт.
 */
export const CAL_VIEW_KEYS = ['cal.home', 'cal.rep', 'cal.task'] as const;
export type CalViewKey = (typeof CAL_VIEW_KEYS)[number];
