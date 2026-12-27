import { formatDateRu, type IsoDate } from '../common/dates';

/*
 * Замещение на время отпуска (доработки 26.12.2026, П4; прототип modules/deputy.js): заместитель видит и ведёт
 * дела отсутствующего с первого по последний день включительно; сам ответственный не меняется.
 */

/** Предложено сотрудником — назначено — отклонено — завершено. Прошедшие дни статус не меняют. */
export const SUBSTITUTION_STATUSES = ['proposed', 'active', 'declined', 'ended'] as const;
export type SubstitutionStatus = (typeof SUBSTITUTION_STATUSES)[number];

export const SUBSTITUTION_NOTE_MAX = 500;

/** Почему закрыто не человеком: текстом в `endReason` и в истории. */
export const SUBSTITUTION_EXPIRED = 'Срок закончился';
export const SUBSTITUTION_NOT_CONFIRMED = 'Не подтвердили до конца срока';
export const SUBSTITUTION_ENDED_EARLY = 'Завершено раньше срока';

interface Person {
  id: string;
  shortName: string;
}

export interface SubstitutionFacts {
  absent: Person;
  substitute: Person;
  from: IsoDate;
  to: IsoDate;
  status: SubstitutionStatus;
}

/** Идёт, начнётся или ждёт подтверждения — последний день ещё не прошёл (прототип `depOpen`). */
export const substitutionOpen = (
  x: Pick<SubstitutionFacts, 'status' | 'to'>,
  today: IsoDate,
): boolean => (x.status === 'active' || x.status === 'proposed') && x.to >= today;

/** Что показать меткой (прототип `depStTxt`): `soon` — назначен, но ещё не начался. */
export type SubstitutionStage = 'waiting' | 'soon' | 'now' | 'ended' | 'declined';
export function substitutionStage(
  x: Pick<SubstitutionFacts, 'status' | 'from' | 'to'>,
  today: IsoDate,
): SubstitutionStage {
  if (x.status === 'declined') return 'declined';
  if (x.status === 'ended') return 'ended';
  // Последний день прошёл, а запись «Срок закончился» расписание ещё не сделало.
  if (x.to < today) return x.status === 'proposed' ? 'declined' : 'ended';
  if (x.status === 'proposed') return 'waiting';
  return x.from > today ? 'soon' : 'now';
}

/** «10.11.2026 – 24.11.2026». */
export const substitutionPeriod = (x: Pick<SubstitutionFacts, 'from' | 'to'>): string =>
  `${formatDateRu(x.from)} – ${formatDateRu(x.to)}`;

export type SubstitutionProblem =
  | { field: 'from' | 'to'; code: 'order' | 'past' }
  | { field: 'substituteId'; code: 'self' | 'blocked' }
  | { field: 'substituteId'; code: 'taken'; proposed: boolean; name: string; period: string }
  | { field: 'substituteId'; code: 'absent'; name: string; period: string }
  | { field: 'substituteId'; code: 'busy'; name: string; other: string; period: string };

/**
 * Можно ли так заместить (прототип `depErr` и проверки дат окна): у одного человека на одну дату один
 * заместитель; заместитель сам в эти дни не отсутствует; отсутствующий в эти дни никого не замещает —
 * цепочек нет. `others` — открытые замещения обоих, кроме изменяемого.
 */
export function substitutionProblem(
  v: { absent: Person; substitute: Person & { active: boolean }; from: IsoDate; to: IsoDate },
  others: readonly SubstitutionFacts[],
  today: IsoDate,
): SubstitutionProblem | null {
  if (v.to < v.from) return { field: 'to', code: 'order' };
  if (v.to < today) return { field: 'to', code: 'past' };
  if (v.substitute.id === v.absent.id) return { field: 'substituteId', code: 'self' };
  if (!v.substitute.active) return { field: 'substituteId', code: 'blocked' };
  const hits = others.filter(
    (x) => (x.status === 'active' || x.status === 'proposed') && x.from <= v.to && x.to >= v.from,
  );
  const taken = hits.find((x) => x.absent.id === v.absent.id);
  if (taken) {
    return {
      field: 'substituteId',
      code: 'taken',
      proposed: taken.status === 'proposed',
      name: taken.substitute.shortName,
      period: substitutionPeriod(taken),
    };
  }
  const away = hits.find((x) => x.absent.id === v.substitute.id);
  if (away) {
    return {
      field: 'substituteId',
      code: 'absent',
      name: v.substitute.shortName,
      period: substitutionPeriod(away),
    };
  }
  const busy = hits.find((x) => x.substitute.id === v.absent.id);
  if (busy) {
    return {
      field: 'substituteId',
      code: 'busy',
      name: v.absent.shortName,
      other: busy.absent.shortName,
      period: substitutionPeriod(busy),
    };
  }
  return null;
}

/** Текст отказа — тем же словами, что в прототипе. */
export function substitutionProblemText(p: SubstitutionProblem): string {
  switch (p.code) {
    case 'order':
      return 'Раньше начала';
    case 'past':
      return 'Этот день уже прошёл';
    case 'self':
      return 'Заместитель — другой сотрудник';
    case 'blocked':
      return 'Сотрудник заблокирован';
    case 'taken':
      return `На эти дни уже ${p.proposed ? 'предложен' : 'назначен'} ${p.name}: ${p.period}`;
    case 'absent':
      return `${p.name} сам отсутствует в эти дни: ${p.period}`;
    case 'busy':
      return `${p.name} в эти дни замещает ${p.other}: сначала завершите то замещение`;
  }
}

/** Строка истории обоих сотрудников: «Назначен заместитель: Б. вместо А., 10.11.2026 – 24.11.2026 (отпуск)». */
export function substitutionHistory(
  what: 'proposed' | 'assigned' | 'confirmed' | 'declined' | 'ended' | 'expired' | 'recalled',
  x: SubstitutionFacts,
  extra = '',
): string {
  const who = `${x.substitute.shortName} вместо ${x.absent.shortName}, ${substitutionPeriod(x)}`;
  switch (what) {
    case 'proposed':
      return `Предложен заместитель: ${who}${extra ? ` (${extra})` : ''}`;
    case 'assigned':
      return `Назначен заместитель: ${who}${extra ? ` (${extra})` : ''}`;
    case 'confirmed':
      return `Замещение подтверждено: ${who}`;
    case 'declined':
      return `Замещение отклонено: ${who}. Причина: ${extra}`;
    case 'ended':
      return `Замещение завершено: ${who}${extra ? `. ${extra}` : ''}`;
    case 'expired':
      return `Замещение закончилось: ${who}`;
    case 'recalled':
      return `Предложение о замещении отозвано: ${who}`;
  }
}
