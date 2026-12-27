'use client';

import type { KbArticle } from '@buhuchet/shared';
import { Modal } from '@buhuchet/ui';
import { useMemo } from 'react';
import { KbArticleBody, type ArticleScreenInfo } from '../kb/kb-article';
import { useT } from '../l10n/provider';
import { isModuleId, MODULES } from '../shell/modules';

/** Описание экрана в предпросмотре: все вкладки модуля, переходов нет. */
export function usePreviewInfo(): ArticleScreenInfo {
  const t = useT();
  return useMemo(
    () => ({
      moduleId: null,
      hrefOf: () => null,
      tabsOf: (module: string) =>
        isModuleId(module)
          ? (MODULES[module].tabs ?? []).map((x) => ({ id: x.id, label: t(x.label) }))
          : [],
      kbHref: '',
    }),
    [t],
  );
}

/** «Предпросмотр» статьи (прототип kbArtDlg): как в «Базе знаний», без отметки «прочитано». */
export function KbArticlePreview({
  article,
  open,
  onClose,
}: {
  article: KbArticle;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const info = usePreviewInfo();
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="card"
      size="wide"
      title={article.title}
      sub={t('kb.art.sub', { section: article.section })}
      label={article.title}
    >
      <KbArticleBody article={article} info={info} />
    </Modal>
  );
}
