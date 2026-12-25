import { Icon } from '@buhuchet/ui';

/** «ИИ сможет» и «ИИ не сможет» двумя блоками (прототип v221 `.ai-two`); на телефоне — друг под другом. */
export function AiCan({ can, cannot }: { can: AiCanList; cannot: AiCanList }) {
  return (
    <div className="grid gap-2.5 md:grid-cols-2">
      {[can, cannot].map((list, i) => (
        <section key={list.title} className="rounded-xl border border-line px-3.5 py-3">
          <h3 className="m-0 mb-2 flex items-center gap-1.5 text-[13.5px] font-semibold">
            <Icon name={i === 0 ? 'check' : 'ban'} size="sm" />
            {list.title}
          </h3>
          <ul className="m-0 flex list-disc flex-col gap-[5px] pl-[17px] text-[13px] leading-[1.45]">
            {list.items.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export interface AiCanList {
  title: string;
  items: readonly string[];
}
