import type { AiTool } from '../tool';
import { checkBaseTool } from './base';
import { proposeCpEditTool } from './edit';
import { proposeCpFeeTool } from './fee';
import { proposeNewContractorsTool } from './new';
import { proposeCpPauseTool } from './pause';
import { proposeCpRespTool } from './resp';
import { proposeCpTaxTool } from './tax';
import { proposeCpTypesTool } from './types';

export const CONTRACTOR_TOOLS: readonly AiTool[] = [
  checkBaseTool,
  proposeNewContractorsTool,
  proposeCpEditTool,
  proposeCpTaxTool,
  proposeCpRespTool,
  proposeCpTypesTool,
  proposeCpPauseTool,
  proposeCpFeeTool,
];
