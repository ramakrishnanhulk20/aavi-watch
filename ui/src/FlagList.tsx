import { Btn, Card, CardTitle, EmptyState } from '@kirocrew/app-sdk/ui';
import { toFlagView, type FlagView } from './flagView';

// Each value is whatever flags.json holds for that source. toFlagView decides
// what shape it is, so a bad record cannot stop the other flags from showing.
export type FlagsById = Record<string, unknown>;

type DropView = Extract<FlagView, { kind: 'drop' }>;

function FieldBody({ view }: { view: Extract<FlagView, { kind: 'field' }> }) {
  return (
    <div>
      <span data-part="since">since {view.since.slice(0, 10)}</span>
      {view.namesChange && view.lists.length === 0 ? <span data-part="no-detail">fields changed, no detail recorded</span> : null}
      {view.lists.map((list) => (
        <section key={list.label} data-label={list.label}>
          <h4>{list.label}</h4>
          <ul>
            {list.names.map((name, i) => (
              <li key={`${name}-${i}`} data-part="name">
                {name}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

// A record written by 0.5.0 has no earlier day. It shows as a plain note.
function Day({ part, day }: { part: string; day: string }) {
  return <span data-part={part}>{day === '' ? 'earlier day not recorded' : day}</span>;
}

function DropBody({ view }: { view: DropView }) {
  return (
    <ul>
      {view.drops.map((drop, i) => (
        <li key={`${drop.count}-${i}`} data-part="drop">
          <span data-part="count">{drop.count}</span>
          {' fell from '}
          <span data-part="before">{String(drop.before)}</span>
          {' on '}
          <Day part="beforeDay" day={drop.beforeDay} />
          {' to '}
          <span data-part="after">{String(drop.after)}</span>
          {' on '}
          <Day part="afterDay" day={drop.afterDay} />
        </li>
      ))}
    </ul>
  );
}

// The id is the source key as the backend returned it. It is used to look up a
// display name and to name the flag to clear.
export function FlagList({
  flags,
  nameOf,
  busyId,
  onClear,
}: {
  flags: FlagsById;
  nameOf: (id: string) => string;
  busyId: string | null;
  onClear: (id: string) => void;
}) {
  const views = Object.keys(flags).map((id) => toFlagView(id, flags[id]));
  return (
    <Card>
      <CardTitle>Flags</CardTitle>
      {views.length === 0 ? (
        <EmptyState title="No flags" description="No source has changed its published fields or dropped a count." />
      ) : (
        <ul>
          {views.map((view) => (
            <li key={view.key} data-kind={view.kind} data-names-change={view.kind === 'field' ? String(view.namesChange) : undefined}>
              <strong data-part="source">{nameOf(view.key)}</strong>
              {view.kind === 'field' ? <FieldBody view={view} /> : null}
              {view.kind === 'drop' ? <DropBody view={view} /> : null}
              {view.kind === 'unrecognized' ? <span data-part="unrecognized">unrecognized flag</span> : null}
              <Btn onClick={() => onClear(view.key)} disabled={busyId === view.key}>
                Clear
              </Btn>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
