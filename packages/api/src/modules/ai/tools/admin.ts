import type { AiTool } from '../tool';
import { adminAiLogTool } from './admin-log';
import { adminOrgsTool, adminOrgTool } from './admin-orgs';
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

/** Функции ИИ администратора платформы (П12) — по разделам таблицы доступов. */
export const ADMIN_TOOLS: readonly AiTool[] = [
  adminOrgsTool,
  adminOrgTool,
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
  adminDocsTool,
  adminAiLogTool,
];
