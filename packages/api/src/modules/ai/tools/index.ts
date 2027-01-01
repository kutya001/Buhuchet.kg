import type { AiTool } from '../tool';
import { CONTRACTOR_TOOLS } from '../cps/tools';
import { ADMIN_TOOLS } from './admin';
import { MGMT_TOOLS } from './mgmt';
import {
  clientPaymentsTool,
  contractorCardTool,
  contractorsTool,
  serviceDebtsTool,
  taxMoneyTool,
} from './contractors';
import { dayPlanTool } from './day-plan';
import { deadlinesTool } from './deadlines';
import { dictionaryTool } from './dictionary';
import { platformArticleTool, platformHelpTool } from './help';
import { indicatorsTool } from './indicators';
import { proposeCommentsTool } from './propose-comments';
import { proposeKpiTool } from './propose-kpi';
import { proposeMessageTool } from './propose-message';
import { proposeReportDueTool, proposeReportResponsibleTool } from './propose-report-due';
import { proposeNewReportsTool } from './propose-report-new';
import { proposeReportNoneTool, proposeReportStatusTool } from './propose-report-status';
import { proposeReportDoneTool } from './propose-report-submit';
import { proposeSumsTool } from './propose-sums';
import { proposeTasksTool } from './propose-tasks';
import { reportsTool } from './reports';
import { adminShowProposalTool, showProposalTool } from './show-proposal';
import { tasksTool } from './tasks';

/** Инструменты ИИ: один файл — один или несколько близких инструментов, здесь — по строке на каждый. */
export const AI_TOOLS: readonly AiTool[] = [
  deadlinesTool,
  dayPlanTool,
  reportsTool,
  contractorsTool,
  contractorCardTool,
  clientPaymentsTool,
  taxMoneyTool,
  serviceDebtsTool,
  tasksTool,
  indicatorsTool,
  dictionaryTool,
  platformHelpTool,
  platformArticleTool,
  ...ADMIN_TOOLS,
  showProposalTool,
  adminShowProposalTool,
  proposeSumsTool,
  proposeReportStatusTool,
  proposeReportDoneTool,
  proposeReportNoneTool,
  proposeReportDueTool,
  proposeReportResponsibleTool,
  proposeNewReportsTool,
  proposeKpiTool,
  proposeTasksTool,
  proposeCommentsTool,
  proposeMessageTool,
  ...CONTRACTOR_TOOLS,
  ...MGMT_TOOLS,
];
