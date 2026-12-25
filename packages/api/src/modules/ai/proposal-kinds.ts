import { CONTRACTOR_KINDS } from './cps/kinds';
import { messageKind } from './proposal-message';
import type { AiProposalKind } from './proposals';
import { articleKind, dictKind, newsKind } from './tools/admin-propose-platform';
import {
  leadNoteKind,
  leadStatusKind,
  replyKind,
  requestNoteKind,
} from './tools/admin-propose-service';
import { commentsKind } from './tools/propose-comments';
import { kpiKind } from './tools/propose-kpi';
import { sumsKind } from './tools/propose-sums';
import { tasksKind } from './tools/propose-tasks';

/** Все виды предложений: новый вид — своя строка здесь, описание — рядом со своим инструментом. */
const KINDS: readonly AiProposalKind[] = [
  sumsKind,
  kpiKind,
  tasksKind,
  commentsKind,
  messageKind,
  ...CONTRACTOR_KINDS,
  ...[replyKind, requestNoteKind, leadNoteKind, leadStatusKind, newsKind, articleKind, dictKind],
];

const BY_CODE = new Map(KINDS.map((k) => [k.code, k]));
export const proposalKindOf = (code: string): AiProposalKind | undefined => BY_CODE.get(code);
