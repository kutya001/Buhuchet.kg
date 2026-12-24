-- Версия 217 (решение заказчика 24.12.2026, docs/deviations.md п. О-232). Данные меняются только там, где
-- прежняя новость v217 («субтитры видео») уже вышла (тестовый стенд); в новой базе и на рабочем сайте её нет.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
-- Видео и переключатель субтитров — одна новость v216, v217 теперь об инструкциях: прочитанное и строки
-- колокольчика по обеим сбрасываются один раз (прототип, перенос one216). Новость, правленная в Админке, — нет.
WITH moved AS (
  SELECT id FROM public.news
  WHERE id IN ('v216', 'v217') AND updated_by IS NULL AND EXISTS (
    SELECT 1 FROM public.news
    WHERE id = 'v217' AND updated_by IS NULL AND title = 'Версия 217: субтитры видео по переключателю'
  )
), reads AS (
  DELETE FROM public.news_reads WHERE news_id IN (SELECT id FROM moved)
), bell AS (
  DELETE FROM public.bell_notifications
  WHERE event = 'news' AND target_kind = 'news' AND target_id IN (SELECT id FROM moved)
)
-- Название и кратко — сразу: колокольчик берёт их, как только человек зайдёт; полный текст — наполнение.
UPDATE public.news n SET title = v.title, short = v.short, updated_at = now(), version = n.version + 1
FROM (VALUES
  ('v216', 'Версия 216: видео с разделами и субтитрами', 'Рядом с видео — разделы с временем и пояснениями, субтитры включаются переключателем'),
  ('v217', 'Версия 217: инструкции приведены в порядок', 'Статьи, уроки и подсказки описывают программу такой, какая она сейчас; девять новых уроков')
) AS v(id, title, short)
WHERE n.id = v.id AND n.id IN (SELECT id FROM moved);--> statement-breakpoint
-- Пояснения к видео: первый шаг трёх разделов — что должен включить владелец. Раздел, правленный в
-- Админке, не меняется.
WITH added(id, title, was, step) AS (VALUES
  ('vd-dm', 'Ссылка с кодом', '["Откройте «Витрина» → «Ссылки» и нажмите «Добавить».", "Напишите, для кого ссылка, выберите срок.", "Нажмите «Создать ссылку»."]'::jsonb, 'Владелец один раз включает «Дашборды по ссылке» в «Организация» → «Настройки»: без этого ссылка не создастся.'),
  ('vd-dm', 'Excel, Google Таблицы и Power BI', '["Откройте «База знаний» и найдите статью «Модуль «Витрина данных»».", "Выпустите токен в «Витрина» → «API Токены».", "Вставьте его в свою программу по инструкции."]'::jsonb, 'Владелец один раз включает «Внешний доступ по API» в «Организация» → «Настройки».'),
  ('vd-site', 'Где находится сайт', '["Откройте «Организация» в меню слева.", "Перейдите на вкладку «Сайт».", "Нажмите на любой блок страницы, справа появятся его настройки."]'::jsonb, 'Если вкладки «Сайт» нет, включите «Сайт организации» в «Организация» → «Учётная политика».')
), fixed AS (
  SELECT v.id, jsonb_agg(
    CASE WHEN a.step IS NULL THEN c.item
      ELSE jsonb_set(c.item, '{steps}', to_jsonb(a.step) || (c.item -> 'steps')) END
    ORDER BY c.n) AS chapters
  FROM public.videos v
  CROSS JOIN LATERAL jsonb_array_elements(v.chapters) WITH ORDINALITY AS c(item, n)
  LEFT JOIN added a ON a.id = v.id AND a.title = c.item ->> 'title' AND a.was = c.item -> 'steps'
  WHERE v.id IN ('vd-dm', 'vd-site')
  GROUP BY v.id
  HAVING bool_or(a.step IS NOT NULL)
)
UPDATE public.videos v SET chapters = f.chapters, version = v.version + 1, updated_at = now()
FROM fixed f WHERE f.id = v.id;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
