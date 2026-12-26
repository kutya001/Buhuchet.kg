/*
 * Замещение на время отпуска (доработки 26.12.2026, П4): заместитель видит и ведёт дела отсутствующего с
 * первого по последний день включительно; сам ответственный не меняется.
 */

/** Предложено сотрудником — назначено — отклонено — завершено раньше срока. Прошедшие дни статус не меняют. */
export const SUBSTITUTION_STATUSES = ['proposed', 'active', 'declined', 'ended'] as const;
export type SubstitutionStatus = (typeof SUBSTITUTION_STATUSES)[number];

export const SUBSTITUTION_NOTE_MAX = 500;
