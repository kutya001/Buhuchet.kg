# Закрытый месяц: где стоит проверка

Доработки 01.01.2027, правила Н4, Н7, Н7а, О1–О5 (прототип v229 `mgmt-close.js`). Одна проверка — `packages/db/src/mgmt/closing/month-lock.ts`: `assertMonthOpen(tx, …)` и `monthLock(tx)`. Запись держит общую блокировку до конца транзакции, закрытие — исключительную: месяц не закроется посреди чужой записи. Функция «Учёт» выключена — запрета нет.

**Новый метод записи** отчётов, задач, показателей, денег, зарплаты или обслуживания зовёт проверку до первой записи и добавляет строку сюда.

Отказ человеку — 409 `mgmt_month_closed` с текстом «… месяц закрыт». Массовые действия пропускают закрытые строки и называют причину; задачи по расписанию молча их не трогают.

## Проверка есть

| Раздел | Методы (`packages/db/src`) | По какой дате |
| --- | --- | --- |
| Операции «Учёта» (`ops`) | `mgmt/money`: `createFirmExpense`, `updateFirmExpense`, `payFirmExpense`, `deleteFirmExpense`, `createFirmMove`, `deleteFirmMove`, `saveFirmReconciliation`, `assignFirmAccount`; `mgmt/reports`: `skipRecurring`, `saveFirmPlan` | дата денег и месяц расхода, прежние и новые; у разложенного — все его месяцы; при смене статьи — и даты оплат |
| Деньги клиентов (`fin`) | `money/money-tax`: `createReceipt`, `payReport`, `cancelPayment`; `finance`: `writeOff`, `transferToEmployee`, `correctReceipt`, `deleteOperation`, `editOperation`, `editReceipt`, `revisionRefund`, `moveOperation` | дата операции, прежняя и новая |
| Обслуживание, услуги, проекты (`fee`) | часть платы в поступлении: `createReceipt`, `editReceipt`, `deleteOperation`, перенос другому контрагенту — открыты должны быть оба раздела, `fin` и `fee`; `fees`: `addTariff`, `editTariff`, `withdrawTariff`, `deleteTariff`, `markFeeOff`, `markFeeOwn`, `setFeeFirstMonth`, `createFeePayment`, `createFeeRefund`; `finance-edit`: `editFeePayment`, `deleteFeePayment`; `one-off-services`: создание, правка и удаление услуги и её оплат; `project-payments`: создание, возврат, правка и удаление оплаты | дата оплаты; у ставки — «с какого месяца» |
| Зарплата и бонусы (`pay`) | `mgmt/payroll`: ведомости (`createPaySheet`, `recalcPaySheet`, `editPaySheet`, `approvePaySheet`, `startPayFix`, `cancelPayFix`, `deletePaySheet`), деньги (`payPayList`, `cancelPayOut`, `payPayrollTax`, `cancelPayrollTax`), «Удержать» (`withholdOverpaid`, `cancelWithhold`), люди (`savePayTerms` — новые условия с месяца, `dismissPayPerson`, `addPayPremium`, `deletePayPremium`, `addPayAbsence`, `deletePayAbsence`, `setSickAmounts`, `markTimesheet`); `finance/bonuses`: `writeOffBonus`, `undoBonusWriteoff` | месяц ведомости и дата выплаты |
| Отчёты (`rep`) | `report-submit`: `submitReport`, `submitReports`, `setReportAmount`, `restoreReportAmount`, `markReportsNotRequired`, `setReportStep`, `rollbackReport`; `report-past`: `closePastReports`, `undoPastReports` (отчёты закрытого месяца пропускаются, окно пишет их число); `reports`: создание по сроку и вручную, места учёта, назначения, пересчёт сроков, `changeReportDue`, `changeReportTerm`, `dropReports`; `ai-reports`: отмена через ИИ | срок сдачи, прежний и новый |
| Задачи (`task`) | `createTask`, `updateTask`, `changeTaskStatus`, `cancelOffMonthTasks`, `insertSeriesTask`, `updateLaterSeriesTasks` | срок задачи, прежний и новый |
| Показатели (`kpi`) | `saveIndicatorValues`, `setFillStatus` (откат), ввод из Excel | месяц показателя: внесённый до закрытия не меняется, пустой можно внести |
| Контрагенты (`cp`) | `changeService` (приостановка, архив, возврат), `linkRereg` (новый ИНН), `updateContractor` — перенос даты начала через закрытый месяц | месяц перемены |

Кнопки Telegram-бота, ответ боту, ИИ, массовые действия и ввод из Excel идут через те же методы.

## Проверка не нужна

| Методы | Потому что |
| --- | --- |
| `createPayList`, `editPayList`, `deletePayList` | черновик ведомости денег не двигает: за закрытый месяц можно выплатить остаток сегодняшней датой, дату проверяет `payPayList` |
| первые условия оплаты (`savePayTerms`) | утверждённые документы хранят свои строки; новые условия у человека с условиями проверяются |
| `createRevision` | Н7: уточнённый отчёт за закрытый период — новая запись |
| `submitReport` и `setReportStep` у отчёта «Орган не принял» | Н7а: отказ органа и повторная сдача разрешены, сумма не меняется |
| Оплата налога сегодняшней датой по отчёту закрытого месяца | Н7: проверяется дата денег, а не отчёта |
| `confirmReport`, `confirmReports`, `returnReportForFix`, `confirmWaitingReports`, `confirmSubmittedWhileOff`, `resetInWorkReports` | подтверждение сдачи и переключатели учётной политики: сумма и срок прежние |
| `changeReportsResponsible`, `changeReportResponsible`, `moveEmployeeReports`, `moveUnfinishedReports`, `assignContractors`, `moveContractorTasks`, `moveEmployeeTasks`, `moveContractorSeries`, `moveEmployeeSeries` | смена ответственного цифры месяца не меняет |
| Файлы, комментарии, история | Н7: приложить документ можно всегда |
| `createContractor`, `deleteContractor` | новая карточка; удаляется только карточка без записей. Отчёты закрытого месяца ей не создаются; начисления за прошлые месяцы, если их выбрали, покажет «Изменилось после закрытия» |
| `writeServicePeriods`, `setReportStatuses`, `insertReceiptFeePayments`, `saveServiceBonuses`, `saveSheetRows`, `syncMoneyHolders`, `syncFillStatuses` и другие внутренние | их зовут методы из первой таблицы, проверка — там |
| `createProject`, `updateProject`, `setProjectStatus`, `setProjectWorkDone` | доход фирмы считается по оплатам проекта, а они проверяются |
| `insertIndicator`, `reorderIndicators`, `deleteIndicator`, `writeTargets` | список показателей; с внесёнными значениями показатель не удаляется |
| `createSeries`, `updateSeries`, `setSeriesFacts` | правило повтора; сами задачи проверяются |
| `createPayList`, `editPayList`, `deletePayList`, `cancelPayFix` | список и отмена исправления — ещё не деньги: проверяют выплата (`payPayList`) и утверждение; общая блокировка при этом берётся |
| Первые условия сотрудника (`savePayTerms` без прежних), `savePayWorker`, `extendInternship`, `savePayOpening`, остатки счетов на начало в `saveFirmSettings` | вводные данные до начала учёта: документы закрытых месяцев их не пересчитывают, расхождение покажет «Изменилось после закрытия» |
| `linkFirst`, `moveLinks` (связь расхода с плановым платежом), `attachTaskToSeries` | меняется только связь, не деньги и не срок |
| `applyBulkParams`, `decidePlanned`, `savePlanned` | сами данных не пишут: зовут методы первой таблицы |
| `saveMoneySettings`, `saveFeeLate`, счета и кошельки, контакты, договоры, `addTaskComment`, `addProjectWork` | настройки и справочное: цифр месяца не меняют |
| `updateIndicator`, `archiveIndicator`, `insertIndicatorImport` | настройка показателя и запись о загрузке; сами значения проверяет `saveIndicatorValues` |
| Справочники фирмы, `addRecurring`, `updateRecurring`, `deleteRecurring` | план и названия: записанные деньги прежние |
| `saveFirmSettings`, `savePayDay` | дату начала учёта и остатки на начало при закрытом месяце не меняет сам метод (`hasClosed`) |
| `closeMonth` («Списания в бонус») | у фирм с «Учётом» закрывает документ: метод отвечает отказом |
| Предложения и журнал ИИ | это ещё не запись: «Принять» проходит через методы первой таблицы |
