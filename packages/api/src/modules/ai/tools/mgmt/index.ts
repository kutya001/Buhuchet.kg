import type { AiProposalKind } from '../../proposals';
import type { AiTool } from '../../tool';
import {
  firmExpenseKind,
  firmMoveKind,
  firmPaymentKind,
  proposeFirmExpenseTool,
  proposeFirmMoveTool,
  proposeFirmPaymentTool,
} from './money';
import {
  absenceKind,
  calculatePayrollTool,
  payoutKind,
  paySheetKind,
  premiumKind,
  proposeAbsenceTool,
  proposePayoutTool,
  proposePremiumTool,
} from './payroll';
import {
  firmContractorsTool,
  firmDebtsTool,
  firmExpensesTool,
  firmMoneyTool,
  firmProfitTool,
  firmStaffCostTool,
} from './read';

/** «Учёт» через ИИ (доработки 01.01.2027, П14): инструменты и виды предложений. */
export const MGMT_TOOLS: readonly AiTool[] = [
  firmMoneyTool,
  firmDebtsTool,
  firmProfitTool,
  firmExpensesTool,
  firmContractorsTool,
  firmStaffCostTool,
  proposeFirmExpenseTool,
  proposeFirmPaymentTool,
  proposeFirmMoveTool,
  calculatePayrollTool,
  proposePremiumTool,
  proposeAbsenceTool,
  proposePayoutTool,
];

export const MGMT_KINDS: readonly AiProposalKind[] = [
  firmExpenseKind,
  firmPaymentKind,
  firmMoveKind,
  premiumKind,
  absenceKind,
  paySheetKind,
  payoutKind,
];
