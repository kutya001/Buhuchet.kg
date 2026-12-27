'use client';

import { formatDateRu, bishkekDate, formatMomentRu } from '@buhuchet/domain';
import type { AiConnection, OrgPolicy } from '@buhuchet/shared';
import {
  Box,
  buttonClass,
  CheckRow,
  ConfirmDialog,
  HelpTip,
  Hint,
  Icon,
  Modal,
  Note,
  Pill,
  useToast,
} from '@buhuchet/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api, callApi } from '../api-client';
import { useCopyText } from '../kb/video/video-copy';
import { useErrorText, useT } from '../l10n/provider';
import { BOX_LINK_CLASS } from '../kb/kb-parts';
import { tabHref } from '../shell/modules';
import { AiCan } from './ai-can';
import { aiConnectionsQuery } from './ai-data';
import { DayLimit, type AiPolicySave } from './ai-acts';
import { AiTestTag } from './ai-test';
import { AiVideoLinks } from './ai-video';

/**
 * «Моя организация» → «Настройки» → «Подключение ИИ» (доработки 25.12.2026, П1; прототип v221 `aiOrgBox`,
 * `aiOnDlg`): разрешить сотрудникам подключать свой Claude. Сначала выключено, меняет только владелец;
 * включение — через окно «Что увидит Claude сотрудников», выключение при действующих подключениях — через
 * вопрос. Под выключателем владелец видит подключения сотрудников и отключает любое.
 */
export function AiOrgBox({
  policy,
  own,
  busy,
  save,
  saveAccess,
}: {
  policy: OrgPolicy;
  own: boolean;
  busy: boolean;
  save: (on: boolean) => Promise<void>;
  saveAccess: AiPolicySave;
}) {
  const t = useT();
  const client = useQueryClient();
  const info = useQuery(aiConnectionsQuery);
  const [ask, setAsk] = useState<'on' | 'off' | null>(null);
  const items = info.data?.items ?? [];
  // Сотруднику видно только своё подключение — число подключений показывает владелец.
  const live = own ? items.length : 0;

  const toggle = async (on: boolean) => {
    if (on) return setAsk('on');
    const n = await client
      .fetchQuery({ ...aiConnectionsQuery, staleTime: 0 })
      .then((d) => d.items.length)
      .catch(() => live);
    if (n > 0) return setAsk('off');
    void save(false);
  };

  return (
    <div data-ai-org="" className={own && policy.aiEnabled ? '[column-span:all]' : undefined}>
      <Box title={t('ai.org.title')}>
        <CheckRow
          data-ai-org-switch=""
          checked={policy.aiEnabled}
          disabled={!own || busy}
          onChange={(on) => void toggle(on)}
          label={t('ai.org.label')}
          tip={<HelpTip label={t('ai.org.title')} text={t('ai.org.tip')} />}
        >
          <Hint>
            {t(own ? 'ai.org.own' : 'ai.org.other')}
            {live > 0 ? ` ${t('ai.org.live', { n: live })}` : null}
          </Hint>
        </CheckRow>
        {info.data && !info.data.platformOn ? (
          <Note tone="warn">{t('ai.org.platform_off')}</Note>
        ) : null}
        <AiVideoLinks />
        {own && policy.aiEnabled && info.data ? (
          <>
            <AiAddress url={info.data.url} test={info.data.test} />
            <AiOrgSettings policy={policy} busy={busy} save={saveAccess} />
            <div data-ai-cns="" className="flex flex-col gap-2 border-t border-line pt-3">
              <b className="text-[13px]">{t('ai.org.conns')}</b>
              {items.length ? (
                <AiConnectionList items={items} />
              ) : (
                <Hint>{t('ai.org.conns_empty')}</Hint>
              )}
              <Hint>
                {t('ai.acc.log')}{' '}
                <Link href={tabHref('org', 'ailog')} className={BOX_LINK_CLASS}>
                  {t('ai.acc.log_link')}
                </Link>
              </Hint>
            </div>
          </>
        ) : null}
      </Box>
      <AiOnDialog
        open={ask === 'on'}
        onClose={() => setAsk(null)}
        onConfirm={() => {
          setAsk(null);
          void save(true);
        }}
      />
      <ConfirmDialog
        open={ask === 'off'}
        onClose={() => setAsk(null)}
        title={t('ai.org.off_title')}
        text={t('ai.org.off_text', { n: live })}
        ok={t('ai.org.off_ok')}
        danger
        onConfirm={() => void save(false)}
      />
    </div>
  );
}

/**
 * Общее для всей организации (версия 222, П1; прототип v222 `aiSetHtml`): что ИИ может читать и менять, задают
 * в правах роли; здесь — ссылка туда, режим «Делать сразу», одобрение в чате (версия 224, П1) и предел в день.
 */
function AiOrgSettings({
  policy,
  busy,
  save,
}: {
  policy: OrgPolicy;
  busy: boolean;
  save: AiPolicySave;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3">
      <div className="flex flex-wrap items-center gap-2.5" data-ai-acc-head="">
        <span className="flex min-w-0 flex-[1_1_220px] flex-col">
          <b className="text-[13.5px]">{t('ai.org.acc')}</b>
          <Hint>{t('ai.org.acc_hint')}</Hint>
        </span>
        <Link
          href={tabHref('staff', 'roles')}
          data-ai-roles=""
          className={buttonClass('default', 'sm')}
        >
          <Icon name="shield" size="sm" />
          {t('ai.org.acc_open')}
        </Link>
      </div>
      <CheckRow
        data-ai-org-fast=""
        checked={policy.aiFast}
        disabled={busy}
        onChange={(on) => void save({ aiFast: on }, t(on ? 'ai.acc.fast_on' : 'ai.acc.fast_off'))}
        label={t('ai.acc.fast')}
      >
        <Hint>{t('ai.acc.fast_hint')}</Hint>
      </CheckRow>
      <CheckRow
        data-ai-org-chat=""
        checked={policy.aiChat}
        disabled={busy}
        onChange={(on) =>
          void save({ aiChat: on }, t(on ? 'ai.chat.switch_on' : 'ai.chat.switch_off'))
        }
        label={t('ai.chat.switch')}
      >
        <Hint>{t('ai.chat.switch_x')}</Hint>
      </CheckRow>
      <DayLimit key={policy.aiDayLimit} value={policy.aiDayLimit} busy={busy} save={save} />
    </div>
  );
}

/** Адрес, который вставляют в Claude, с кнопкой «Скопировать адрес» (прототип `.ai-url`). */
export function AiAddress({
  url,
  test,
  hint = true,
  admin = false,
}: {
  url: string;
  /** Тестовый стенд: жёлтая метка у адреса. */
  test: boolean;
  hint?: boolean;
  /** Администратору платформы — только Claude (docs/deviations.md п. О-242). */
  admin?: boolean;
}) {
  const t = useT();
  const { copy, node } = useCopyText();
  return (
    <div className="flex flex-col gap-1.5">
      <b className="text-[13px]">{t(admin ? 'ai.adm.address' : 'ai.org.address')}</b>
      <div
        data-ai-address=""
        className="flex flex-wrap items-center gap-2.5 rounded-xl border border-line bg-field px-2.5 py-2"
      >
        <span data-ai-url="" className="min-w-0 grow font-mono text-[13.5px] wrap-anywhere">
          {url}
        </span>
        {test ? <AiTestTag /> : null}
        <button
          type="button"
          className={buttonClass('default', 'sm')}
          onClick={() => void copy(url, t('ai.org.copied'))}
        >
          <Icon name="copy" size="sm" />
          {t('ai.org.copy')}
        </button>
      </div>
      {hint ? <Hint>{t(admin ? 'ai.adm.address_hint' : 'ai.org.address_hint')}</Hint> : null}
      {node}
    </div>
  );
}

/** Подключения с кнопкой «Отключить» (прототип `aiConnRow`, `aiConnOffAsk`). */
export function AiConnectionList({
  items,
  stopped = false,
}: {
  items: readonly AiConnection[];
  /** Подключение не отвечает целиком: выключено или нет права. */
  stopped?: boolean;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const [ask, setAsk] = useState<AiConnection | null>(null);

  const close = async (c: AiConnection) => {
    const res = await callApi(() =>
      api.api.ai.connections[':id'].close.$post({ param: { id: c.id } }),
    );
    void client.invalidateQueries({ queryKey: ['ai'] });
    if (res.ok) toast(t('ai.conn.off_done'), { icon: 'ban' });
    else toast(errorText(res.error), { bad: true, icon: 'alert' });
  };

  return (
    <>
      <ul className="m-0 flex list-none flex-col p-0" data-ai-connections="">
        {items.map((c) => (
          <li
            key={c.id}
            data-ai-connection={c.name}
            className="flex flex-wrap items-center gap-2.5 border-t border-line py-2 first:border-t-0"
          >
            <Icon name="spark" className={c.closedAt ? 'text-faint' : 'text-ok'} />
            <div className="min-w-0 flex-[1_1_140px]">
              <div className="text-[13.5px] font-medium">
                {c.employeeName ? `${c.employeeName} · ${c.name}` : c.name}
              </div>
              <Hint>
                {t('ai.conn.since', {
                  дата: formatDateRu(bishkekDate(new Date(c.createdAt))),
                  время: formatMomentRu(new Date(c.lastAt)),
                })}
              </Hint>
            </div>
            {c.closedAt ? (
              <Pill
                tone={c.closedReason === 'idle' ? 'caution' : 'plain'}
                icon={c.closedReason === 'idle' ? 'clock' : 'ban'}
              >
                {t(c.closedReason === 'idle' ? 'ai.my.closed_idle' : 'ai.my.closed')}
              </Pill>
            ) : (
              <>
                {stopped ? (
                  <Pill tone="warn" icon="pause">
                    {t('ai.my.stopped')}
                  </Pill>
                ) : null}
                <button
                  type="button"
                  className={buttonClass('ghost', 'sm')}
                  onClick={() => setAsk(c)}
                >
                  {t('ai.conn.off')}
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={ask !== null}
        onClose={() => setAsk(null)}
        title={t('ai.conn.off_title', { имя: ask?.name ?? '' })}
        text={
          ask?.mine
            ? t('ai.conn.off_mine')
            : t('ai.conn.off_other', { кто: ask?.employeeName ?? '' })
        }
        ok={t('ai.conn.off')}
        danger
        onConfirm={() => {
          if (ask) void close(ask);
        }}
      />
    </>
  );
}

function AiOnDialog({
  open,
  onClose,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="mid"
      title={t('ai.org.on_title')}
      sub={t('ai.org.on_sub')}
      footer={
        <>
          <button type="button" className={buttonClass('ghost')} onClick={onClose}>
            {t('btn.cancel')}
          </button>
          <button type="button" data-ai-on="" className={buttonClass('cta')} onClick={onConfirm}>
            {t('ai.org.on_ok')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-2.5">
        <AiCan
          can={{ title: t('ai.consent.can'), items: [t('ai.org.can_read'), t('ai.org.can_offer')] }}
          cannot={{
            title: t('ai.consent.cannot'),
            items: [t('ai.org.no_write'), t('ai.org.no_secret')],
          }}
        />
        <Note tone="warn">
          <b>{t('ai.org.warn_title')}</b>
          {t('ai.org.warn')}
        </Note>
        <Note>{t('ai.org.admin_note')}</Note>
      </div>
    </Modal>
  );
}
