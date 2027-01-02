import { ApiError, SHELL_READS, ShellReads, type ShellReadKey } from '@buhuchet/shared';

/**
 * Чтения оболочки одним запросом (docs/decisions.md п. О-129): экран открылся — числа вкладок, колокольчик и
 * новости просят разные части программы в один и тот же миг, и каждый запрос отдельно мог запускать
 * новую копию сервера. Такие запросы собираются за один шаг браузера в `GET /api/reads`; каждый, кто
 * просил, получает свой ответ, будто запрос был отдельным. Один запрос уходит как обычно. Общий
 * запрос не удался (ошибка или старая версия сервера) — каждый повторяется сам; нет входа или доступ закрыт —
 * каждый получает этот же отказ.
 */
type Wait = {
  key: ShellReadKey;
  alone: () => Promise<Response>;
  done: (r: Promise<Response>) => void;
};

const KEYS = new Map<string, ShellReadKey>(
  Object.entries(SHELL_READS).map(([key, path]) => [path, key as ShellReadKey]),
);

/** Ключ чтения оболочки или null — запрос уходит отдельно (не GET, с параметрами, другой метод). */
export function shellReadKey(method: string, url: URL, origin: string): ShellReadKey | null {
  if (method !== 'GET' || url.search || url.origin !== origin) return null;
  return KEYS.get(url.pathname) ?? null;
}

export function createShellReads(send: (path: string) => Promise<Response>) {
  let queue: Wait[] = [];

  async function flush() {
    const waits = queue;
    queue = [];
    if (waits.length === 1) return waits[0]!.done(waits[0]!.alone());
    const keys = [...new Set(waits.map((w) => w.key))];
    const got = send(`/api/reads?of=${keys.join(',')}`).then(async (res) => {
      // Сеанса нет или сервер его только что закрыл (`sub_closed`, блокировка): повтор получил бы уже 401 без
      // причины, и вкладка не ушла бы на страницу входа (`leaveIfClosed`). Каждому — тот же ответ. Владельцу
      // закрытой организации часть методов открыта: его запросы повторяются.
      if (res.status === 401 || res.status === 403) {
        const refusal: unknown = await res.json().catch(() => null);
        const code = ApiError.safeParse(refusal).data?.error.code;
        if (code !== 'sub_closed_owner') return { refusal, status: res.status, until: res };
        return null;
      }
      if (!res.ok) return null;
      const parsed = ShellReads.safeParse(await res.json().catch(() => null));
      return parsed.success ? { items: parsed.data.items, until: res } : null;
    });
    for (const w of waits) {
      w.done(
        got.then((all) => {
          const item = !all
            ? null
            : 'refusal' in all
              ? { status: all.status, body: all.refusal }
              : all.items[w.key];
          if (!all || !item) return w.alone();
          const headers = new Headers({ 'content-type': 'application/json' });
          const until = all.until.headers.get('x-maintenance');
          if (until) headers.set('x-maintenance', until);
          return new Response(JSON.stringify(item.body), { status: item.status, headers });
        }),
      );
    }
  }

  return (key: ShellReadKey, alone: () => Promise<Response>): Promise<Response> =>
    new Promise((resolve) => {
      queue.push({ key, alone, done: resolve });
      if (queue.length === 1) setTimeout(() => void flush(), 0);
    });
}
