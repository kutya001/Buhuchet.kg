'use client';

import {
  incompatibilityHelp,
  type Incompatibility,
  type IncompatibilityHelp,
} from '@buhuchet/domain';
import { Note } from '@buhuchet/ui';
import { useT } from '../l10n/provider';
import type { Translate } from '../l10n/translate';

/**
 * Почему вид не подходит и что сделать там, где причины считает браузер («Подбор отчётов»): причина
 * правила `typeIncompatibility` — развёрнуто (`incompatibilityHelp`), иная причина подбора — её текст и
 * «ничего — этот отчёт контрагенту не нужен» (прототип v188 report-pick.js `pkDescHtml`).
 */
export function pickHelp(
  off: string,
  bad: Incompatibility | undefined,
  type: { shortName: string; regimes: readonly string[] },
  t: Translate,
): IncompatibilityHelp {
  return bad
    ? incompatibilityHelp(bad, type, t)
    : { why: t('report.compat.why', { why: off }), todo: t('report.compat.todo.short') };
}

/** Одной строкой для подсказки `title` (прототип `compatTxt`). */
export function compatText(help: IncompatibilityHelp, t: Translate): string {
  return t('report.compat.text', { why: help.why, todo: help.todo });
}

/**
 * Блок «Почему не подходит и что сделать» (прототип v188 `compatBox`, доработки 03.12.2026, часть А,
 * П1): первым в описании вида, который назначить нельзя.
 */
export function CompatNote({ help }: { help: IncompatibilityHelp }) {
  const t = useT();
  return (
    <div data-compat-help="">
      <Note tone="warn" icon="ban">
        <b>{t('report.compat.title')}</b>
        <br />
        {help.why}
        <br />
        <b>{t('report.compat.todo_label')}</b> {help.todo}
      </Note>
    </div>
  );
}
