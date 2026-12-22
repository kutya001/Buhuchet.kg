'use client';

import { siteItemNew, siteItemRoom, type UiTextKey } from '@buhuchet/domain';
import type { SiteBlock } from '@buhuchet/shared';
import { Icon } from '@buhuchet/ui';
import {
  useLayoutEffect,
  useRef,
  type ClipboardEvent,
  type ComponentProps,
  type KeyboardEvent,
} from 'react';
import { SiteIcon, type SiteEditParts } from '../render';
import { useEditor } from './editor-context';
import { blockName, getPath, textMax, widthLabel } from './model';

/*
 * Части редактора, которые встают в разметку страницы (прототип v212 modules/site.js: `stTxt` в режиме
 * правки, `stIc`, `stItems`, `stEdCtl`): текст правится прямо на странице, значок пункта — кнопкой, «Добавить»
 * карточку, ярлык блока для перетаскивания, ручки ширины и высоты. Нажатия перетаскивания и размеров ловит
 * страница (`canvas.tsx`) по атрибутам `data-st-drag` и `data-st-rz`, как прототип.
 */

/** Поле текста на странице: свой текст без разметки; вставка — только текстом; Enter в заголовке — готово. */
function EditText({
  block,
  path,
  tag,
  className,
  placeholder,
  value,
}: ComponentProps<SiteEditParts['Text']>) {
  const ed = useEditor();
  const ref = useRef<HTMLElement>(null);
  // Текст ставится руками, пока поле не в фокусе: иначе каждая буква сбрасывала бы курсор в начало.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && document.activeElement !== el && el.textContent !== value) el.textContent = value;
  }, [value]);
  const Tag = tag as 'p';
  const onInput = () => {
    const el = ref.current;
    const b = ed.block(block);
    if (!el || !b || ed.ro) return;
    const max = textMax(b.k, path);
    let v = (el.textContent ?? '').replace(/\u00a0/g, ' ');
    if (v.length > max) {
      v = v.slice(0, max);
      el.textContent = v;
    }
    ed.setField(block, path, v, `t:${block}${path}`);
  };
  const onPaste = (e: ClipboardEvent) => {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    // Вставка только текстом: разметка из чужой страницы на сайт не попадает.
    document.execCommand('insertText', false, text);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && tag !== 'p' && tag !== 'blockquote') {
      e.preventDefault();
      (e.currentTarget as HTMLElement).blur();
    }
  };
  return (
    <Tag
      ref={ref as never}
      className={className || undefined}
      contentEditable={!ed.ro}
      suppressContentEditableWarning
      spellCheck
      data-se={block}
      data-sp={path}
      data-ph={placeholder}
      role="textbox"
      aria-label={placeholder}
      aria-multiline={tag === 'p' || tag === 'blockquote' ? true : undefined}
      onInput={onInput}
      onPaste={onPaste}
      onKeyDown={onKeyDown}
    />
  );
}

/** Значок пункта на странице: нажатие — окно выбора значка. */
function IconPick({ block, index, name }: ComponentProps<SiteEditParts['IconPick']>) {
  const ed = useEditor();
  return (
    <button
      type="button"
      className="st-icb"
      data-st-ic={`${block}|${index}`}
      title={ed.t('site.b.icon_pick')}
      aria-label={ed.t('site.b.icon_pick')}
      onClick={(e) => {
        e.preventDefault();
        if (ed.ro) return;
        const b = ed.block(block);
        const cur = b ? String(getPath(b, `items.${index}.ic`) ?? '') : '';
        ed.open({
          k: 'icon',
          cur,
          done: (v) => ed.setField(block, `items.${index}.ic`, v, 'ic'),
        });
      }}
    >
      {name ? <SiteIcon name={name} /> : <Icon name="plus" size="sm" />}
    </button>
  );
}

/** «Добавить» карточку списка прямо на странице (до 20, у «Наших клиентов» — до 10). */
function AddItem({ block, label }: ComponentProps<SiteEditParts['Add']>) {
  const ed = useEditor();
  return (
    <button
      type="button"
      className="st-add"
      data-st-add={block}
      onClick={(e) => {
        e.preventDefault();
        if (ed.ro) return;
        ed.change((d) => {
          const b = d.blocks.find((x) => x.id === block) as
            (SiteBlock & { items?: unknown[] }) | undefined;
          const item = b ? siteItemNew(b.k) : null;
          if (!b || !item || !Array.isArray(b.items) || !siteItemRoom(b)) return;
          b.items.push(item);
        }, 'iadd');
      }}
    >
      <Icon name="plus" size="sm" />
      {label}
    </button>
  );
}

/** Ярлык блока (перетащить, стрелки — поднять, опустить, ширина) и ручки ширины и высоты. */
function Controls({ block, width }: ComponentProps<SiteEditParts['Controls']>) {
  const ed = useEditor();
  const name = blockName(ed.t, block.k);
  return (
    <>
      <div className="st-ectl">
        <button
          type="button"
          className="st-grip"
          data-st-drag={block.id}
          title={ed.t('site.b.drag')}
          aria-label={`${name}. ${ed.t('site.b.drag')}`}
        >
          <Icon name="grip" size="sm" />
          <span>{name}</span>
        </button>
        <span className="st-wl">
          {widthLabel(width, ed.t)}
          {block.h ? ` · ${ed.t('site.ed.lay.h_px', { n: block.h })}` : ''}
        </span>
      </div>
      <span
        className="st-rz st-rzr"
        data-st-rz="w"
        data-id={block.id}
        title={ed.t('site.b.rz_w')}
        aria-hidden="true"
      />
      <span
        className="st-rz st-rzb"
        data-st-rz="h"
        data-id={block.id}
        title={ed.t('site.b.rz_h')}
        aria-hidden="true"
      />
    </>
  );
}

export const EDIT_PARTS: SiteEditParts = {
  Text: EditText,
  IconPick,
  Add: AddItem,
  Controls,
};

/** Подпись поля «До N знаков». */
export const uptoHint = (
  t: (k: UiTextKey, v?: Record<string, string | number>) => string,
  n: number,
) => t('site.ed.f.upto', { n });
