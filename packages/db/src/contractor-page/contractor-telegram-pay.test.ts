import { createHash, randomUUID } from 'node:crypto';
import {
  bishkekDate,
  defaultOrgPolicy,
  RecordChangedError,
  RecordNotFoundError,
  type BotMessage,
} from '@buhuchet/domain';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withOrgContext } from '../context';
import { enableContractorPage, tryContractorPageCode } from './contractor-page';
import {
  decideContractorTelegram,
  issueContractorTelegramLink,
  peekContractorTelegramLink,
  startContractorTelegram,
} from './contractor-telegram';
import {
  contractorDebtSwitch,
  contractorTelegramDebtSettings,
  debtLinkIds,
  setContractorDebtOff,
  setContractorTelegramNoDebt,
  unsentDebtMessages,
} from './contractor-telegram-debt';
import { attachPayClaimReceipt } from './contractor-pay-claims';
import {
  answerContractorTelegramAsk,
  autoPayLinkIds,
  contractorsWithTelegram,
  contractorTelegramAskTarget,
  contractorTelegramPayOn,
  contractorTelegramPressTarget,
  contractorTelegramReceiptTarget,
  contractorTelegramRecipients,
  insertContractorTelegramMessage,
  lockContractorTelegramMessage,
  lockPendingClientFile,
  markContractorTelegramMessage,
  openReceiptAsks,
  recentManualPaySends,
  refreshContractorTelegramMessage,
  saveContractorTelegramMessage,
  unsentAutoPayMessages,
} from './contractor-telegram-pay';
import { createContractor, type ContractorFields } from '../contractors/contractors';
import { readHistory } from '../history';
import { createOrganization, type CreatedOrganization } from '../organizations';
import {
  contractorPages,
  contractorPayClaims,
  contractors,
  contractorSentFiles,
  contractorTelegramLinks,
  contractorTelegramMessages,
  organizations,
  orgSettings,
} from '../schema';
import {
  createTestDatabase,
  databaseAvailable,
  seedAccessReference,
  seedAllPlatformDictionaries,
  type TestDatabase,
} from '../testing';

const permissionDenied = expect.objectContaining({
  cause: expect.objectContaining({ code: '42501' }),
});
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

const contractor = (inn: string, name: string): ContractorFields => ({
  name,
  inn,
  phone: '+996505890076',
  kind: 'regular',
  formCode: 'ФС-01',
  regimeCode: 'РЕЖ-01',
  regime2Code: null,
  gked: '46.34.0',
  gkedExtra: [],
  taxOfficeCode: null,
  bizSize: 'small',
  benefits: [],
  bases: [],
  responsibleEmployeeId: null,
  head: '',
  contact: '',
  contractNo: '',
  contractDate: null,
  note: '',
  registration: {},
  startDate: '2024-07-16',
  firstMonthMode: 'full',
  feeDay: 10,
  paysTo: 'emp',
  gkedConfirmation: null,
});

const PAY: BotMessage = {
  heading: 'Налоги к оплате до 20.11.2026',
  text: 'Налоги за октябрь 2026',
  buttons: [
    [
      { text: 'Оплатил', action: 'cpPaid', arg: '2026-10' },
      { text: 'Вопрос бухгалтеру', action: 'cpAsk', arg: '2026-10' },
    ],
  ],
};
const ASK: BotMessage = { text: 'Напишите ваш вопрос' };

describe.skipIf(!databaseAvailable())('«К оплате» клиенту в Telegram: данные', () => {
  let db: TestDatabase;
  let a: CreatedOrganization;
  let b: CreatedOrganization;
  let cpA = '';
  let cpB = '';
  let linkA = '';
  let linkA2 = '';
  let linkB = '';
  const INN_A = '03807819461915';
  const INN_B = '03807819461916';
  const CHAT_A = 1001;
  const CHAT_A2 = 1002;
  const CHAT_B = 2001;

  const inA = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
    withOrgContext(db.app.db, { orgId: a.orgId, userId: a.ownerUserId }, fn);
  const inB = <T>(fn: Parameters<typeof withOrgContext<T>>[2]) =>
    withOrgContext(db.app.db, { orgId: b.orgId, userId: b.ownerUserId }, fn);
  /** Бот без входа: контекст организации сообщения без пользователя. */
  const asBot = <T>(orgId: string, fn: Parameters<typeof withOrgContext<T>>[2]) =>
    withOrgContext(db.app.db, { orgId, userId: null }, fn);
  const features = (orgId: string, patch: Record<string, boolean>) =>
    db.admin.db
      .update(orgSettings)
      .set({ features: { ...defaultOrgPolicy().features, cppage: true, telegram: true, ...patch } })
      .where(eq(orgSettings.orgId, orgId));

  let seq = 0;
  /** Клиент открыл страницу, нажал «Подключить Telegram» и «Старт», сотрудник подтвердил. */
  async function connect(
    org: CreatedOrganization,
    slug: string,
    inn: string,
    contractorId: string,
    chatId: number,
  ) {
    const grant = hash(`grant-${slug}-${++seq}`);
    const opened = await tryContractorPageCode(db.app.db, {
      slug,
      inn,
      code: '482915',
      ipHash: hash('ip'),
      tokenHash: grant,
    });
    expect(opened.outcome).toBe('ok');
    const token = hash(`t-${++seq}`);
    expect(
      await issueContractorTelegramLink(db.app.db, {
        slug,
        inn,
        grantHash: grant,
        tokenHash: token,
      }),
    ).toBe('ok');
    const peek = await peekContractorTelegramLink(db.app.db, token, chatId);
    if (peek?.state !== 'ok') throw new Error('ссылка не выдана');
    const res = await asBot(peek.orgId, (tx) =>
      startContractorTelegram(tx, { tokenHash: token, chatId, name: `@chat${chatId}` }),
    );
    if (res.outcome !== 'asked') throw new Error(`запрос не создан: ${res.outcome}`);
    await withOrgContext(db.app.db, { orgId: org.orgId, userId: org.ownerUserId }, (tx) =>
      decideContractorTelegram(tx, {
        contractorId,
        linkId: res.linkId,
        action: 'approve',
        version: 1,
      }),
    );
    return res.linkId;
  }

  const DAY = '2026-10-18';
  const NEXT_DAY = '2026-10-19';
  const payInput = (linkId: string, chatId: number, auto = false) => ({
    contractorId: cpA,
    linkId,
    chatId,
    kind: 'pay' as const,
    month: '2026-10' as const,
    total: 625_050,
    auto,
    // Само «К оплате» — одно на подключение, месяц и день отправки (доработки 14.11.2026, этап 2).
    ...(auto ? { day: DAY } : {}),
    payload: PAY,
  });
  /** Записать сообщение и отметить отправленным с этим номером. */
  const sentPay = async (linkId: string, chatId: number, messageId: number, auto = false) =>
    inA(async (tx) => {
      const id = (await insertContractorTelegramMessage(tx, payInput(linkId, chatId, auto)))!;
      await markContractorTelegramMessage(tx, id, messageId);
      return id;
    });

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedAccessReference(db.admin.db);
    await seedAllPlatformDictionaries(db.admin.db);
    const owner = (login: string) => ({ fullName: 'Владелец', login, passwordHash: 'x' });
    a = await createOrganization(db.app.db, {
      name: 'Организация А',
      inn: '01811201810456',
      slug: 'pay-a',
      owner: owner('pay-owner-a'),
    });
    b = await createOrganization(db.app.db, {
      name: 'Организация Б',
      inn: '02811201810457',
      slug: 'pay-b',
      owner: owner('pay-owner-b'),
    });
    await features(a.orgId, {});
    await features(b.orgId, {});
    cpA = await inA((tx) => createContractor(tx, a.orgId, contractor(INN_A, 'ОсОО «Укс»'), null));
    cpB = await inB((tx) => createContractor(tx, b.orgId, contractor(INN_B, 'ОсОО «Чужой»'), null));
    await inA((tx) => enableContractorPage(tx, cpA, '482915'));
    await inB((tx) => enableContractorPage(tx, cpB, '482915'));
    linkA = await connect(a, 'pay-a', INN_A, cpA, CHAT_A);
    linkA2 = await connect(a, 'pay-a', INN_A, cpA, CHAT_A2);
    linkB = await connect(b, 'pay-b', INN_B, cpB, CHAT_B);
  });

  afterAll(async () => {
    await db?.drop();
  });

  beforeEach(async () => {
    await db.admin.db.delete(contractorTelegramMessages);
  });

  it('получатели — подключённые Telegram, пока раздел «Telegram» страницы действует', async () => {
    const recipients = () => inA((tx) => contractorTelegramRecipients(tx, cpA));
    const withTelegram = () => inA((tx) => contractorsWithTelegram(tx));
    expect(await recipients()).toEqual([
      { linkId: linkA, chatId: CHAT_A, name: `@chat${CHAT_A}`, noDebt: false },
      { linkId: linkA2, chatId: CHAT_A2, name: `@chat${CHAT_A2}`, noDebt: false },
    ]);
    expect(await withTelegram()).toEqual([cpA]);

    // Раздел скрыт у контрагента.
    await db.admin.db
      .update(contractorPages)
      .set({ hiddenSections: ['tg'] })
      .where(eq(contractorPages.contractorId, cpA));
    expect(await recipients()).toEqual([]);
    expect(await withTelegram()).toEqual([]);
    await db.admin.db
      .update(contractorPages)
      .set({ hiddenSections: [] })
      .where(eq(contractorPages.contractorId, cpA));

    // Раздел выключен у организации.
    const [before] = await db.admin.db
      .select({ sections: orgSettings.pageSections })
      .from(orgSettings)
      .where(eq(orgSettings.orgId, a.orgId));
    await db.admin.db
      .update(orgSettings)
      .set({ pageSections: before!.sections.filter((s) => s !== 'tg') })
      .where(eq(orgSettings.orgId, a.orgId));
    expect(await recipients()).toEqual([]);
    expect(await withTelegram()).toEqual([]);
    await db.admin.db
      .update(orgSettings)
      .set({ pageSections: before!.sections })
      .where(eq(orgSettings.orgId, a.orgId));

    // Контрагент в архиве.
    await db.admin.db
      .update(contractors)
      .set({ serviceStatus: 'archived' })
      .where(eq(contractors.id, cpA));
    expect(await recipients()).toEqual([]);
    expect(await withTelegram()).toEqual([]);
    await db.admin.db
      .update(contractors)
      .set({ serviceStatus: 'active' })
      .where(eq(contractors.id, cpA));

    // Организация заблокирована — её клиентам бот не пишет.
    await db.admin.db
      .update(organizations)
      .set({ status: 'blocked' })
      .where(eq(organizations.id, a.orgId));
    expect(await recipients()).toEqual([]);
    expect(await withTelegram()).toEqual([]);
    await db.admin.db
      .update(organizations)
      .set({ status: 'active' })
      .where(eq(organizations.id, a.orgId));

    // Отключённый чат сообщений не получает.
    await db.admin.db
      .update(contractorTelegramLinks)
      .set({ status: 'off' })
      .where(eq(contractorTelegramLinks.id, linkA2));
    expect((await recipients()).map((r) => r.chatId)).toEqual([CHAT_A]);
    await db.admin.db
      .update(contractorTelegramLinks)
      .set({ status: 'on' })
      .where(eq(contractorTelegramLinks.id, linkA2));
    expect(await recipients()).toHaveLength(2);
  });

  it('«Отправлять «К оплате» контрагентам»: настройка организации и обе функции', async () => {
    expect(await inA((tx) => contractorTelegramPayOn(tx))).toBe(false);
    await db.admin.db
      .update(orgSettings)
      .set({ cpTgPay: true })
      .where(eq(orgSettings.orgId, a.orgId));
    try {
      expect(await inA((tx) => contractorTelegramPayOn(tx))).toBe(true);
      // Настройка организации А организацию Б не включает.
      expect(await inB((tx) => contractorTelegramPayOn(tx))).toBe(false);
      await features(a.orgId, { telegram: false });
      expect(await inA((tx) => contractorTelegramPayOn(tx))).toBe(false);
      await features(a.orgId, { cppage: false });
      expect(await inA((tx) => contractorTelegramPayOn(tx))).toBe(false);
    } finally {
      await features(a.orgId, {});
      await db.admin.db
        .update(orgSettings)
        .set({ cpTgPay: false })
        .where(eq(orgSettings.orgId, a.orgId));
    }
  });

  it('сообщение: запись до отправки, отметка отправки, автор и организация — из контекста', async () => {
    const id = (await inA((tx) => insertContractorTelegramMessage(tx, payInput(linkA, CHAT_A))))!;
    const row = async () =>
      (
        await db.admin.db
          .select()
          .from(contractorTelegramMessages)
          .where(eq(contractorTelegramMessages.id, id))
      )[0]!;
    expect(await row()).toMatchObject({
      orgId: a.orgId,
      contractorId: cpA,
      linkId: linkA,
      chatId: CHAT_A,
      messageId: null,
      kind: 'pay',
      month: '2026-10',
      total: 625_050,
      auto: false,
      attempts: 0,
      answeredAt: null,
      sentBy: a.ownerUserId,
      payload: PAY,
    });
    // Не ушло — только счёт попыток; ушло — номер сообщения.
    await inA((tx) => markContractorTelegramMessage(tx, id, null));
    expect(await row()).toMatchObject({ messageId: null, attempts: 1 });
    await inA((tx) => markContractorTelegramMessage(tx, id, 77));
    expect(await row()).toMatchObject({ messageId: 77, attempts: 2 });
    expect(await inA((tx) => recentManualPaySends(tx, cpA))).toBe(1);
    // Одна отправка в два чата — одна отправка, а не две.
    await inA(async (tx) => {
      await insertContractorTelegramMessage(tx, payInput(linkA, CHAT_A));
      await insertContractorTelegramMessage(tx, payInput(linkA2, CHAT_A2));
    });
    expect(await inA((tx) => recentManualPaySends(tx, cpA))).toBe(2);
  });

  it('само «К оплате» — одна строка на подключение, месяц и день; не ушедшее повторяется до предела попыток', async () => {
    const first = await inA((tx) =>
      insertContractorTelegramMessage(tx, payInput(linkA, CHAT_A, true)),
    );
    expect(first).toBeTruthy();
    expect(
      await inA((tx) => insertContractorTelegramMessage(tx, payInput(linkA, CHAT_A, true))),
    ).toBeNull();
    // Другой чат, другой месяц и ручная отправка — свои строки.
    expect(
      await inA((tx) => insertContractorTelegramMessage(tx, payInput(linkA2, CHAT_A2, true))),
    ).toBeTruthy();
    expect(
      await inA((tx) =>
        insertContractorTelegramMessage(tx, {
          ...payInput(linkA, CHAT_A, true),
          month: '2026-11',
        }),
      ),
    ).toBeTruthy();
    expect(
      await inA((tx) => insertContractorTelegramMessage(tx, payInput(linkA, CHAT_A))),
    ).toBeTruthy();
    // Другой отмеченный день — своя строка (здесь сразу ушедшая).
    const nextDay = await inA((tx) =>
      insertContractorTelegramMessage(tx, { ...payInput(linkA, CHAT_A, true), day: NEXT_DAY }),
    );
    expect(nextDay).toBeTruthy();
    await inA((tx) => markContractorTelegramMessage(tx, nextDay!, 600));
    // Прежняя версия сайта пишет само «К оплате» без дня (миграции идут до выкладки, откат версии базу
    // не откатывает): день ставит база — сегодняшний по Бишкеку, второе в тот же день не записывается.
    const legacy = await inA((tx) =>
      insertContractorTelegramMessage(tx, { ...payInput(linkA2, CHAT_A2, true), day: null }),
    );
    expect(legacy).toBeTruthy();
    const [legacyRow] = await inA((tx) =>
      tx
        .select({ day: contractorTelegramMessages.day })
        .from(contractorTelegramMessages)
        .where(eq(contractorTelegramMessages.id, legacy!)),
    );
    expect(legacyRow?.day).toBe(bishkekDate(new Date()));
    await inA((tx) => markContractorTelegramMessage(tx, legacy!, 700));
    expect(
      await inA((tx) =>
        insertContractorTelegramMessage(tx, { ...payInput(linkA2, CHAT_A2, true), day: null }),
      ),
    ).toBeNull();
    expect(await inA((tx) => autoPayLinkIds(tx, cpA, '2026-10', DAY))).toEqual(
      new Set([linkA, linkA2]),
    );
    expect(await inA((tx) => autoPayLinkIds(tx, cpA, '2026-10', NEXT_DAY))).toEqual(
      new Set([linkA]),
    );
    // Ручные отправки само сообщение не считает, и наоборот.
    expect(await inA((tx) => recentManualPaySends(tx, cpA))).toBe(1);

    const unsent = () => inA((tx) => unsentAutoPayMessages(tx, cpA, '2026-10', 3));
    expect((await unsent()).map((m) => m.chatId).sort()).toEqual([CHAT_A, CHAT_A2]);
    await inA((tx) => markContractorTelegramMessage(tx, first!, 501));
    expect((await unsent()).map((m) => m.chatId)).toEqual([CHAT_A2]);
    const [left] = await unsent();
    // Перед повтором не ушедшее собирается заново: итог и сообщение — сегодняшние.
    const next: BotMessage = { ...PAY, text: 'Налоги за октябрь 2026: к оплате 100,00 сом.' };
    expect(
      await inA((tx) =>
        refreshContractorTelegramMessage(tx, left!.id, { total: 10_000, payload: next }),
      ),
    ).toBe(true);
    expect(
      (
        await db.admin.db
          .select({
            total: contractorTelegramMessages.total,
            payload: contractorTelegramMessages.payload,
          })
          .from(contractorTelegramMessages)
          .where(eq(contractorTelegramMessages.id, left!.id))
      )[0],
    ).toEqual({ total: 10_000, payload: next });
    // Ушедшее сообщение не пересобирается: по его итогу клиент жмёт «Оплатил».
    expect(
      await inA((tx) =>
        refreshContractorTelegramMessage(tx, first!, { total: 10_000, payload: next }),
      ),
    ).toBe(false);
    for (let i = 0; i < 3; i++) {
      await inA((tx) => markContractorTelegramMessage(tx, left!.id, null));
    }
    expect(await unsent()).toEqual([]);
  });

  it('нажатие клиента: сообщение находится только по своему чату и номеру', async () => {
    const id = await sentPay(linkA, CHAT_A, 501);
    const idB = await inB(async (tx) => {
      const row = (await insertContractorTelegramMessage(tx, {
        ...payInput(linkB, CHAT_B),
        contractorId: cpB,
      }))!;
      await markContractorTelegramMessage(tx, row, 601);
      return row;
    });
    expect(await contractorTelegramPressTarget(db.app.db, CHAT_A, 501)).toEqual({
      id,
      orgId: a.orgId,
      contractorId: cpA,
      linkId: linkA,
      kind: 'pay',
      linked: true,
    });
    expect(await contractorTelegramPressTarget(db.app.db, CHAT_B, 601)).toMatchObject({
      id: idB,
      orgId: b.orgId,
      contractorId: cpB,
    });
    // Чужой чат, чужой номер, неотправленное сообщение — не находятся.
    expect(await contractorTelegramPressTarget(db.app.db, CHAT_A2, 501)).toBeNull();
    expect(await contractorTelegramPressTarget(db.app.db, CHAT_B, 501)).toBeNull();
    expect(await contractorTelegramPressTarget(db.app.db, CHAT_A, 601)).toBeNull();
    expect(await contractorTelegramPressTarget(db.app.db, CHAT_A, 999)).toBeNull();

    // Подключение больше не действует: отключён, архив, организация заблокирована.
    const linked = async () =>
      (await contractorTelegramPressTarget(db.app.db, CHAT_A, 501))!.linked;
    await db.admin.db
      .update(contractorTelegramLinks)
      .set({ status: 'off' })
      .where(eq(contractorTelegramLinks.id, linkA));
    expect(await linked()).toBe(false);
    expect(
      await asBot(a.orgId, async (tx) => (await lockContractorTelegramMessage(tx, id, CHAT_A))!),
    ).toMatchObject({ linked: false, name: `@chat${CHAT_A}`, month: '2026-10', total: 625_050 });
    await db.admin.db
      .update(contractorTelegramLinks)
      .set({ status: 'on' })
      .where(eq(contractorTelegramLinks.id, linkA));
    await db.admin.db
      .update(contractors)
      .set({ serviceStatus: 'archived' })
      .where(eq(contractors.id, cpA));
    expect(await linked()).toBe(false);
    await db.admin.db
      .update(contractors)
      .set({ serviceStatus: 'active' })
      .where(eq(contractors.id, cpA));
    await db.admin.db
      .update(organizations)
      .set({ status: 'blocked' })
      .where(eq(organizations.id, a.orgId));
    expect(await linked()).toBe(false);
    await db.admin.db
      .update(organizations)
      .set({ status: 'active' })
      .where(eq(organizations.id, a.orgId));
    expect(await linked()).toBe(true);
  });

  it('сообщение под блокировкой: только своей организации и своего чата; кнопка гаснет', async () => {
    const id = await sentPay(linkA, CHAT_A, 501);
    const locked = await asBot(a.orgId, (tx) => lockContractorTelegramMessage(tx, id, CHAT_A));
    expect(locked).toEqual({
      message: PAY,
      month: '2026-10',
      total: 625_050,
      answered: false,
      name: `@chat${CHAT_A}`,
      linked: true,
    });
    expect(await asBot(a.orgId, (tx) => lockContractorTelegramMessage(tx, id, CHAT_A2))).toBeNull();
    expect(await asBot(b.orgId, (tx) => lockContractorTelegramMessage(tx, id, CHAT_A))).toBeNull();
    const after: BotMessage = { ...PAY, buttons: [[{ text: '✓ Сообщили бухгалтеру', off: true }]] };
    await asBot(a.orgId, (tx) => saveContractorTelegramMessage(tx, id, after));
    expect(
      (await asBot(a.orgId, (tx) => lockContractorTelegramMessage(tx, id, CHAT_A)))!.message,
    ).toEqual(after);
    // Чужая организация кнопки не погасит.
    await asBot(b.orgId, (tx) => saveContractorTelegramMessage(tx, id, PAY));
    expect(
      (await asBot(a.orgId, (tx) => lockContractorTelegramMessage(tx, id, CHAT_A)))!.message,
    ).toEqual(after);
    // Раздел «Telegram» страницы скрыт у контрагента — подключение не действует, кнопки не работают.
    await db.admin.db
      .update(contractorPages)
      .set({ hiddenSections: ['tg'] })
      .where(eq(contractorPages.contractorId, cpA));
    expect(
      (await asBot(a.orgId, (tx) => lockContractorTelegramMessage(tx, id, CHAT_A)))!.linked,
    ).toBe(false);
    await db.admin.db
      .update(contractorPages)
      .set({ hiddenSections: [] })
      .where(eq(contractorPages.contractorId, cpA));
    expect(
      (await asBot(a.orgId, (tx) => lockContractorTelegramMessage(tx, id, CHAT_A)))!.linked,
    ).toBe(true);
  });

  it('просьба «напишите вопрос»: по ответу на неё или последняя за сутки; отвеченная закрыта', async () => {
    const ask = async (linkId: string, chatId: number, messageId: number | null) =>
      inA(async (tx) => {
        const id = (await insertContractorTelegramMessage(tx, {
          contractorId: cpA,
          linkId,
          chatId,
          kind: 'ask',
          payload: ASK,
        }))!;
        if (messageId !== null) await markContractorTelegramMessage(tx, id, messageId);
        return id;
      });
    expect(await contractorTelegramAskTarget(db.app.db, CHAT_A, null)).toBeNull();
    const first = await ask(linkA, CHAT_A, 701);
    // Не отправленная просьба вопроса не ждёт.
    await ask(linkA2, CHAT_A2, null);
    expect(await contractorTelegramAskTarget(db.app.db, CHAT_A2, null)).toBeNull();

    expect(await contractorTelegramAskTarget(db.app.db, CHAT_A, null)).toEqual({
      id: first,
      orgId: a.orgId,
      contractorId: cpA,
      linkId: linkA,
      kind: 'ask',
      linked: true,
    });
    expect(await contractorTelegramAskTarget(db.app.db, CHAT_A, 701)).toMatchObject({ id: first });
    // Ответ на другое сообщение и чужой чат — не вопрос.
    expect(await contractorTelegramAskTarget(db.app.db, CHAT_A, 702)).toBeNull();
    expect(await contractorTelegramAskTarget(db.app.db, CHAT_A2, 701)).toBeNull();
    expect(await contractorTelegramAskTarget(db.app.db, CHAT_B, 701)).toBeNull();
    // Сообщение «К оплате» — не просьба.
    await sentPay(linkA, CHAT_A, 501);
    expect(await contractorTelegramAskTarget(db.app.db, CHAT_A, 501)).toBeNull();

    // Просьба старше суток без ответа на неё не действует, по ответу на неё — действует.
    await db.admin.db
      .update(contractorTelegramMessages)
      .set({ createdAt: sql`now() - interval '25 hours'` })
      .where(eq(contractorTelegramMessages.id, first));
    expect(await contractorTelegramAskTarget(db.app.db, CHAT_A, null)).toBeNull();
    expect(await contractorTelegramAskTarget(db.app.db, CHAT_A, 701)).toMatchObject({ id: first });

    // Отключённый Telegram вопросов не задаёт: просьба находится, но подключение не действует.
    await db.admin.db
      .update(contractorTelegramLinks)
      .set({ status: 'off' })
      .where(eq(contractorTelegramLinks.id, linkA));
    expect(await contractorTelegramAskTarget(db.app.db, CHAT_A, 701)).toMatchObject({
      id: first,
      linked: false,
    });
    await db.admin.db
      .update(contractorTelegramLinks)
      .set({ status: 'on' })
      .where(eq(contractorTelegramLinks.id, linkA));

    // Ответ принимается один раз, и только своей организацией.
    expect(await asBot(b.orgId, (tx) => answerContractorTelegramAsk(tx, first))).toBe(false);
    expect(await asBot(a.orgId, (tx) => answerContractorTelegramAsk(tx, first))).toBe(true);
    expect(await asBot(a.orgId, (tx) => answerContractorTelegramAsk(tx, first))).toBe(false);
    expect(await contractorTelegramAskTarget(db.app.db, CHAT_A, 701)).toBeNull();
  });

  it('просьба «Пришлите чек»: по ответу на неё или последняя за день; отменённая, отвеченная и чужая — нет', async () => {
    const receiptAsk = (arg: string, day = DAY, off = false): BotMessage => ({
      text: 'Пришлите чек ответом на это сообщение',
      ask: { action: 'cpReceipt', arg, kind: 'file', day, ...(off ? { off: true } : {}) },
    });
    const ask = async (
      linkId: string,
      chatId: number,
      messageId: number | null,
      payload: BotMessage,
      kind: 'receipt' | 'ask' = 'receipt',
    ) =>
      asBot(a.orgId, async (tx) => {
        const id = (await insertContractorTelegramMessage(tx, {
          contractorId: cpA,
          linkId,
          chatId,
          kind,
          payload,
        }))!;
        if (messageId !== null) await markContractorTelegramMessage(tx, id, messageId);
        return id;
      });
    expect(await contractorTelegramReceiptTarget(db.app.db, CHAT_A, null, DAY)).toBeNull();
    const first = await ask(linkA, CHAT_A, 801, receiptAsk('fee'));
    // Не отправленная просьба чека не ждёт; просьба «напишите вопрос» — не просьба чека.
    await ask(linkA2, CHAT_A2, null, receiptAsk('fee'));
    await ask(linkA2, CHAT_A2, 811, receiptAsk('fee'), 'ask');
    expect(await contractorTelegramReceiptTarget(db.app.db, CHAT_A2, null, DAY)).toBeNull();
    expect(await contractorTelegramReceiptTarget(db.app.db, CHAT_A2, 811, DAY)).toBeNull();

    const target = {
      id: first,
      orgId: a.orgId,
      contractorId: cpA,
      linkId: linkA,
      kind: 'receipt',
      linked: true,
      messageId: 801,
    };
    expect(await contractorTelegramReceiptTarget(db.app.db, CHAT_A, null, DAY)).toEqual(target);
    expect(await contractorTelegramReceiptTarget(db.app.db, CHAT_A, 801, DAY)).toEqual(target);
    // Ответ на другое сообщение, чужой чат и другой день — не чек к этой просьбе.
    expect(await contractorTelegramReceiptTarget(db.app.db, CHAT_A, 802, DAY)).toBeNull();
    expect(await contractorTelegramReceiptTarget(db.app.db, CHAT_B, 801, DAY)).toBeNull();
    expect(await contractorTelegramReceiptTarget(db.app.db, CHAT_A, 801, NEXT_DAY)).toBeNull();

    // Без ответа на просьбу — последняя за день; та, на которую ответили, — она сама.
    const tax = `tax.${randomUUID()}`;
    const second = await ask(linkA, CHAT_A, 802, receiptAsk(tax));
    expect(await contractorTelegramReceiptTarget(db.app.db, CHAT_A, null, DAY)).toMatchObject({
      id: second,
      messageId: 802,
    });
    expect(await contractorTelegramReceiptTarget(db.app.db, CHAT_A, 801, DAY)).toMatchObject({
      id: first,
    });
    expect(
      (await asBot(a.orgId, (tx) => openReceiptAsks(tx, CHAT_A, DAY))).sort((x, y) =>
        x.id.localeCompare(y.id),
      ),
    ).toEqual(
      [
        { id: first, linkId: linkA, arg: 'fee' },
        { id: second, linkId: linkA, arg: tax },
      ].sort((x, y) => x.id.localeCompare(y.id)),
    );
    expect(await asBot(a.orgId, (tx) => openReceiptAsks(tx, CHAT_A, NEXT_DAY))).toEqual([]);
    // Чужая организация просьб не видит.
    expect(await asBot(b.orgId, (tx) => openReceiptAsks(tx, CHAT_A, DAY))).toEqual([]);

    // «Отмена» закрывает просьбу; отвеченная тоже закрыта.
    await db.admin.db
      .update(contractorTelegramMessages)
      .set({ payload: receiptAsk(tax, DAY, true) })
      .where(eq(contractorTelegramMessages.id, second));
    expect(await contractorTelegramReceiptTarget(db.app.db, CHAT_A, 802, DAY)).toBeNull();
    expect(await contractorTelegramReceiptTarget(db.app.db, CHAT_A, null, DAY)).toMatchObject({
      id: first,
    });
    expect(await asBot(a.orgId, (tx) => answerContractorTelegramAsk(tx, first))).toBe(true);
    expect(await contractorTelegramReceiptTarget(db.app.db, CHAT_A, null, DAY)).toBeNull();
    expect(await asBot(a.orgId, (tx) => openReceiptAsks(tx, CHAT_A, DAY))).toEqual([]);

    // Отключённый Telegram: просьба находится, но подключение не действует.
    const third = await ask(linkA, CHAT_A, 803, receiptAsk('fee'));
    await db.admin.db
      .update(contractorTelegramLinks)
      .set({ status: 'off' })
      .where(eq(contractorTelegramLinks.id, linkA));
    try {
      expect(await contractorTelegramReceiptTarget(db.app.db, CHAT_A, 803, DAY)).toMatchObject({
        id: third,
        linked: false,
      });
    } finally {
      await db.admin.db
        .update(contractorTelegramLinks)
        .set({ status: 'on' })
        .where(eq(contractorTelegramLinks.id, linkA));
    }
  });

  it('файл без просьбы ждёт ответа «От какой компании?» только в своём чате и своей организации', async () => {
    const payload = {
      text: 'От какой компании этот файл?',
      fileTo: { fileId: 'tg-file-1', name: 'Акт.pdf', size: 1200, caption: null, day: DAY },
    } as unknown as BotMessage;
    const id = (await asBot(a.orgId, (tx) =>
      insertContractorTelegramMessage(tx, {
        contractorId: cpA,
        linkId: linkA,
        chatId: CHAT_A,
        kind: 'file',
        payload,
      }),
    ))!;
    const pay = await sentPay(linkA, CHAT_A, 501);
    expect(await asBot(a.orgId, (tx) => lockPendingClientFile(tx, id, CHAT_A))).toEqual({
      linkId: linkA,
      contractorId: cpA,
      payload,
      answered: false,
    });
    // Другой чат, чужая организация и сообщение другого вида — нет.
    expect(await asBot(a.orgId, (tx) => lockPendingClientFile(tx, id, CHAT_A2))).toBeNull();
    expect(await asBot(b.orgId, (tx) => lockPendingClientFile(tx, id, CHAT_A))).toBeNull();
    expect(await asBot(a.orgId, (tx) => lockPendingClientFile(tx, pay, CHAT_A))).toBeNull();
    // Нажатие находит сообщение только по номеру в чате, а у этой строки его нет.
    expect(await contractorTelegramPressTarget(db.app.db, CHAT_A, 0)).toBeNull();
    // Выбор принимается один раз.
    expect(await asBot(a.orgId, (tx) => answerContractorTelegramAsk(tx, id))).toBe(true);
    expect(await asBot(a.orgId, (tx) => lockPendingClientFile(tx, id, CHAT_A))).toMatchObject({
      answered: true,
    });
  });

  it('чек к «Оплатил»: ложится в ждущее без чека, второй — новым «Оплатил»; стоящий чек не заменить', async () => {
    const sent = async (name: string) => {
      const id = randomUUID();
      await db.admin.db.insert(contractorSentFiles).values({
        id,
        orgId: a.orgId,
        contractorId: cpA,
        source: 'telegram',
        senderName: '@chat1001',
        tgChatId: CHAT_A,
        comment: 'Чек к «К оплате» за октябрь 2026',
        name,
        contentType: 'application/pdf',
        sizeBytes: 1200,
        storageKey: `org/${a.orgId}/sent/${id}`,
      });
      return id;
    };
    const claims = () =>
      db.admin.db
        .select({
          id: contractorPayClaims.id,
          sentFileId: contractorPayClaims.sentFileId,
          month: contractorPayClaims.month,
          amount: contractorPayClaims.amount,
        })
        .from(contractorPayClaims)
        .where(eq(contractorPayClaims.contractorId, cpA))
        .orderBy(contractorPayClaims.createdAt);
    const msg = await sentPay(linkA, CHAT_A, 501);
    const checkViolation = expect.objectContaining({
      cause: expect.objectContaining({ code: '23514' }),
    });
    const input = {
      contractorId: cpA,
      purpose: 'tax' as const,
      month: '2026-10' as const,
      amount: 625_050,
      tgMessageId: msg,
    };
    try {
      // «Оплатил» без чека, потом чек — тот же «Оплатил».
      const [paid] = await asBot(a.orgId, (tx) =>
        tx
          .insert(contractorPayClaims)
          .values({ orgId: a.orgId, source: 'telegram', ...input })
          .returning({ id: contractorPayClaims.id }),
      );
      const first = await sent('Чек 1.pdf');
      expect(
        await asBot(a.orgId, (tx) => attachPayClaimReceipt(tx, { ...input, sentFileId: first })),
      ).toBe(paid!.id);
      // Второй чек — новое «Оплатил» с ним.
      const second = await sent('Чек 2.pdf');
      const other = await asBot(a.orgId, (tx) =>
        attachPayClaimReceipt(tx, { ...input, sentFileId: second }),
      );
      expect(other).not.toBe(paid!.id);
      expect(await claims()).toEqual([
        { id: paid!.id, sentFileId: first, month: '2026-10', amount: 625_050 },
        { id: other, sentFileId: second, month: '2026-10', amount: 625_050 },
      ]);
      // Чек, который уже стоит, другим не заменяется — ни ботом, ни сотрудником.
      await expect(
        asBot(a.orgId, (tx) =>
          tx
            .update(contractorPayClaims)
            .set({ sentFileId: second })
            .where(eq(contractorPayClaims.id, paid!.id)),
        ),
      ).rejects.toThrow(checkViolation);
      await expect(
        inA((tx) =>
          tx
            .update(contractorPayClaims)
            .set({ sentFileId: second })
            .where(eq(contractorPayClaims.id, paid!.id)),
        ),
      ).rejects.toThrow(checkViolation);
      // И в два шага (снять, потом поставить другой) — тоже: чек снимает только удаление файла.
      await expect(
        asBot(a.orgId, (tx) =>
          tx
            .update(contractorPayClaims)
            .set({ sentFileId: null })
            .where(eq(contractorPayClaims.id, paid!.id)),
        ),
      ).rejects.toThrow(checkViolation);
      // Чужая организация чек не ставит.
      const third = await sent('Чек 3.pdf');
      expect(
        await inB((tx) =>
          tx
            .update(contractorPayClaims)
            .set({ sentFileId: third })
            .where(eq(contractorPayClaims.contractorId, cpA))
            .returning(),
        ),
      ).toEqual([]);
      // Непринятый чек сотрудник удалил — «Оплатил» остаётся без чека, и чек можно прислать снова.
      await inA((tx) => tx.delete(contractorSentFiles).where(eq(contractorSentFiles.id, first)));
      expect((await claims())[0]!.sentFileId).toBeNull();
      // Новое «Оплатил» с чеком сотрудник тоже не запишет — только бот (или страница контрагента).
      await expect(
        inA((tx) =>
          tx
            .insert(contractorPayClaims)
            .values({ orgId: a.orgId, source: 'telegram', ...input, sentFileId: third }),
        ),
      ).rejects.toThrow(checkViolation);
      // Чек ставит только бот: сотрудник к «Оплатил» чек не подставит.
      await expect(
        inA((tx) =>
          tx
            .update(contractorPayClaims)
            .set({ sentFileId: third })
            .where(eq(contractorPayClaims.id, paid!.id)),
        ),
      ).rejects.toThrow(checkViolation);
      expect(
        await asBot(a.orgId, (tx) => attachPayClaimReceipt(tx, { ...input, sentFileId: third })),
      ).toBe(paid!.id);
    } finally {
      await db.admin.db
        .delete(contractorPayClaims)
        .where(eq(contractorPayClaims.contractorId, cpA));
      await db.admin.db
        .delete(contractorSentFiles)
        .where(eq(contractorSentFiles.contractorId, cpA));
    }
  });

  it('чужая организация не видна: сообщения, получатели, отметки', async () => {
    const id = await sentPay(linkA, CHAT_A, 501);
    expect(await inB((tx) => tx.select().from(contractorTelegramMessages))).toEqual([]);
    expect(await inB((tx) => contractorTelegramRecipients(tx, cpA))).toEqual([]);
    expect(await inB((tx) => contractorsWithTelegram(tx))).toEqual([cpB]);
    expect(await inB((tx) => recentManualPaySends(tx, cpA))).toBe(0);
    expect(await inB((tx) => autoPayLinkIds(tx, cpA, '2026-10', DAY))).toEqual(new Set());
    // Отметка из чужой организации строку не меняет.
    await inB((tx) => markContractorTelegramMessage(tx, id, 999));
    expect(
      (
        await db.admin.db
          .select({ messageId: contractorTelegramMessages.messageId })
          .from(contractorTelegramMessages)
          .where(eq(contractorTelegramMessages.id, id))
      )[0]!.messageId,
    ).toBe(501);
    // Сообщение к чужому подключению или чужому контрагенту не записать.
    await expect(
      inB((tx) => insertContractorTelegramMessage(tx, payInput(linkA, CHAT_A))),
    ).rejects.toThrow();
    await expect(
      inB((tx) =>
        insertContractorTelegramMessage(tx, { ...payInput(linkB, CHAT_B), contractorId: cpA }),
      ),
    ).rejects.toThrow();
    // Чат должен быть чатом этого подключения.
    await expect(
      inA((tx) => insertContractorTelegramMessage(tx, payInput(linkA, CHAT_B))),
    ).rejects.toThrow();
    // Без контекста организации строк не видно.
    expect(await db.app.db.select().from(contractorTelegramMessages)).toEqual([]);
  });

  it('роль приложения: сообщение не удалить, месяц, сумму, чат и получателя не поменять', async () => {
    const id = await sentPay(linkA, CHAT_A, 501);
    const mine = eq(contractorTelegramMessages.id, id);
    await expect(inA((tx) => tx.delete(contractorTelegramMessages).where(mine))).rejects.toEqual(
      permissionDenied,
    );
    // Итог отправленного сообщения не меняется (по нему пишется «Оплатил»).
    await expect(
      inA((tx) => tx.update(contractorTelegramMessages).set({ total: 1 }).where(mine)),
    ).rejects.toThrow();
    // Записать сообщение от чужого имени нельзя: автор — пользователь запроса (у бота автора нет).
    await expect(
      asBot(a.orgId, (tx) =>
        tx.insert(contractorTelegramMessages).values({
          orgId: a.orgId,
          contractorId: cpA,
          linkId: linkA,
          chatId: CHAT_A,
          kind: 'pay',
          month: '2026-10',
          total: 100,
          payload: PAY,
          sentBy: a.ownerUserId,
        }),
      ),
    ).rejects.toThrow();
    for (const patch of [
      { month: '2026-01' },
      { chatId: CHAT_B },
      { linkId: linkA2 },
      { kind: 'ask' as const },
      { auto: true },
      { sentBy: null },
    ]) {
      await expect(
        inA((tx) => tx.update(contractorTelegramMessages).set(patch).where(mine)),
      ).rejects.toEqual(permissionDenied);
    }
    // Функции «чьё сообщение» — только роли приложения, прямого чтения мимо RLS нет.
    await expect(
      db.app.db.execute(sql`select * from contractor_telegram_messages where id = ${id}`),
    ).resolves.toHaveLength(0);
  });

  it('проверки строки: вид, месяц, «К оплате» — с месяцем и суммой', async () => {
    const bad = (patch: Record<string, unknown>) =>
      db.admin.db.insert(contractorTelegramMessages).values({
        orgId: a.orgId,
        contractorId: cpA,
        linkId: linkA,
        chatId: CHAT_A,
        kind: 'pay',
        month: '2026-10',
        total: 100,
        payload: PAY,
        ...patch,
      } as typeof contractorTelegramMessages.$inferInsert);
    await expect(bad({ kind: 'other' })).rejects.toThrow();
    await expect(bad({ month: '2026-13' })).rejects.toThrow();
    await expect(bad({ month: null })).rejects.toThrow();
    await expect(bad({ total: null })).rejects.toThrow();
    await expect(bad({ total: 0 })).rejects.toThrow();
    await bad({});
    // Номер сообщения в чате не повторяется.
    await db.admin.db.update(contractorTelegramMessages).set({ messageId: 42 });
    await expect(bad({ messageId: 42 })).rejects.toThrow();
  });

  /*
   * Напоминание клиенту о долге (доработки 13.11.2026, задача К5): три выключателя — организация,
   * сотрудник у контрагента, клиент у своего чата — и одно сообщение на неделю и чат.
   */
  const DEBT: BotMessage = {
    heading: 'Напоминание об оплате',
    text: 'К оплате 6 250,50 сом.',
    buttons: [[{ text: 'Не напоминать', action: 'cpNoDebt' }]],
  };
  const debtInput = (linkId: string, chatId: number, week: `${number}-${number}-${number}`) => ({
    contractorId: cpA,
    linkId,
    chatId,
    kind: 'debt' as const,
    total: 625_050,
    week,
    payload: DEBT,
  });
  const orgDebt = (orgId: string, on: boolean) =>
    db.admin.db.update(orgSettings).set({ cpTgDebt: on }).where(eq(orgSettings.orgId, orgId));

  it('«Напоминать контрагентам о долге»: настройка организации и функции', async () => {
    const settings = () => inA((tx) => contractorTelegramDebtSettings(tx));
    // По умолчанию выключено; «Плата за обслуживание» и «Учёт оплаты налогов» — из чего долг.
    await features(a.orgId, { fee: true, taxpay: true });
    try {
      expect(await settings()).toEqual({ on: false, fee: true, taxpay: true, available: true });
      await orgDebt(a.orgId, true);
      expect(await settings()).toEqual({ on: true, fee: true, taxpay: true, available: true });
      // Настройка организации А организацию Б не включает.
      expect((await inB((tx) => contractorTelegramDebtSettings(tx))).on).toBe(false);
      await features(a.orgId, { fee: true, taxpay: false });
      expect(await settings()).toEqual({ on: true, fee: true, taxpay: false, available: true });
      // Ни платы за обслуживание, ни учёта оплаты налогов — напоминать не о чем.
      await features(a.orgId, { fee: false, taxpay: false });
      expect(await settings()).toEqual({ on: false, fee: false, taxpay: false, available: false });
      await features(a.orgId, { fee: true, taxpay: true, telegram: false });
      expect((await settings()).on).toBe(false);
      await features(a.orgId, { fee: true, taxpay: true, cppage: false });
      expect((await settings()).on).toBe(false);
    } finally {
      await features(a.orgId, {});
      await orgDebt(a.orgId, false);
    }
  });

  it('выключатель у контрагента: по версии записи страницы, с историей; чужая организация не меняет', async () => {
    const own = await inA((tx) => contractorDebtSwitch(tx, cpA));
    expect(own).toEqual({ off: false, version: expect.any(Number) });
    // Чужая организация страницы не видит и не меняет.
    expect(await inB((tx) => contractorDebtSwitch(tx, cpA))).toBeNull();
    await expect(
      inB((tx) => setContractorDebtOff(tx, cpA, true, own!.version)),
    ).rejects.toBeInstanceOf(RecordNotFoundError);
    // Устаревшая версия — «запись изменена другим пользователем».
    await expect(
      inA((tx) => setContractorDebtOff(tx, cpA, true, own!.version + 5)),
    ).rejects.toBeInstanceOf(RecordChangedError);
    expect((await inA((tx) => contractorDebtSwitch(tx, cpA)))!.off).toBe(false);

    await inA((tx) => setContractorDebtOff(tx, cpA, true, own!.version));
    const off = await inA((tx) => contractorDebtSwitch(tx, cpA));
    expect(off).toEqual({ off: true, version: own!.version + 1 });
    const history = await inA((tx) => readHistory(tx, 'contractor_page', cpA));
    expect(history.at(-1)).toMatchObject({
      action: 'update',
      changes: [{ field: 'tgDebtOff', from: false, to: true }],
    });
    // Повтор того же значения ничего не пишет и версию не меняет.
    await inA((tx) => setContractorDebtOff(tx, cpA, true, off!.version));
    expect(await inA((tx) => contractorDebtSwitch(tx, cpA))).toEqual(off);
    await inA((tx) => setContractorDebtOff(tx, cpA, false, off!.version));
    expect((await inA((tx) => contractorDebtSwitch(tx, cpA)))!.off).toBe(false);
  });

  it('«Не напоминать» и «Напоминать»: только свой подключённый чат, с историей контрагента', async () => {
    const noDebtOf = async () =>
      (await inA((tx) => contractorTelegramRecipients(tx, cpA))).map((r) => r.noDebt);
    const set = (orgId: string, linkId: string, chatId: number, noDebt: boolean) =>
      asBot(orgId, (tx) => setContractorTelegramNoDebt(tx, { linkId, chatId, noDebt }));
    try {
      // Чужой чат, чужая организация и уже включённые напоминания — ничего не меняют.
      expect(await set(a.orgId, linkA, CHAT_A2, true)).toBeNull();
      expect(await set(b.orgId, linkA, CHAT_A, true)).toBeNull();
      expect(await set(a.orgId, linkA, CHAT_A, false)).toBeNull();
      expect(await noDebtOf()).toEqual([false, false]);

      expect(await set(a.orgId, linkA, CHAT_A, true)).toEqual({
        contractorId: cpA,
        name: `@chat${CHAT_A}`,
      });
      expect(await noDebtOf()).toEqual([true, false]);
      // Второе нажатие отметку не меняет и второй записи в историю не пишет.
      expect(await set(a.orgId, linkA, CHAT_A, true)).toBeNull();
      expect(await set(a.orgId, linkA, CHAT_A, false)).toEqual({
        contractorId: cpA,
        name: `@chat${CHAT_A}`,
      });
      expect(await noDebtOf()).toEqual([false, false]);
      const history = await inA((tx) => readHistory(tx, 'contractor_page', cpA));
      expect(history.slice(-2).map((h) => [h.action, h.changes])).toEqual([
        ['page_tg_nodebt', [{ field: 'telegram', to: `@chat${CHAT_A}` }]],
        ['page_tg_debt_on', [{ field: 'telegram', to: `@chat${CHAT_A}` }]],
      ]);

      // Отключённый чат напоминания не выключает.
      await db.admin.db
        .update(contractorTelegramLinks)
        .set({ status: 'off' })
        .where(eq(contractorTelegramLinks.id, linkA2));
      expect(await set(a.orgId, linkA2, CHAT_A2, true)).toBeNull();
    } finally {
      await db.admin.db
        .update(contractorTelegramLinks)
        .set({ status: 'on', noDebt: false })
        .where(eq(contractorTelegramLinks.contractorId, cpA));
    }
    // Роль приложения меняет у подключения только эту отметку и решение — имя и чат не трогает.
    for (const patch of [{ name: 'x' }, { chatId: CHAT_B }]) {
      await expect(
        inA((tx) =>
          tx
            .update(contractorTelegramLinks)
            .set(patch)
            .where(eq(contractorTelegramLinks.id, linkA)),
        ),
      ).rejects.toEqual(permissionDenied);
    }
    // Отметка «Не напоминать» — выбор клиента: транзакция сотрудника её не меняет (защита в базе).
    await expect(
      inA((tx) =>
        tx
          .update(contractorTelegramLinks)
          .set({ noDebt: true })
          .where(eq(contractorTelegramLinks.id, linkA)),
      ),
    ).rejects.toEqual(permissionDenied);
    await expect(
      inA((tx) => setContractorTelegramNoDebt(tx, { linkId: linkA, chatId: CHAT_A, noDebt: true })),
    ).rejects.toEqual(permissionDenied);
    expect(await noDebtOf()).toEqual([false, false]);
  });

  it('напоминание о долге — одна строка на подключение и неделю; не ушедшее повторяется до предела попыток', async () => {
    const WEEK = '2026-11-16';
    const first = await inA((tx) =>
      insertContractorTelegramMessage(tx, debtInput(linkA, CHAT_A, WEEK)),
    );
    expect(first).toEqual(expect.any(String));
    // Повтор задачи и одновременный запуск второй строки не создают.
    expect(
      await inA((tx) => insertContractorTelegramMessage(tx, debtInput(linkA, CHAT_A, WEEK))),
    ).toBeNull();
    // Другая неделя и другой чат — свои строки.
    expect(
      await inA((tx) =>
        insertContractorTelegramMessage(tx, debtInput(linkA, CHAT_A, '2026-11-23')),
      ),
    ).toEqual(expect.any(String));
    const second = await inA((tx) =>
      insertContractorTelegramMessage(tx, debtInput(linkA2, CHAT_A2, WEEK)),
    );
    expect(await inA((tx) => debtLinkIds(tx, cpA, WEEK))).toEqual(new Set([linkA, linkA2]));
    expect(await inA((tx) => debtLinkIds(tx, cpA, '2026-11-09'))).toEqual(new Set());

    // Ушло первое; второе Telegram не принял — оно ждёт повтора, пока попытки не кончились.
    await inA((tx) => markContractorTelegramMessage(tx, first!, 801));
    await inA((tx) => markContractorTelegramMessage(tx, second!, null));
    const unsent = () => inA((tx) => unsentDebtMessages(tx, cpA, WEEK, 3));
    expect(await unsent()).toEqual([{ id: second, linkId: linkA2, chatId: CHAT_A2 }]);
    // Перед повтором сообщение собирается заново — сегодняшний долг; ушедшее не меняется.
    expect(
      await inA((tx) =>
        refreshContractorTelegramMessage(tx, second!, { total: 100, payload: DEBT }),
      ),
    ).toBe(true);
    expect(
      await inA((tx) =>
        refreshContractorTelegramMessage(tx, first!, { total: 100, payload: DEBT }),
      ),
    ).toBe(false);
    await inA((tx) => markContractorTelegramMessage(tx, second!, null));
    await inA((tx) => markContractorTelegramMessage(tx, second!, null));
    expect(await unsent()).toEqual([]);

    // Нажатие «Не напоминать» находит сообщение по своему чату и номеру.
    expect(await contractorTelegramPressTarget(db.app.db, CHAT_A, 801)).toEqual({
      id: first,
      orgId: a.orgId,
      contractorId: cpA,
      linkId: linkA,
      kind: 'debt',
      linked: true,
    });
    expect(await contractorTelegramPressTarget(db.app.db, CHAT_A2, 801)).toBeNull();
    // Чужая организация напоминаний не видит.
    expect(await inB((tx) => debtLinkIds(tx, cpA, WEEK))).toEqual(new Set());
    expect(await inB((tx) => unsentDebtMessages(tx, cpA, WEEK, 3))).toEqual([]);
  });

  it('проверки строки напоминания: неделя — только у напоминания, сумма больше нуля', async () => {
    const WEEK = '2026-11-16';
    const admin = (patch: Record<string, unknown>) =>
      db.admin.db.insert(contractorTelegramMessages).values({
        orgId: a.orgId,
        ...debtInput(linkA, CHAT_A, WEEK),
        ...patch,
      } as typeof contractorTelegramMessages.$inferInsert);
    await expect(admin({ week: null })).rejects.toThrow();
    await expect(admin({ total: null })).rejects.toThrow();
    await expect(admin({ total: 0 })).rejects.toThrow();
    await expect(admin({ kind: 'pay', month: '2026-10' })).rejects.toThrow();
    await expect(admin({ kind: 'ask', total: null })).rejects.toThrow();
    await admin({});
    // Неделю отправленного и неотправленного напоминания роль приложения не меняет.
    await expect(
      inA((tx) => tx.update(contractorTelegramMessages).set({ week: '2026-11-23' })),
    ).rejects.toEqual(permissionDenied);
  });
});
