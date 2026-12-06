import {
  NEWS_TYPE_BY_NAME,
  newsMdTrim,
  newsModulesOrdered,
  newsModulesProblem,
  newsShowMoment,
  isIsoDate,
} from '@buhuchet/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../client';
import { news, newsAdminTexts } from '../schema';
import type { SeedOptions, SeedReport } from './platform';

const NewsSection = z.array(
  z.object({
    id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
    t: z.string().min(1),
    type: z.string(),
    ver: z.string().nullish(),
    date: z.string().refine(isIsoDate),
    short: z.string().nullish(),
    md: z.string().nullish(),
    status: z.string(),
    // «Для кого» обязательно, и незнакомое значение останавливает наполнение: `--update` переписывает и
    // залитые новости, и опечатка или пропуск открыли бы новость «Только режим Админка» всем организациям
    // (в прототипе такая новость не видна никому, кроме Админки).
    aud: z.enum(['all', 'adm']),
    off: z.boolean().nullish(),
    pin: z.boolean().nullish(),
    login: z.boolean().nullish(),
    link: z
      .object({
        k: z.enum(['art', 'mod', 'video']),
        id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
      })
      .nullish(),
    hist: z.array(z.object({ at: z.string(), to: z.string() })).nullish(),
    // Доработки 16.11.2026, блок 4 (прототип v123): «Модули» и текст «Для администратора платформы».
    mods: z.array(z.string()).nullish(),
    admMd: z.string().nullish(),
  }),
);

/** Опубликованные новости наполнения без `NEWS_NOT_YET`. */
const seedItems = (section: unknown) =>
  NewsSection.parse(section ?? []).filter(
    (n) => n.status === 'Опубликовано' && !NEWS_NOT_YET.has(n.id),
  );

/**
 * Момент «Опубликовано» из истории прототипа («2026-10-12 09:00» по Бишкеку) или дата в 09:00 — но не
 * позже момента наполнения `now`: время в истории прототипа бывает впереди (новость v159 «опубликована»
 * в 12:55 по Бишкеку, а CI сборки с ней наполнял базу несколькими минутами раньше), и новость из будущего
 * «не прочитана» даже у того, кто создан после наполнения (прочитано — опубликовано не позже создания человека, `packages/db/src/news.ts`).
 */
function publishedAt(item: z.infer<typeof NewsSection>[number], now: Date): Date {
  const at = (item.hist ?? []).filter((h) => h.to === 'Опубликовано').pop()?.at;
  const m = at ? /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2})$/.exec(at) : null;
  const moment = m
    ? new Date(Date.parse(`${m[1]}T${m[2]}:${m[3]}:00+06:00`))
    : newsShowMoment(item.date);
  return moment.getTime() > now.getTime() ? now : moment;
}

/**
 * Новости версий прототипа, работа которых ещё не перенесена в продукт: пока её нет, они не
 * наполняются — иначе «Что нового» при входе описывало бы то, чего на сайте нет (справочник «БИК
 * банков» v107–v108, docs/deviations.md п. Т-14). PR переноса версии убирает её отсюда (v110 потока К
 * убрана с «Напомнить в Telegram», п. К-10; блок «Telegram-уведомления» v111 — п. Т-15; «Файлы от
 * контрагентов» v112 — п. И-7; Telegram заявителя и пароль по ссылке v113 — п. Т-17, Т-18; регистрация
 * организации по выписке и свидетельству v114 — п. И-8, И-9; «К оплате» по дням, файлы и чеки через бота
 * v115 — п. К-11, К-12: все три перенесены общей сборкой этапа 2; «Я оплатил», оплата по месяцам
 * и код на странице контрагента v116 — п. К-13, К-14, и принятый чек сразу в окне денег v119 — п. К-14,
 * О-80, и проверка всех сообщений бота v118 потока Т — п. Т-13, О-80: общей сборкой этапа 3). Тексты
 * лендинга v117 (поток И) перенесены вместе с синхронизацией spec/. Подсказки и обучение на странице
 * контрагента v120 (доработки 15.11.2026, поток К) — своим PR после синхронизации, п. К-15, К-16; чек
 * принимается только вместе с деньгами v121 (доработки 16.11.2026, блок 1, поток К) — так же, п. К-17,
 * К-18. Колокольчик v122 (поток Т), колокольчик в верхней панели и новости по модулям v123 (поток И),
 * один файл — несколько ссылок v124 (поток К) — доработки 16.11.2026, этап 1: синхронизация spec/ шла
 * перед общей сборкой этапа, перенесены самой сборкой. Новости только о том, что касается человека
 * v125 и колокольчик — то же, что присылает бот, v128 (поток Т), окно просмотра файлов v126 (поток И),
 * файлы от контрагентов и страница контрагента в окне просмотра v127 (поток К) — доработки 16.11.2026,
 * этап 2: так же, перенесены общей сборкой этапа 2. «Задачи» без отчётов v129 (доработки 17.11.2026) —
 * перенесена своим PR после синхронизации (docs/decisions.md п. О-58). v131–v146 (доработки 17.11 и
 * 18.11.2026: «Меньше текста, понятнее, плавнее», Админка «Запуски» и переписка бота, простая
 * страница контрагента, карточки в окне контрагента, лендинг со спиралью) — до их переноса на стенд
 * (слово заказчика «На тестовый стенд» 18.11.2026): перенос каждой части убирает свои версии отсюда.
 * Админка «Запуски» и переписка бота v132 (поток Т) — перенесена, п. Т-22, Т-23.
 * Поток И перенёс v131, v138, v139, v141 и лендинг v143–v146. Лендинг v133 («короче и спокойнее») и v140
 * (линия Бернулли по краю) заказчик отменил 18.11.2026 — такого лендинга в продукте не было, новости о нём
 * не показываются; из v133 оставлено и перенесено: заставка один раз за сеанс и «Заявка отправлена» на виду.
 * Новость v143 тоже скрыта: она описывает «линию-реку» и блок «Новое», которые заменены в v144 и v145 и в
 * продукт не попали; итог лендинга описывают новости v144–v146 (docs/deviations.md п. И-13).
 * v147 и v148 — правки кода самого прототипа по замечаниям проверки CodeQL (код страницы контрагента,
 * временный пароль, поиск версии в заголовке новости): в продукте этого кода нет — код и пароль делает
 * сервер, — и новость «о безопасности кода» рассказывала бы пользователям о чужом коде (п. О-84).
 * v149 — ответы на вопросы ТЗ доработок 20.11.2026 (примечание к файлу видит клиент; текст цены на лендинге
 * перенесён вместе с синхронизацией spec/). Пакет 2 доработок 20.11.2026 перенесён целиком общей сборкой
 * этапа 2 (п. О-97): v150 (вкладка «Отчёты» карточки организации в Админке; файлы окна «Отчёт» открываются
 * с этой сборки) — без пункта о демонстрационных данных у всех организаций (`NEWS_DROP_LINES`), v151–v154
 * (подписки, места в пакете, «Подписки» и «Файлы» Админки, экран «Подписка») и v156 (одна полоса
 * «Подписка оплачена до …») — как в прототипе. v155 («Витрина данных» в меню организации и «Внешний
 * доступ по API» в «Моя организация») — с этапа 3, П2: модуль у организации открыт там же; v157 (урок
 * «Витрина данных» в «Базе знаний») — с этапа 3, П3, вместе с уроком.
 * v160 («Как подключить» у API-токена — по программам) и v161 (подсветка SQL и номера строк в окне
 * шаблона) — правки «Витрины данных» 21.11.2026: синхронизация spec/ шла отдельным PR раньше экранов,
 * новости открыты PR, который перенёс эти правки (п. О-99).
 * v162 (макрос Excel VBA без формул, параметры в адресах кодируются) — прототип выровнен с продуктом
 * (п. О-100) и добавил кодирование параметров в коде VBA и 1С; v163 — предупреждение «Токен хранится в
 * файле открытым текстом» у Excel, Power BI и 1С в «Как подключить»: обе новости открыты PR, который
 * перенёс этот остаток (п. О-101).
 * v165 (вопрос перед очисткой листа в макросе Excel VBA и скрипте Google Таблиц) — консоль запросов Витрины,
 * этап 0: синхронизация spec/ шла отдельным PR раньше переноса, новость открыл PR этапа 0 вместе с вопросом.
 * v166 (вкладка «Консоль» в «Витрине данных» Админки) — консоль запросов Витрины, этап 1: новость открыл
 * PR этапа 1 вместе с экраном. v167 (сборщик «Собрать запрос», «Заготовки», «Выполнять как организация») —
 * этап 2: новость открыл PR этапа 2 вместе с этой работой.
 * v168 (повторяющиеся задачи) и v169 (запросы пользователей администратору) — доработки 28.11.2026:
 * синхронизация spec/ шла отдельным PR раньше переноса; v168 открыл PR этапа 1 вместе с повторами целиком,
 * v169 открыл PR этапа 3 (снимки экрана и «с любого места»: новость говорит и о них), п. О-107.
 * v170–v179 (доработки 29.11.2026: документация и материалы Админки v170–v171, календарь v172–v175,
 * компактный интерфейс v176–v179) — синхронизация spec/ идёт отдельным PR раньше переноса (план разработки
 * 29.11.2026, этап 0, П1): каждую новость открывает PR этапа, который переносит её работу, п. О-116;
 * v177–v179 (оболочка: кнопки одним рядом, таблицы до низа, вкладки по центру и тема кругами) открыл
 * PR этапа 1, v176 («Организация» карточками и «Изменить», «По месяцам» с обзором) — PR этапа 2;
 * v172–v175 (календарь на «Главной», в «Отчетах для сдачи» и «Задачах») — PR этапа 4, когда календарь
 * появился во всех трёх местах (на «Главной» — с этапа 3); v170–v171 («Документация платформы» и
 * «Материалы для пользователей») — PR этапа 5 вместе с этой работой.
 * v181–v182 (ссылки на закон, налоги 30.11 и «Подробнее о виде»; план разработки 01.12.2026) — так же:
 * обе открыл PR этапа 2 вместе со строкой «Закон» у пользователя и «Подробнее о виде» (п. О-123).
 * v183 (обучение по нынешнему экрану, 03.12.2026) — синхронизация spec/ шла раньше перевода новых
 * обозначений показов («Изменить», «Принять», «⋯», «Ещё N»): новость открыл PR перевода (п. О-126).
 * v184 (прошлые периоды при отметке в «Кто что сдаёт», 03.12.2026) — синхронизация spec/ шла отдельным
 * PR раньше переноса: новость открыл PR окна «С какого периода создавать отчёты?» (п. О-127, О-129).
 * v185 (новые уроки «Базы знаний», 03.12.2026) — синхронизация spec/ шла отдельным PR раньше перевода
 * обозначений новых показов: новость открыл PR уроков вместе с их шагами (п. О-128).
 * v186 («В этом месяце» первой вкладкой и «По месяцам» без группировки, 03.12.2026) — синхронизация
 * spec/ шла отдельным PR раньше переноса: новость открыл PR вкладки «В этом месяце» (п. О-130, О-131).
 * v187 (подсветка строки и отбор по виду в обзоре «Какие отчёты в каком месяце», 03.12.2026) —
 * синхронизация spec/ шла отдельным PR раньше переноса: новость открыл PR обзора (п. О-132).
 * v188 (причины «не подходит» и сетка «Кто что сдаёт», 03.12.2026) и v189 (массовое назначение с прошлого
 * периода и массовые изменения параметров контрагентов, 03.12.2026) — синхронизация spec/ идёт отдельным
 * PR раньше переноса: v188 открыл PR части А, v189 — PR части Б, пункт 2, когда перенесены оба её пункта (п. О-133).
 * v190 («Сдан» только после суммы к уплате, 04.12.2026) — синхронизация spec/ шла отдельным PR раньше
 * переноса: новость открыл PR переноса (п. О-138, О-139).
 * v192 (взнос ИП за себя — 6 % от среднемесячной зарплаты района или города, 04.12.2026) — синхронизация
 * spec/ шла отдельным PR раньше переноса: новость открыл PR переноса (п. О-140, О-141).
 * v193 (снятие отчёта — вопрос об уже созданных отчётах, 05.12.2026) — синхронизация spec/ шла отдельным
 * PR раньше переноса: новость открыл PR переноса (п. О-143, О-144).
 * v194 (обязательный файл при оплате налога, 05.12.2026) — синхронизация spec/ шла отдельным PR раньше
 * переноса: новость открыл PR переноса (п. О-145, О-146).
 * v195 (отчёты — шаги в одну линию, ссылка на оплату, быстрые кнопки, «Не требуется» массово, 05.12.2026) —
 * синхронизация spec/ шла отдельным PR раньше переноса, перенос — двумя частями: новость открыл PR части Б
 * (п. О-147, О-148, О-149).
 * v196 (исправления по аудиту 06.12.2026) — синхронизация spec/ шла отдельным PR раньше этапов 1–3
 * исправлений: новость откроет общая сборка этапа 3, когда на стенде все исправления (п. О-155).
 * v198 (шаблон «укажите сумму к уплате» в Админке, 06.12.2026) — строка шаблона есть, но бот шлёт его
 * только с веткой потока Э: новость откроет общая сборка этапа 1 (п. О-155).
 * v199 (Витрина «Должники» учитывает аванс, 07.12.2026) — запрос «Должников» в продукте свой
 * (`DM_BUILTIN_SQL`), его правит ветка потока Ф: новость откроет общая сборка этапа 1 (п. О-155).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-155
// ОТКЛОНЕНИЕ: docs/deviations.md#О-149
// ОТКЛОНЕНИЕ: docs/deviations.md#О-147
// ОТКЛОНЕНИЕ: docs/deviations.md#О-146
// ОТКЛОНЕНИЕ: docs/deviations.md#О-145
// ОТКЛОНЕНИЕ: docs/deviations.md#О-144
// ОТКЛОНЕНИЕ: docs/deviations.md#О-143
// ОТКЛОНЕНИЕ: docs/deviations.md#О-141
// ОТКЛОНЕНИЕ: docs/deviations.md#О-140
// ОТКЛОНЕНИЕ: docs/deviations.md#О-138
// ОТКЛОНЕНИЕ: docs/deviations.md#О-133
// ОТКЛОНЕНИЕ: docs/deviations.md#О-132
// ОТКЛОНЕНИЕ: docs/deviations.md#О-131
// ОТКЛОНЕНИЕ: docs/deviations.md#О-130
// ОТКЛОНЕНИЕ: docs/deviations.md#О-128
// ОТКЛОНЕНИЕ: docs/deviations.md#О-127
// ОТКЛОНЕНИЕ: docs/deviations.md#О-126
// ОТКЛОНЕНИЕ: docs/deviations.md#О-123
// ОТКЛОНЕНИЕ: docs/deviations.md#О-116
// ОТКЛОНЕНИЕ: docs/deviations.md#О-107
// ОТКЛОНЕНИЕ: docs/deviations.md#Т-14
// ОТКЛОНЕНИЕ: docs/deviations.md#О-84
// ОТКЛОНЕНИЕ: docs/deviations.md#О-86
// ОТКЛОНЕНИЕ: docs/deviations.md#О-99
export const NEWS_NOT_YET: ReadonlySet<string> = new Set([
  'v107',
  'v108',
  'v133',
  'v140',
  'v143',
  'v147',
  'v148',
  'v149',
  'v196',
  'v198',
  'v199',
]);

/**
 * Строка новостей v132–v146 «Пока только в прототипе: в рабочую версию — по отдельному слову» — пометка
 * прототипа о нём самом: в продукте новость выходит как раз тогда, когда работа перенесена, и строка
 * стала бы неправдой (docs/deviations.md п. О-83).
 */
const PROTOTYPE_ONLY_LINE = /^- Пока только в прототипе:/;

/**
 * Пункты новостей, которые для продукта неправда: v150 — «Данные у всех организаций» (демонстрационные
 * контрагенты, отчёты и файлы у каждой организации есть только в прототипе; в продукте у организации свои
 * данные, п. О-85, О-97); v185 — «Инструкция пользователя» (файл инструкции собирается только в репозитории
 * прототипа, в продукте его нет, п. О-128).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-97
// ОТКЛОНЕНИЕ: docs/deviations.md#О-128
export const NEWS_DROP_LINES: Readonly<Record<string, readonly RegExp[]>> = {
  v150: [/^- \*\*Данные у всех организаций\.\*\*/],
  v185: [/^- \*\*Инструкция пользователя\*\*/],
};

/** Текст новости без пометки «Пока только в прототипе» и пунктов `NEWS_DROP_LINES` этой версии. */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-83
export const newsSeedMd = (md: string, id?: string) => {
  const drop = (id && NEWS_DROP_LINES[id]) || [];
  return md
    .split('\n')
    .filter((line) => !PROTOTYPE_ONLY_LINE.test(line.trim()))
    .filter((line) => !drop.some((re) => re.test(line.trim())))
    .join('\n');
};

/**
 * Строки наполнения: только опубликованные новости (черновики прототипа — его рабочие записи) без
 * `NEWS_NOT_YET`. Ссылка
 * «▶ Смотреть видео» на видео из refDB.videos не переносится: видео прототипа в базу продукта не
 * заливаются, их файлов нет (docs/deviations.md п. О-53).
 */
// ОТКЛОНЕНИЕ: docs/deviations.md#О-53
export function newsSeedRows(section: unknown, now: Date = new Date()) {
  return seedItems(section).map((n) => {
    const type = NEWS_TYPE_BY_NAME[n.type];
    if (!type) throw new Error(`Новость ${n.id}: неизвестный тип «${n.type}»`);
    const modules = n.mods ?? [];
    const problem = newsModulesProblem(modules);
    if (problem) throw new Error(`Новость ${n.id}: модули ${modules.join(', ')} — ${problem}`);
    const link = n.link && n.link.k !== 'video' ? n.link : null;
    return {
      id: n.id,
      title: n.t,
      type,
      release: n.ver?.trim() || null,
      publishDate: n.date,
      short: n.short?.trim() ?? '',
      md: newsSeedMd(n.md ?? '', n.id),
      linkKind: link?.k ?? null,
      linkId: link?.id ?? null,
      pinned: n.pin ?? false,
      showOnLogin: n.login ?? false,
      audience: n.aud,
      modules: newsModulesOrdered(modules),
      status: 'published',
      off: n.off ?? false,
      publishedAt: publishedAt(n, now),
      // История версий: «Создано» — момент публикации (список Админки — от новых к старым по «Создано»).
      createdAt: publishedAt(n, now),
      updatedAt: publishedAt(n, now),
    };
  });
}

/**
 * Начальное наполнение «Новостей» историей версий (ТЗ: «При запуске вкладка уже заполнена историей
 * версий v1 … текущей»; раздел `news` refDB.json). Без `update` — только недостающие; с `update` —
 * ещё и изменившиеся, кроме тех, что правил администратор платформы (`updated_by` задан).
 */
/** Второй текст новостей наполнения; пустой — у новости его нет. */
export function newsAdminTextSeedRows(section: unknown): { newsId: string; md: string }[] {
  return seedItems(section).map((n) => ({ newsId: n.id, md: newsMdTrim(n.admMd ?? '') }));
}

/**
 * Второй текст «Для администратора платформы» (доработки 16.11.2026, блок 4, пункт 1): только у
 * новостей, которые администратор платформы не правил (`news.updated_by` пуст). Без `update` —
 * недостающие; с `update` — ещё изменившиеся и убранные из наполнения; у изменённой новости
 * поднимается версия (открытое окно правки не затрёт новый текст).
 */
async function seedNewsAdminTexts(db: Db, section: unknown, update: boolean): Promise<void> {
  const rows = newsAdminTextSeedRows(section);
  const filled = rows.filter((r) => r.md);
  const changed = new Set<string>();
  if (filled.length) {
    const values = sql.join(
      filled.map((r) => sql`(${r.newsId}, ${r.md})`),
      sql`, `,
    );
    const done = await db.execute<{ news_id: string }>(sql`
      insert into ${newsAdminTexts} (news_id, md, updated_by)
      select v.id, v.md, null from (values ${values}) as v(id, md)
        join ${news} n on n.id = v.id and n.updated_by is null
      on conflict (news_id) do ${
        update
          ? sql`update set md = excluded.md, updated_at = now(), updated_by = null
              where ${newsAdminTexts}.md is distinct from excluded.md`
          : sql`nothing`
      }
      returning news_id`);
    for (const r of done) changed.add(r.news_id);
  }
  const empty = rows.filter((r) => !r.md).map((r) => r.newsId);
  if (update && empty.length) {
    const ids = sql.join(
      empty.map((id) => sql`${id}`),
      sql`, `,
    );
    const gone = await db.execute<{ news_id: string }>(sql`
      delete from ${newsAdminTexts} t using ${news} n
      where n.id = t.news_id and n.updated_by is null and t.news_id in (${ids})
      returning t.news_id`);
    for (const r of gone) changed.add(r.news_id);
  }
  if (changed.size) {
    const ids = sql.join(
      [...changed].map((id) => sql`${id}`),
      sql`, `,
    );
    await db.execute(
      sql`update ${news} set version = version + 1, updated_at = now() where id in (${ids})`,
    );
  }
}

export async function seedNews(
  db: Db,
  section: unknown,
  options: SeedOptions,
): Promise<SeedReport> {
  const rows = newsSeedRows(section);
  if (rows.length === 0) return { inserted: 0, updated: 0, unchanged: 0 };
  const before = await db.$count(news);
  const insert = db.insert(news).values(rows);
  const touched = options.update
    ? await insert
        .onConflictDoUpdate({
          target: news.id,
          set: {
            title: sql`excluded.title`,
            type: sql`excluded.type`,
            release: sql`excluded.release`,
            publishDate: sql`excluded.publish_date`,
            short: sql`excluded.short`,
            md: sql`excluded.md`,
            linkKind: sql`excluded.link_kind`,
            linkId: sql`excluded.link_id`,
            pinned: sql`excluded.pinned`,
            showOnLogin: sql`excluded.show_on_login`,
            // «Для кого» — тоже: разбор выпущенных новостей (доработки 16.11.2026, блок 4, пункт 5)
            // переводит новости в «Только режим Админка».
            audience: sql`excluded.audience`,
            modules: sql`excluded.modules`,
            updatedAt: sql`now()`,
            version: sql`${news.version} + 1`,
          },
          setWhere: sql`${news.updatedBy} is null and (${news.title}, ${news.type}, ${news.release}, ${news.publishDate}, ${news.short}, ${news.md}, ${news.linkKind}, ${news.linkId}, ${news.pinned}, ${news.showOnLogin}, ${news.audience}, ${news.modules}) is distinct from (excluded.title, excluded.type, excluded.release, excluded.publish_date, excluded.short, excluded.md, excluded.link_kind, excluded.link_id, excluded.pinned, excluded.show_on_login, excluded.audience, excluded.modules)`,
        })
        .returning({ id: news.id })
    : await insert.onConflictDoNothing().returning({ id: news.id });
  const inserted = (await db.$count(news)) - before;
  await seedNewsAdminTexts(db, section, options.update === true);
  return { inserted, updated: touched.length - inserted, unchanged: rows.length - touched.length };
}
