import type { AiProposalKind } from '../proposals';
import { cpEditKind } from './edit';
import { cpFeeKind } from './fee';
import { cpNewKind } from './new';
import { cpPauseKind } from './pause';
import { cpRespKind } from './resp';
import { cpTaxKind } from './tax';
import { cpTypesKind } from './types';

export const CONTRACTOR_KINDS: readonly AiProposalKind[] = [
  cpNewKind,
  cpEditKind,
  cpTaxKind,
  cpRespKind,
  cpTypesKind,
  cpPauseKind,
  cpFeeKind,
];
