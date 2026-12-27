import type { AiTool } from '../tool';
import { adminUsersTool, adminUserTool } from './admin-accounts';
import { adminArticleTool, proposeArticleEditTool } from './admin-articles';
import { proposeMailingTool } from './admin-cast';
import { adminDashTool, proposeDashPublishTool, proposeDashTool } from './admin-dash';
import { adminAiLogTool } from './admin-log';
import { adminOrgsTool, adminOrgTool, adminReportMonthsTool, adminReportTool } from './admin-orgs';
import {
  adminDictionaryTool,
  adminDocsTool,
  adminFailuresTool,
  adminMaterialsTool,
  adminStorageTool,
} from './admin-platform';
import {
  proposeArticleTool,
  proposeDictionaryTool,
  proposeNewsTool,
} from './admin-propose-platform';
import {
  proposeLeadNoteTool,
  proposeLeadStatusTool,
  proposeReplyTool,
  proposeRequestNoteTool,
} from './admin-propose-service';
import {
  adminLeadsTool,
  adminLeadTool,
  adminRequestsTool,
  adminRequestTool,
  adminSubsTool,
} from './admin-service';

import { adminOutputListTool, adminRunOutputTool } from './admin-output';
import { adminTelegramBotTool, adminTelegramLogTool } from './admin-telegram';
import {
  adminTemplatesTool,
  adminTemplateTool,
  proposeTemplatePublishTool,
  proposeTemplateTool,
} from './admin-templates';

/** Функции ИИ администратора платформы (П12) — по разделам таблицы доступов. */
export const ADMIN_TOOLS: readonly AiTool[] = [
  adminOrgsTool,
  adminOrgTool,
  adminReportMonthsTool,
  adminReportTool,
  adminUsersTool,
  adminUserTool,
  adminLeadsTool,
  adminLeadTool,
  proposeLeadNoteTool,
  proposeLeadStatusTool,
  adminSubsTool,
  adminRequestsTool,
  adminRequestTool,
  proposeReplyTool,
  proposeRequestNoteTool,
  adminFailuresTool,
  adminStorageTool,
  adminDictionaryTool,
  proposeDictionaryTool,
  adminMaterialsTool,
  proposeNewsTool,
  proposeArticleTool,
  adminArticleTool,
  proposeArticleEditTool,
  adminTemplatesTool,
  adminTemplateTool,
  proposeTemplateTool,
  proposeTemplatePublishTool,
  adminDashTool,
  proposeDashTool,
  proposeDashPublishTool,
  adminOutputListTool,
  adminRunOutputTool,
  adminTelegramLogTool,
  adminTelegramBotTool,
  proposeMailingTool,
  adminDocsTool,
  adminAiLogTool,
];
