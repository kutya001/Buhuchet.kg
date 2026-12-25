'use client';

import type { PermissionId } from '@buhuchet/domain';
import { buttonClass, Hint, Icon } from '@buhuchet/ui';
import { Fragment } from 'react';
import { AiActTag } from '../ai/ai-acts';
import { useT } from '../l10n/provider';
import { aiOffNote, setAiGroup, setAiRow, type AiGroup, type AiRow, type RoleAi } from './ai-view';

/** «Доступы ИИ» под правами роли (версия 222, П1; прототип v222 `aiPgHtml`). */
export function AiGroups({
  ai,
  groups,
  selected,
  onFlip,
  title = true,
}: {
  ai: RoleAi;
  groups: readonly AiGroup[];
  selected: ReadonlySet<PermissionId>;
  onFlip: (id: string) => void;
  /** Заголовок «Доступы ИИ»: в отдельном окне владельца он уже в шапке. */
  title?: boolean;
}) {
  const t = useT();
  const { onChange } = ai;
  const off = aiOffNote(ai, selected);
  return (
    <div data-ai-role="" className="flex flex-col gap-2.5">
      {title ? (
        <div className="flex flex-col gap-0.5" data-ai-acc-head="">
          <h3 className="m-0 text-[15px]">{t('ai.role.title')}</h3>
          {onChange ? null : <Hint>{t('ai.role.owner_edits')}</Hint>}
        </div>
      ) : null}
      <div className="grid grid-cols-1 items-start gap-3 min-[1101px]:grid-cols-2">
        {groups.map((g) => (
          <section
            key={g.id}
            data-ai-group={g.id}
            data-open={g.open ? '' : undefined}
            className="min-w-0 rounded-xl border border-line bg-raised"
          >
            <div className="flex flex-wrap items-center gap-2 px-3.5 py-2.5">
              <button
                type="button"
                aria-expanded={g.open}
                onClick={() => onFlip(`ai_${g.id}`)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left text-inherit focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span
                  className={`inline-flex transition-transform duration-150 ${g.open ? 'rotate-90' : ''}`}
                >
                  <Icon name="right" size="sm" />
                </span>
                <Icon name="spark" size="sm" />
                <b className="text-[14px]">{g.title}</b>
              </button>
              <span data-group-count="" className="text-[12px] whitespace-nowrap text-muted">
                {t('roles.selected', { n: g.count, total: g.total })}
              </span>
              {onChange ? (
                <button
                  type="button"
                  className={buttonClass('default', 'sm')}
                  onClick={() => onChange(setAiGroup(ai, g.id, !g.full))}
                >
                  {t(g.full ? 'roles.clear_all' : 'roles.select_all')}
                </button>
              ) : null}
              {off ? (
                <span className="flex basis-full items-start gap-1 text-[12px] text-faint">
                  <Icon name="info" size="sm" className="mt-px" />
                  {t(off === 'off' ? 'ai.role.off' : 'ai.role.no_own')}
                </span>
              ) : null}
            </div>
            {g.open ? (
              <div className="border-t border-line px-3.5 pt-0.5 pb-2.5">
                {g.shown.map((r) => (
                  <Fragment key={r.id}>
                    {r.head ? (
                      <div className="pt-2.5 text-[12px] font-[650] text-muted">{r.head}</div>
                    ) : null}
                    <Row
                      row={r}
                      onCheck={onChange && ((on) => onChange(setAiRow(ai.access, g.id, r.id, on)))}
                    />
                  </Fragment>
                ))}
                <div className="pt-2">
                  <Hint>{t(g.id === 'read' ? 'ai.acc.hint' : 'ai.acts.never')}</Hint>
                </div>
              </div>
            ) : null}
          </section>
        ))}
      </div>
    </div>
  );
}

function Row({ row, onCheck }: { row: AiRow; onCheck: ((on: boolean) => void) | undefined }) {
  const t = useT();
  const text = (
    <span className="min-w-0">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 wrap-anywhere">
        <b className={onCheck || row.on ? '' : 'font-medium text-faint'}>{row.name}</b>
        {row.act ? <AiActTag act={row.act} /> : null}
      </span>
      {row.hint ? (
        <span className="mt-0.5 block text-[12.5px] leading-[1.4] text-muted">{row.hint}</span>
      ) : null}
      {row.why ? (
        <span
          data-ai-why=""
          className="mt-[3px] flex items-center gap-1 text-[12px] text-caution-label"
        >
          <Icon name={row.locked ? 'lock' : 'alert'} size="sm" />
          {row.why}
        </span>
      ) : null}
    </span>
  );
  const rowClass = 'flex items-start gap-2.5 border-b border-line py-[9px] last:border-b-0';
  if (!onCheck) {
    return (
      <div data-ai-row={row.id} data-granted={row.on ? '' : undefined} className={rowClass}>
        <span className={`mt-px inline-flex flex-none ${row.on ? 'text-ok' : 'text-faint'}`}>
          <Icon name={row.on ? 'check' : 'x'} size="sm" />
          <span className="sr-only">{t(row.on ? 'roles.granted' : 'roles.not_granted')}</span>
        </span>
        {text}
      </div>
    );
  }
  return (
    <label
      data-ai-row={row.id}
      className={`${rowClass} ${row.locked ? 'cursor-default' : 'cursor-pointer'}`}
    >
      <input
        type="checkbox"
        checked={row.on}
        disabled={row.locked}
        aria-label={row.name}
        onChange={(e) => onCheck(e.target.checked)}
        className="m-0 mt-0.5 h-4 w-4 flex-none cursor-pointer accent-accent disabled:cursor-default"
      />
      {text}
    </label>
  );
}
