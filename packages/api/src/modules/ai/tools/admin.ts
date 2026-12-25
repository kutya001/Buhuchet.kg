import type { AiTool } from '../tool';
import { adminOrgsTool, adminOrgTool } from './admin-orgs';
import {
  adminDictionaryTool,
  adminDocsTool,
  adminFailuresTool,
  adminMaterialsTool,
  adminStorageTool,
} from './admin-platform';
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
  adminSubsTool,
  adminRequestsTool,
  adminRequestTool,
  adminFailuresTool,
  adminStorageTool,
  adminDictionaryTool,
  adminMaterialsTool,
  adminDocsTool,
];
