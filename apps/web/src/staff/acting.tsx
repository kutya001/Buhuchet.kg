'use client';

import { formatDateRu } from '@buhuchet/domain';
import { Icon, Tag } from '@buhuchet/ui';
import { useT } from '../l10n/provider';
import { useShell, type ShellState } from '../shell/context';

/*
 * Пометки «замещаю …» (версия 223, П4; прототип core/session.js: `depIc`, `depTag`): в списках — значок
 * перед названием, в карточках — ярлык после ответственного. Кого и до какого дня — `/api/auth/me`.
 */

export type Acting = ShellState['acting'];

/** Кого из этих людей вошедший сегодня замещает; никого — null. */
export const actingName = (acting: Acting, ...ids: (string | null | undefined)[]): string | null =>
  ids.map((id) => acting.find((x) => x.id === id)?.name).find(Boolean) ?? null;

/** «А. Асанов до 24.11, Б. Бекова до 30.11» — под числом плашки «Замещаю». */
export const actingUntil = (
  acting: Acting,
  text: (x: { name: string; date: string }) => string,
): string =>
  acting.map((x) => text({ name: x.name, date: formatDateRu(x.to).slice(0, 5) })).join(', ');

/** Столбец «Замещаю» виден сразу после названия, пока кого-то замещают. */
export const withActing = (visible: readonly string[], acting: Acting): readonly string[] =>
  acting.length ? [visible[0]!, 'acting', ...visible.slice(1)] : visible;

export function ActingIcon({ name }: { name: string | null }) {
  const t = useT();
  if (!name) return null;
  const text = t('staff.dep.tag', { name });
  return (
    <span
      data-acting={name}
      title={text}
      aria-label={text}
      role="img"
      className="mr-1 inline-flex flex-none align-[-2px] text-info"
    >
      <Icon name="users" size="sm" />
    </span>
  );
}

export function ActingTag({ of }: { of: readonly (string | null | undefined)[] }) {
  const t = useT();
  const { acting } = useShell();
  const name = actingName(acting, ...of);
  return name ? (
    <span data-acting-tag="">
      <Tag>{t('staff.dep.tag', { name })}</Tag>
    </span>
  ) : null;
}
