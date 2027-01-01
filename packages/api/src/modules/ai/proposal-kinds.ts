import { CONTRACTOR_KINDS } from './cps/kinds';
import { messageKind } from './proposal-message';
import type { AiProposalKind } from './proposals';
import { articleEditKind } from './tools/admin-articles';
import { mailingKind } from './tools/admin-cast';
import { articleKind, dictKind, newsKind } from './tools/admin-propose-platform';
import {
  leadNoteKind,
  leadStatusKind,
  replyKind,
  requestNoteKind,
} from './tools/admin-propose-service';
import { dashKind, dashPublishKind } from './tools/admin-dash';
import { templateKind, templateLiveKind, templatePublishKind } from './tools/admin-templates';
import { MGMT_KINDS } from './tools/mgmt';
import { commentsKind } from './tools/propose-comments';
import { kpiKind } from './tools/propose-kpi';
import { reportDueKind, reportResponsibleKind } from './tools/propose-report-due';
import { reportMakeKind } from './tools/propose-report-new';
import { reportNoneKind, reportWorkKind } from './tools/propose-report-status';
import { reportDoneKind } from './tools/propose-report-submit';
import { sumsKind } from './tools/propose-sums';
import { tasksKind } from './tools/propose-tasks';

/** Все виды предложений: новый вид — своя строка здесь, описание — рядом со своим инструментом. */
export const KINDS: readonly AiProposalKind[] = [
  sumsKind,
  reportWorkKind,
  reportDoneKind,
  reportNoneKind,
  reportDueKind,
  reportResponsibleKind,
  reportMakeKind,
  kpiKind,
  tasksKind,
  commentsKind,
  messageKind,
  ...CONTRACTOR_KINDS,
  ...[replyKind, requestNoteKind, leadNoteKind, leadStatusKind, newsKind, articleKind, dictKind],
  ...[templateKind, templateLiveKind, templatePublishKind, dashKind, dashPublishKind],
  ...[articleEditKind, mailingKind],
  ...MGMT_KINDS,
];

const BY_CODE = new Map(KINDS.map((k) => [k.code, k]));
export const proposalKindOf = (code: string): AiProposalKind | undefined => BY_CODE.get(code);
