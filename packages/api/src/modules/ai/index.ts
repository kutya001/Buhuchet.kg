import type { ApiDeps } from '../../deps';
import { createModuleApp } from '../../module';
import { aiAdminModule } from './admin';
import { actRolesHandler, actRolesRoute } from './act-roles';
import { newLineHandler, newLineRoute } from './cps/routes';
import { closeHandler, closeRoute, connectionsHandler, connectionsRoute } from './connections';
import { answerHandler, answerRoute, consentHandler, consentRoute } from './consent';
import type { AppFetch } from './dispatch';
import { aiLogHandlers, aiLogRoutes, undoHandler, undoRoute } from './log-routes';
import { mcpHandler } from './mcp';
import { mineHandler, mineRoute, modeHandler, modeRoute } from './mine';
import * as proposal from './proposal-routes';
import { authorize, registerClient, resourceMetadata, serverMetadata, token } from './oauth';

/**
 * Подключение ИИ (доработки 25.12.2026; прототип v221): вход Claude по OAuth, адрес `/api/mcp` и методы
 * экранов. Адреса OAuth и MCP — по чужим форматам (RFC, MCP), поэтому без схем нашего API: их разбирает сам
 * модуль, а сайту они не нужны.
 */
export function aiModule(deps: ApiDeps, fetchApp: AppFetch) {
  const app = createModuleApp();
  app.get('/oauth/resource', resourceMetadata(deps));
  app.get('/oauth/server', serverMetadata(deps));
  app.post('/oauth/register', registerClient(deps));
  app.get('/oauth/authorize', authorize(deps));
  app.post('/oauth/token', token(deps));
  app.all('/mcp', mcpHandler(deps, fetchApp));
  const log = aiLogHandlers(deps);
  return aiAdminModule(deps, app)
    .openapi(aiLogRoutes.list, log.list)
    .openapi(aiLogRoutes.values, log.values)
    .openapi(aiLogRoutes.export, log.export)
    .openapi(aiLogRoutes.record, log.record)
    .openapi(undoRoute, undoHandler(deps))
    .openapi(consentRoute, consentHandler(deps))
    .openapi(answerRoute, answerHandler(deps))
    .openapi(connectionsRoute, connectionsHandler(deps))
    .openapi(closeRoute, closeHandler(deps))
    .openapi(mineRoute, mineHandler(deps))
    .openapi(modeRoute, modeHandler(deps))
    .openapi(actRolesRoute, actRolesHandler(deps))
    .openapi(proposal.proposalRoute, proposal.proposalHandler(deps))
    .openapi(proposal.acceptRoute, proposal.acceptHandler(deps))
    .openapi(newLineRoute, newLineHandler(deps))
    .openapi(proposal.rejectRoute, proposal.rejectHandler(deps))
    .openapi(proposal.textRoute, proposal.textHandler(deps))
    .openapi(proposal.sendRoute, proposal.sendHandler(deps))
    .openapi(proposal.copiedRoute, proposal.copiedHandler(deps));
}
