/** Код и название нового значения из ответа «Добавить» (для ссылки «Запись» у запроса «Добавлено»). */
export function savedValue(
  data: unknown,
  onSaved: (saved: { code: string; name: string }) => void,
): void {
  if (!data || typeof data !== 'object') return;
  const { code, name } = data as { code?: unknown; name?: unknown };
  if (typeof code === 'string' && code)
    onSaved({ code, name: typeof name === 'string' ? name : code });
}
