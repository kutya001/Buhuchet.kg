import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { FilesBox, type FilesBoxLabels } from './files-box';

const labels: FilesBoxLabels = {
  title: 'Файлы',
  attach: 'Прикрепить',
  uploading: 'Загрузка…',
  empty: 'Файлов пока нет',
  download: (name) => `Скачать ${name}`,
  remove: (name) => `Удалить ${name}`,
  removeTitle: 'Удалить файл',
  edit: (name) => `Изменить ${name}`,
  editTitle: 'Изменить файл: название, примечание, замена',
  noteTitle: 'Примечание к файлу',
};

const items = [
  { id: '1', name: 'Акт сверки.pdf', meta: 'PDF · 1,2 МБ', canDelete: true },
  { id: '2', name: 'Договор.docx', meta: 'DOCX · 54 КБ', canDelete: false },
];

const render = (props: Partial<Parameters<typeof FilesBox>[0]> = {}) =>
  renderToStaticMarkup(
    <FilesBox
      items={items}
      canUpload
      labels={labels}
      onPick={vi.fn()}
      onDownload={vi.fn()}
      onDelete={vi.fn()}
      {...props}
    />,
  );

describe('блок «Файлы» (прототип filesBox)', () => {
  it('заголовок с числом файлов, «Прикрепить» с выбором нескольких файлов', () => {
    const html = render();
    expect(html).toContain('Файлы · 2');
    expect(html).toContain('Прикрепить');
    expect(html).toMatch(/<input[^>]*type="file"[^>]*multiple/);
  });

  it('строка файла: имя, тип и размер, «Скачать»; «Удалить» — только где можно', () => {
    const html = render();
    expect(html).toContain('Акт сверки.pdf');
    expect(html).toContain('PDF · 1,2 МБ');
    expect(html).toContain('aria-label="Скачать Акт сверки.pdf"');
    expect(html).toContain('aria-label="Скачать Договор.docx"');
    expect(html).toContain('aria-label="Удалить Акт сверки.pdf"');
    expect(html).not.toContain('aria-label="Удалить Договор.docx"');
  });

  it('без права прикреплять — нет кнопки; пусто — «Файлов пока нет»', () => {
    const html = render({ items: [], canUpload: false });
    expect(html).toContain('Файлы · 0');
    expect(html).toContain('Файлов пока нет');
    expect(html).not.toContain('Прикрепить');
    expect(html).not.toContain('type="file"');
  });

  it('кнопки — обычным регистром; у карточки отчёта — без числа в заголовке (аудит 06.12, Н-103)', () => {
    const html = render({
      canLink: true,
      onLinkPick: vi.fn(),
      labels: { ...labels, pick: 'Из файлов контрагента' },
    });
    expect(html).not.toContain('uppercase');
    expect(html).toContain('Из файлов контрагента');
    const report = render({ items: [], count: false, labels: { ...labels, empty: 'Файлов нет' } });
    expect(report).toMatch(/>Файлы</);
    expect(report).not.toContain('Файлы · ');
    expect(report).toContain('Файлов нет');
  });

  it('«глаз» показа на странице контрагента — только у файла с отметкой и при обработчике', () => {
    const shown = { hidden: false, label: 'Виден на странице контрагента. Скрыть' };
    const hidden = { hidden: true, label: 'Скрыт со страницы контрагента. Показать' };
    const marked = [
      { ...items[0]!, page: shown },
      { ...items[1]!, page: hidden },
      { id: '3', name: 'Задача.pdf', meta: 'PDF · 1 КБ', canDelete: false },
    ];
    const html = render({ items: marked, onPage: vi.fn() });
    expect(html).toContain('data-pgf="on"');
    expect(html).toContain('data-pgf="off"');
    expect(html).toContain('aria-label="Виден на странице контрагента. Скрыть: Акт сверки.pdf"');
    expect(html.match(/data-pgf=/g)).toHaveLength(2);
    // Без обработчика кнопки нет.
    expect(render({ items: marked })).not.toContain('data-pgf');
  });

  it('примечание — строкой под типом и размером; «Изменить» — только где можно и при обработчике (прототип v95)', () => {
    const noted = [
      { ...items[0]!, note: 'Скан с печатью', canEdit: true },
      { ...items[1]!, note: null, canEdit: false },
    ];
    const html = render({ items: noted, onEdit: vi.fn() });
    expect(html).toContain('Скан с печатью');
    expect(html.match(/data-file-note=/g)).toHaveLength(1);
    expect(html).toContain('title="Примечание к файлу"');
    expect(html).toContain('aria-label="Изменить Акт сверки.pdf"');
    expect(html).not.toContain('aria-label="Изменить Договор.docx"');
    // Без обработчика кнопки нет.
    expect(render({ items: noted })).not.toContain('data-file-edit');
  });

  it('пока файлы загружаются, кнопка недоступна и подписана «Загрузка…»', () => {
    const html = render({ busy: true });
    expect(html).toContain('Загрузка…');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-busy="true"/);
  });
  it('файл контрагента ссылкой (блок 2, прототип v124): значок ссылки, «Открепить» вместо «Удалить», «Из файлов контрагента» в заголовке', () => {
    const linkLabels: FilesBoxLabels = {
      ...labels,
      pick: 'Из файлов контрагента',
      unlink: 'Открепить',
      unlinkTitle: 'Убрать файл из этой записи: в файлах контрагента он останется',
      unlinkAria: (name) => `Открепить ${name}`,
    };
    const html = render({
      labels: linkLabels,
      items: [
        {
          id: '3',
          name: 'Акт.pdf',
          meta: 'PDF · 1 КБ',
          canDelete: true,
          linked: true,
          canUnlink: true,
        },
      ],
      canLink: true,
      onLinkPick: vi.fn(),
      onUnlink: vi.fn(),
    });
    expect(html).toContain('data-file-pick');
    expect(html).toContain('Из файлов контрагента');
    expect(html).toContain('aria-label="Открепить Акт.pdf"');
    expect(html).not.toContain('aria-label="Удалить Акт.pdf"');
    // Без права откреплять — ни «Открепить», ни «Удалить».
    const plain = render({
      labels: linkLabels,
      items: [{ id: '3', name: 'Акт.pdf', meta: 'PDF', canDelete: false, linked: true }],
      onUnlink: vi.fn(),
    });
    expect(plain).not.toContain('Открепить');
    expect(plain).not.toContain('data-file-pick');
  });

  it('нажатие на файл открывает окно просмотра (блок 5, прототип v126): название — кнопка, кнопки строки — как были', () => {
    const html = render({ onOpen: vi.fn(), openTitle: 'Открыть просмотр' });
    expect(html.match(/data-file-open=/g)).toHaveLength(2);
    expect(html).toMatch(
      /<button type="button" data-file-open="1" title="Открыть просмотр"[^>]*>.*Акт сверки\.pdf/,
    );
    expect(html).toContain('aria-label="Скачать Акт сверки.pdf"');
    // Без обработчика — прежняя строка без кнопки.
    expect(render()).not.toContain('data-file-open');
  });
  it('отметка «С Google Диска» у названия и своя кнопка после «Прикрепить» — только с правом прикреплять (доработки 08.12.2026, П1, П4)', () => {
    const mark = { label: 'С Google Диска', title: 'Файл взят с Google Диска' };
    const html = render({
      items: [{ ...items[0]!, mark }, items[1]!],
      extra: <button data-gdrive="">С Google Диска</button>,
    });
    expect(html.match(/data-tag=""/g)).toHaveLength(1);
    expect(html).toContain('title="Файл взят с Google Диска"');
    expect(html.indexOf('data-gdrive')).toBeGreaterThan(html.indexOf('data-files-input'));
    expect(
      render({ canUpload: false, extra: <button data-gdrive="">С Google Диска</button> }),
    ).not.toContain('data-gdrive');
  });
});
