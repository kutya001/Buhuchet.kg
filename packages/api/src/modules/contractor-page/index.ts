import type { ApiDeps } from '../../deps';
import { createModuleApp } from '../../module';
import {
  changePageCodeHandler,
  changePageCodeRoute,
  disablePageHandler,
  disablePageRoute,
  enablePageHandler,
  enablePageRoute,
  enablePagesHandler,
  enablePagesRoute,
  getPageHandler,
  getPageRoute,
  pageCodeCopiedRoute,
  pageCopiedRoute,
  pageLogHandler,
  pageSectionsHandler,
  pageSectionsRoute,
  pageSentRoute,
} from './card';
import { publicPageDashHandler, publicPageDashRoute } from './dash';
import {
  adminCpHelpEditHandler,
  adminCpHelpEditRoute,
  adminCpHelpHandler,
  adminCpHelpRoute,
  publicPageTourHandler,
  publicPageTourRoute,
} from './help';
import { pageMessageHandler, pageMessageRoute } from './message';
import {
  pageForgotHandler,
  pageForgotRoute,
  pagePaidCompleteHandler,
  pagePaidCompleteRoute,
  pagePaidStartHandler,
  pagePaidStartRoute,
} from './paid';
import {
  publicPageCodeHandler,
  publicPageCodeRoute,
  publicPageFileHandler,
  publicPageFileRoute,
  publicPageHandler,
  publicPageRoute,
} from './public';
import {
  debtPageTelegramHandler,
  debtPageTelegramRoute,
  decidePageTelegramHandler,
  decidePageTelegramRoute,
  getPageTelegramHandler,
  getPageTelegramRoute,
  publicPageTelegramHandler,
  publicPageTelegramRoute,
} from './telegram';
import {
  pageVideoCoverHandler,
  pageVideoCoverRoute,
  pageVideoPlayHandler,
  pageVideoPlayRoute,
  pageVideoSeenHandler,
  pageVideoSeenRoute,
} from './video';
import {
  contractorFeeTelegramHandler,
  contractorFeeTelegramRoute,
  contractorFeeTelegramSendHandler,
  contractorFeeTelegramSendRoute,
} from '../telegram/client/fee';

/**
 * Модуль «Страница контрагента по ссылке» (задача 2.42): блок карточки — включить, выключить, сменить
 * код, разделы, скопировать и отправить ссылку, включение у выбранных; страница без входа — что
 * показать по ссылке и ввод кода; разделы самой страницы и файлы отчётов с неё (задача 2.43).
 */
export function contractorPageModule(deps: ApiDeps) {
  return (
    createModuleApp()
      .openapi(getPageRoute, getPageHandler(deps))
      .openapi(enablePageRoute, enablePageHandler(deps))
      .openapi(disablePageRoute, disablePageHandler(deps))
      .openapi(changePageCodeRoute, changePageCodeHandler(deps))
      .openapi(pageSectionsRoute, pageSectionsHandler(deps))
      .openapi(pageCopiedRoute, pageLogHandler(deps, 'page_copy'))
      .openapi(pageCodeCopiedRoute, pageLogHandler(deps, 'page_code_copy'))
      .openapi(pageSentRoute, pageLogHandler(deps, 'page_send'))
      .openapi(enablePagesRoute, enablePagesHandler(deps))
      .openapi(publicPageRoute, publicPageHandler(deps))
      .openapi(publicPageCodeRoute, publicPageCodeHandler(deps))
      .openapi(publicPageFileRoute, publicPageFileHandler(deps))
      // Блок «Дашборды» (доработки 11.12.2026: дашборды в Витрине данных и просмотр по ссылке, блок 7).
      .openapi(publicPageDashRoute, publicPageDashHandler(deps))
      // «Я оплатил» и «Забыли код? Прислать в Telegram» (доработки 14.11.2026, блок 6).
      .openapi(pagePaidStartRoute, pagePaidStartHandler(deps))
      .openapi(pagePaidCompleteRoute, pagePaidCompleteHandler(deps))
      .openapi(pageForgotRoute, pageForgotHandler(deps))
      // «Написать бухгалтеру» (доработки 20.12.2026, сайт П9).
      .openapi(pageMessageRoute, pageMessageHandler(deps))
      // Подсказки и обучение (доработки 15.11.2026): конец обзора страницы и вкладка Админки.
      .openapi(publicPageTourRoute, publicPageTourHandler(deps))
      .openapi(adminCpHelpRoute, adminCpHelpHandler(deps))
      .openapi(adminCpHelpEditRoute, adminCpHelpEditHandler(deps))
      // Видео для контрагентов в «Помощи» (решение заказчика 24.12.2026, прототип v220).
      .openapi(pageVideoCoverRoute, pageVideoCoverHandler(deps))
      .openapi(pageVideoPlayRoute, pageVideoPlayHandler(deps))
      .openapi(pageVideoSeenRoute, pageVideoSeenHandler(deps))
      // Telegram контрагента (задача К3): список и решения в карточке, ссылка на бота со страницы.
      .openapi(getPageTelegramRoute, getPageTelegramHandler(deps))
      // Раньше «…/telegram/{linkId}»: иначе «debt» разбирается как номер подключения.
      .openapi(debtPageTelegramRoute, debtPageTelegramHandler(deps))
      .openapi(decidePageTelegramRoute, decidePageTelegramHandler(deps))
      .openapi(publicPageTelegramRoute, publicPageTelegramHandler(deps))
      // «Напомнить в Telegram» об оплате за обслуживание (доработки 14.11.2026, блок 4, пункт 5).
      .openapi(contractorFeeTelegramRoute, contractorFeeTelegramHandler(deps))
      .openapi(contractorFeeTelegramSendRoute, contractorFeeTelegramSendHandler(deps))
  );
}
