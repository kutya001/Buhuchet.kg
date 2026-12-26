/*
 * Версия 223 идёт на стенд двумя сборками. В копии прототипа статьи, уроки и подсказки описывают весь
 * пакет сразу, а заместитель (П4), «Действует с» (П5), перерегистрация (П6), контакты и договоры списком
 * (П10) выходят второй сборкой. До неё наполнение убирает эти места: инструкция не обещает того, чего ещё
 * нет. Вторая сборка удаляет этот файл и вызов `holdSection` целиком (docs/deviations.md п. О-244).
 */

/** Кусок статьи: от `from` до `to` (не включая; нет `to` — ровно `from`) меняется на `put`. */
interface ArticleHold {
  from: string;
  to?: string;
  put?: string;
}

const li = (start: string): ArticleHold => ({ from: `<li>${start}`, to: '\u0000li' });

export const ARTICLE_HOLDS: Readonly<Record<string, readonly ArticleHold[]>> = {
  a3: [
    li('<b>Перерегистрация (новый ИНН)</b>'),
    {
      from: '<b>Передать дела и назначить заместителя</b> — «Сотрудники и роли». Предложить себе заместителя может каждый сотрудник.',
      put: '<b>Передать дела</b> — «Сотрудники и роли».',
    },
    li('<b>Заместитель</b> видит дела коллеги'),
  ],
  a4: [li('«Замещение» — «Предложить заместителя»')],
  a7: [
    {
      from: 'Когда есть о чём сказать, появляются ещё плашки: «В архиве с долгом», «Договор заканчивается», «Замещаю» (клиенты коллеги, которого вы замещаете).',
      put: 'Если архивные контрагенты должны, появляется ещё плашка «В архиве с долгом».',
    },
    { from: ' блоки «Контакты» и «Договоры» (см. 7.15), «Сведения по месяцам» (см. 7.16),' },
    li('<b>Отпуск или болезнь</b>'),
    {
      from: ', режим, форма собственности, налоговый орган, размер бизнеса, льготы. Можно',
      put: '. Можно',
    },
    {
      from: ' Для режима и других сведений есть «Действует с» (см. 7.16), отчёты потом выбирают в каждой карточке.',
    },
    { from: '<h5>7.15. Контакты и договоры</h5>', to: '<h5>7.17.' },
    { from: '<h5>7.17. Перерегистрация', to: '\u0000section' },
  ],
  a8: [
    { from: ' Режим меняется не сейчас, а с другого месяца — укажите «Действует с» (см. 7.16).' },
  ],
  a15: [
    li('«Назначить заместителя» — на время отпуска'),
    { from: '<h5>15.6. Заместитель на время отпуска</h5>', to: '\u0000section' },
  ],
  a18: [
    {
      from: ' Исключение — старая карточка после перерегистрации: по её несданным отчётам напоминания приходят.',
    },
    li('У сотрудника есть заместитель'),
  ],
  a20: [li('<b>Назначили заместителя</b>'), li('<b>Режим с будущего месяца</b>')],
  a21: [
    li('<b>Отпуск.</b>'),
    { from: '<h4>21.22. Клиент сменил ИП на ОсОО</h4>', to: '<h4>21.23.' },
    { from: '<h4>21.23. ', put: '<h4>21.22. ' },
  ],
  a22: [
    li('<b>У клиента новый ИНН.'),
    li('<b>Режим сменится с января.'),
    li('<b>Я ухожу в отпуск.'),
  ],
  a23: [li('<b>Заместитель</b> —'), li('<b>Перерегистрация</b> —')],
};

/** Уроки второй сборки; у каждого «Показать как» — `sh-<урок>`. */
export const STEP_HOLDS: readonly string[] = ['deputy', 'regplan', 'rereg'];

/** Подсказки экранов (`kbUi`): раздел → названия. */
export const UI_HOLDS: Readonly<Record<string, readonly string[]>> = {
  plates: ['Договор заканчивается', 'Замещаю'],
  boxes: ['Контакты', 'Договоры', 'Сведения по месяцам', 'Замещение'],
  acts: [
    'Назначить заместителя',
    'Перерегистрация (новый ИНН)',
    'Сделать основным',
    'Сделать действующим',
  ],
  forms: [
    'Назначить заместителя',
    'Предложить заместителя',
    'Перерегистрация',
    'Новый контакт',
    'Новый договор',
  ],
  fields: [
    'dp-to',
    'dp-from',
    'dp-till',
    'dp-note',
    'rr-till',
    'ct-name',
    'ct-ph',
    'dg-no',
    'dg-date',
    'dg-till',
    'ec-since',
  ],
};

/** Конец куска: `\u0000li` — конец пункта списка, `\u0000section` — следующий заголовок или конец статьи. */
function holdEnd(html: string, start: number, hold: ArticleHold): number {
  const after = start + hold.from.length;
  if (hold.to === undefined) return after;
  if (hold.to === '\u0000li') return html.indexOf('</li>', after) + '</li>'.length;
  if (hold.to === '\u0000section') {
    const next = html.slice(after).search(/<h[45]>/);
    return next < 0 ? html.length : after + next;
  }
  return html.indexOf(hold.to, after);
}

export function holdArticle(id: string, html: string): string {
  return (ARTICLE_HOLDS[id] ?? []).reduce((text, hold) => {
    const start = text.indexOf(hold.from);
    if (start < 0) return text;
    return text.slice(0, start) + (hold.put ?? '') + text.slice(holdEnd(text, start, hold));
  }, html);
}

/** Раздел наполнения без того, что выйдет второй сборкой. */
export function holdSection(key: string, payload: unknown): unknown {
  if (key === 'kbArticles' && Array.isArray(payload)) {
    return (payload as { id: string; html?: string }[]).map((a) =>
      a.html ? { ...a, html: holdArticle(a.id, a.html) } : a,
    );
  }
  if ((key === 'kbSteps' || key === 'kbShows') && Array.isArray(payload)) {
    const held = new Set(STEP_HOLDS.flatMap((s) => [s, `sh-${s}`]));
    return (payload as { id: string }[]).filter((s) => !held.has(s.id));
  }
  if (key === 'kbUi' && payload && typeof payload === 'object') {
    return Object.fromEntries(
      Object.entries(payload as Record<string, unknown>).map(([part, value]) => {
        const held = UI_HOLDS[part];
        return held && value && typeof value === 'object'
          ? [
              part,
              Object.fromEntries(Object.entries(value).filter(([name]) => !held.includes(name))),
            ]
          : [part, value];
      }),
    );
  }
  return payload;
}
