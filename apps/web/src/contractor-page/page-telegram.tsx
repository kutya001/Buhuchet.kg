'use client';

import {
  CP_TG_LINK_TTL_HOURS,
  formatMomentRu,
  formatSomWithUnit,
  weekDayOf,
  type CpTgStatus,
} from '@buhuchet/domain';
import {
  ContractorTelegram,
  PublicPageTelegramLink,
  type ContractorTelegramItem,
  type PageTelegram,
} from '@buhuchet/shared';
import {
  buttonClass,
  CheckRow,
  ConfirmDialog,
  Hint,
  Icon,
  MiniTable,
  Pill,
  useToast,
  type IconName,
  type MiniRow,
} from '@buhuchet/ui';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, apiFailure, callApi } from '../api-client';
import { refreshContractorHistory } from '../contractors/contractor-data';
import { useErrorText, useT } from '../l10n/provider';
import { contractorPageQuery } from './page-data';
import { PageTip } from './page-parts';

/*
 * Telegram контрагента (доработки 13.11.2026, задача К3; прототип v92 modules/cp-telegram.js): раздел
 * «Telegram» страницы без входа (pgTgPub) и список «Telegram контрагента» блока «Страница контрагента»
 * карточки (pgTgBox, pgTgBoxClick). Кто может подтвердить, отклонить и отключить, решает сервер:
 * `manage` в ответе — причина, по которой кнопки недоступны.
 */

/** Адрес страницы без входа: `/<организация>/inn/<ИНН>`. */
export interface PageAddress {
  slug: string;
  inn: string;
}

/**
 * «Подключить Telegram» страницы контрагента: просит у сервера одноразовую ссылку (её получает только
 * браузер, где введён код страницы) и открывает бота в новой вкладке: вкладка открывается сразу по
 * нажатию — иначе браузер телефона её не пустит, — адрес ставится после ответа. Когда клиент вернулся
 * на страницу, она перечитывается: «ждёт подтверждения бухгалтера». Тем же нажатием подключает и
 * ответ «Помощи» (прототип v120 `cphHelp`, действие `tg`).
 */
export function usePageTelegramConnect(telegram: PageTelegram | null, address: PageAddress) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);

  useEffect(() => {
    if (!asked) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') router.refresh();
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [asked, router]);

  const full = telegram?.full ? t('err.cp_tg_full') : null;
  const connect = async () => {
    if (full) return toast(full, { icon: 'lock', bad: true });
    if (busy || !telegram) return;
    setBusy(true);
    const tab = window.open('about:blank', '_blank');
    // Адрес — под адресом страницы: cookie этой ссылки браузер отправляет только туда.
    const res = await callApi(() =>
      fetch(`/${address.slug}/inn/${address.inn}/telegram`, { method: 'POST' }),
    );
    setBusy(false);
    if (!res.ok) {
      tab?.close();
      toast(errorText(res.error), { bad: true });
      // Страница выключена или мест уже нет — показать, как есть сейчас.
      router.refresh();
      return;
    }
    const { url } = PublicPageTelegramLink.parse(res.data);
    setAsked(true);
    if (tab) {
      tab.opener = null;
      tab.location.replace(url);
    } else {
      window.location.assign(url);
    }
  };
  return { connect, busy, full };
}

/**
 * «Telegram» в разделе «Связь» страницы контрагента (прототип v135 `pgTgPub`): одна строка, состояние,
 * кнопка и что сделать в Telegram; срок ссылки и как отключиться — под «?».
 */
export function PageTelegramBody({
  telegram,
  what,
  connect: { connect, busy, full },
}: {
  telegram: PageTelegram;
  /** Строка под заголовком из «Текстов элементов экрана»; пусто — текст словаря. */
  what: string;
  connect: ReturnType<typeof usePageTelegramConnect>;
}) {
  const t = useT();

  return (
    <div
      id="pub-tg"
      data-sec="tg"
      className="flex scroll-mt-3 flex-col gap-2 border-t border-line pt-2.5"
    >
      <h4 className="m-0 text-[13.5px]">{t('pub.sec.tg')}</h4>
      <span>{what || t('pub.tg.text')}</span>
      {telegram.on || telegram.wait ? (
        <div className="flex flex-wrap gap-1.5" data-pub-tg-state="">
          {telegram.on ? (
            <Pill tone="ok" size="sm" icon="check">
              {t('pub.tg.on', { n: telegram.on })}
            </Pill>
          ) : null}
          {telegram.wait ? (
            <Pill tone="warn" size="sm" icon="hourglass">
              {t('pub.tg.wait', { n: telegram.wait })}
            </Pill>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-pub-tg-connect=""
          className={`${buttonClass('default')} aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:shadow-none max-md:min-h-11`}
          aria-disabled={full ? true : undefined}
          title={full ?? undefined}
          disabled={busy}
          onClick={() => void connect()}
        >
          <Icon name="tg" size="sm" />
          {t('pub.tg.connect')}
        </button>
      </div>
      <span className="inline-flex flex-wrap items-center gap-1 text-[12px] leading-[1.4] text-muted">
        {t('pub.tg.hint')}
        <PageTip
          label={t('pub.tg.hint_more')}
          text={t('pub.tg.hint_tip', { hours: CP_TG_LINK_TTL_HOURS })}
        />
      </span>
    </div>
  );
}

/** Список «Telegram контрагента» карточки; функция «Страница контрагента» выключена — null. */
export const contractorTelegramQuery = (contractorId: string) =>
  queryOptions({
    queryKey: ['contractor-page', contractorId, 'telegram'],
    queryFn: async (): Promise<ContractorTelegram | null> => {
      const res = await api.api.contractors[':id'].page.telegram.$get({
        param: { id: contractorId },
      });
      if (res.ok) return ContractorTelegram.parse(await res.json());
      const failure = await apiFailure(res);
      if (failure.error.code === 'cppage_off') return null;
      throw failure;
    },
  });

const STATUS_PILL: Record<CpTgStatus, { tone: 'warn' | 'ok' | 'plain'; icon: IconName }> = {
  wait: { tone: 'warn', icon: 'hourglass' },
  on: { tone: 'ok', icon: 'check' },
  no: { tone: 'plain', icon: 'ban' },
  off: { tone: 'plain', icon: 'ban' },
};

type Decision = 'approve' | 'reject' | 'unlink';

/**
 * Решение по строке «Telegram контрагента»: запрос, свежий список в кэш, история контрагента и
 * уведомление. Общее для блока «Telegram контрагента» и окна «Сменить код» (аудит 06.12, Н-24).
 */
function useTelegramDecision(contractorId: string) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const key = contractorTelegramQuery(contractorId).queryKey;
  return async (item: ContractorTelegramItem, action: Decision) => {
    const res = await callApi(() =>
      api.api.contractors[':id'].page.telegram[':linkId'].$post({
        param: { id: contractorId, linkId: item.id },
        json: { action, version: item.version },
      }),
    );
    if (!res.ok) {
      toast(errorText(res.error), { bad: true });
      void client.invalidateQueries({ queryKey: key });
      return;
    }
    // Идущее перечитывание блока (его запускает и блок «Страница контрагента») ответ не затрёт.
    await client.cancelQueries({ queryKey: key });
    client.setQueryData(key, ContractorTelegram.parse(res.data));
    // Решение пишется в историю контрагента.
    void refreshContractorHistory(client, contractorId);
    toast(t(`cppage.tg.toast.${action}`, { name: item.name }), { icon: 'tg' });
  };
}

/**
 * Окно «Сменить код» (аудит 06.12.2026, Н-24; ТЗ «Доработки 06.12.2026», П16; прототип v196 `pgCodeDlg`):
 * подключённые чаты Telegram клиента — новый код они получат командой «Код от страницы»; лишний чат
 * отключается сразу, без второго вопроса, как в прототипе. «Отключить» — только с правом «Управлять
 * страницей контрагента» (то же проверяет сервер). Подключённых чатов нет — блока нет.
 */
export function RekeyTelegramChats({ contractorId }: { contractorId: string }) {
  const t = useT();
  const query = useQuery(contractorTelegramQuery(contractorId));
  const decide = useTelegramDecision(contractorId);
  const [busy, setBusy] = useState<string | null>(null);
  const on = (query.data?.items ?? []).filter((x) => x.status === 'on');
  if (!on.length) return null;
  const manage = !query.data?.manage;
  return (
    <div
      data-rekey-tg=""
      className="mt-3 flex flex-col gap-1.5 rounded-xl border border-line bg-frame px-3 py-2.5"
    >
      <h3 className="m-0 text-[13.5px] font-bold text-ink">
        {t('cppage.code.tg_title', { n: on.length })}
      </h3>
      <p className="m-0 text-[12.5px] leading-[1.45] text-muted">{t('cppage.code.tg_text')}</p>
      {on.map((item) => (
        <div key={item.id} data-rekey-tg-row="" className="flex min-h-8 items-center gap-2">
          <Icon name="tg" size="sm" className="text-info" />
          <span className="min-w-0 grow truncate">{item.name}</span>
          {manage ? (
            <button
              type="button"
              className={buttonClass('dangerOutline', 'sm')}
              disabled={busy === item.id}
              onClick={() => {
                setBusy(item.id);
                void decide(item, 'unlink').finally(() => setBusy(null));
              }}
            >
              {t('cppage.tg.btn.unlink')}
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/**
 * Список «Telegram контрагента» в блоке «Страница контрагента» (прототип pgTgBox): запросы и
 * подключения с кнопками «Подтвердить», «Отклонить», «Отключить». Показан, пока раздел «Telegram»
 * страницы включён или в списке есть строки; подтверждение и отключение — через окно с вопросом.
 */
export function ContractorTelegramBox({ contractorId }: { contractorId: string }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const query = useQuery(contractorTelegramQuery(contractorId));
  const run = useTelegramDecision(contractorId);
  const [ask, setAsk] = useState<{ item: ContractorTelegramItem; action: Decision } | null>(null);
  const data = query.data;
  if (!data || (!data.sectionOn && data.items.length === 0)) return null;

  const key = contractorTelegramQuery(contractorId).queryKey;
  const manage = data.manage ? t(`err.${data.manage}`) : null;
  // Подтвердить можно, только пока раздел «Telegram» страницы действует (то же проверяет сервер).
  const whyNot = (action: Decision) =>
    manage ?? (action === 'approve' && !data.sectionOn ? t('err.cp_tg_section_off') : null);
  // «Напоминать о долге в Telegram» у этого контрагента (задача К5; прототип pgDebtRow, pgTgBoxClick).
  const debt = data.debt;
  const toggleDebt = async (on: boolean) => {
    if (!debt) return;
    if (debt.refusal) return toast(t(`err.${debt.refusal}`), { icon: 'lock', bad: true });
    const res = await callApi(() =>
      api.api.contractors[':id'].page.telegram.debt.$post({
        param: { id: contractorId },
        json: { on, version: debt.version },
      }),
    );
    if (!res.ok) {
      toast(errorText(res.error), { bad: true });
      // Запись страницы общая с блоком «Страница контрагента» — перечитать оба блока.
      void client.invalidateQueries({ queryKey: contractorPageQuery(contractorId).queryKey });
      return;
    }
    const next = ContractorTelegram.parse(res.data);
    await client.cancelQueries({ queryKey: key });
    client.setQueryData(key, next);
    // Переключатель хранится в записи страницы контрагента: блок «Страница контрагента» держит её
    // версию у себя — отдать ему новую сразу, иначе его следующее действие упрётся в «запись изменена».
    const version = next.debt?.version;
    if (version != null) {
      client.setQueryData(contractorPageQuery(contractorId).queryKey, (old) =>
        old ? { ...old, version } : old,
      );
    }
    void refreshContractorHistory(client, contractorId);
    toast(t(on ? 'cppage.debt.toast_on' : 'cppage.debt.toast_off'), { icon: 'tg' });
  };
  // День недели и время — из «Telegram-уведомлений» организации (прототип v115 pgDebtRow).
  const when = debt
    ? { weekday: t(`tgn.wdpl.${weekDayOf(debt.weekDay)}`), at: debt.at }
    : { weekday: '', at: '' };
  const debtHint = !debt
    ? ''
    : !debt.orgOn
      ? t('cppage.debt.hint_org_off')
      : debt.sum === null
        ? t('cppage.debt.hint_plain', when)
        : debt.sum > 0
          ? t('cppage.debt.hint', { ...when, sum: formatSomWithUnit(debt.sum) })
          : t('cppage.debt.hint_none', when);
  const press = (item: ContractorTelegramItem, action: Decision) => {
    const why = whyNot(action);
    if (why) return toast(why, { icon: 'lock', bad: true });
    if (action === 'reject') return void run(item, action);
    setAsk({ item, action });
  };
  const button = (item: ContractorTelegramItem, action: Decision, icon: IconName) => (
    <button
      key={action}
      type="button"
      data-cp-tg-action={action}
      className={`${buttonClass(action === 'approve' ? 'cta' : 'default', 'sm')} aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:shadow-none`}
      aria-disabled={whyNot(action) ? true : undefined}
      title={whyNot(action) ?? undefined}
      onClick={() => press(item, action)}
    >
      <Icon name={icon} size="sm" />
      <span>{t(`cppage.tg.btn.${action}`)}</span>
    </button>
  );
  const rows: MiniRow[] = data.items.map((item) => {
    const pill = STATUS_PILL[item.status];
    const actions =
      item.status === 'wait'
        ? [button(item, 'approve', 'check'), button(item, 'reject', 'x')]
        : item.status === 'on'
          ? [button(item, 'unlink', 'ban')]
          : [];
    return {
      key: item.id,
      wide: ['act'],
      blank: actions.length ? [] : ['act'],
      cells: {
        name: <b>{item.name}</b>,
        at: formatMomentRu(new Date(item.requestedAt)),
        status: (
          <>
            <span>
              <Pill tone={pill.tone} size="sm" icon={pill.icon}>
                {t(`cppage.tg.status.${item.status}`)}
              </Pill>
            </span>
            {item.decidedAt ? (
              <Hint>
                {item.byClient ? t('cppage.tg.by_client') : (item.decidedBy ?? '')}
                {item.byClient || item.decidedBy ? ', ' : ''}
                {formatMomentRu(new Date(item.decidedAt))}
              </Hint>
            ) : null}
            {item.status === 'on' && item.noDebt ? <Hint>{t('cppage.tg.no_debt')}</Hint> : null}
          </>
        ),
        act: (
          <span className="flex flex-wrap gap-1.5 md:flex-nowrap md:justify-end">{actions}</span>
        ),
      },
    };
  });

  return (
    <div
      data-cp-tg=""
      data-cp-tg-ready={query.isFetching ? undefined : ''}
      className="flex flex-col gap-2 border-t border-line pt-2.5"
    >
      <h4 className="m-0 flex flex-wrap items-center gap-1.5 text-[13px] font-bold text-ink">
        <Icon name="tg" size="sm" className="text-info" />
        <span>{t('cppage.tg.title')}</span>
        {data.wait ? (
          <Pill tone="warn" size="sm" icon="hourglass">
            {t('cppage.tg.wait', { n: data.wait })}
          </Pill>
        ) : null}
        <span className="grow" />
        <span className="text-[11.5px] font-normal text-faint">
          {t('cppage.tg.count', { n: data.on, max: data.max })}
        </span>
      </h4>
      {data.items.length ? (
        <MiniTable
          label={t('cppage.tg.title')}
          empty=""
          columns={[
            { key: 'name', label: t('cppage.tg.col.name') },
            { key: 'at', label: t('cppage.tg.col.at') },
            { key: 'status', label: t('cppage.tg.col.status') },
            { key: 'act', label: '' },
          ]}
          rows={rows}
        />
      ) : (
        <Hint>{t('cppage.tg.empty')}</Hint>
      )}
      {debt ? (
        <div
          data-cp-tg-debt=""
          title={debt.refusal ? t(`err.${debt.refusal}`) : undefined}
          className={debt.refusal ? 'opacity-60' : undefined}
        >
          <CheckRow
            plain
            checked={debt.on}
            onChange={(on) => void toggleDebt(on)}
            label={t('cppage.debt.label')}
          >
            <Hint>{debtHint}</Hint>
          </CheckRow>
        </div>
      ) : null}
      <Hint>{t('cppage.tg.hint')}</Hint>
      <ConfirmDialog
        open={ask !== null}
        onClose={() => setAsk(null)}
        title={ask ? t(`cppage.tg.${ask.action === 'unlink' ? 'unlink' : 'approve'}.title`) : ''}
        text={
          ask
            ? t(`cppage.tg.${ask.action === 'unlink' ? 'unlink' : 'approve'}.text`, {
                name: ask.item.name,
                contractor: data.contractor,
              })
            : ''
        }
        ok={ask ? t(`cppage.tg.btn.${ask.action}`) : ''}
        danger={ask?.action === 'unlink'}
        onConfirm={() => {
          if (ask) void run(ask.item, ask.action);
        }}
      />
    </div>
  );
}
