import { Btn, Card, CardTitle, EmptyState } from '@kirocrew/app-sdk/ui';

export interface FlagRecord {
  since: string;
  added: string[];
  removed: string[];
  changedTypes: string[];
}

export type FlagsById = Record<string, FlagRecord>;

function names(label: string, list: string[]): string {
  return list.length > 0 ? `${label}: ${list.join(', ')}. ` : '';
}

// The id is the source key as the backend returned it. It is used to look up a
// display name and to name the flag to clear, never shown as a label.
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
  const ids = Object.keys(flags);
  return (
    <Card>
      <CardTitle>Field changes</CardTitle>
      {ids.length === 0 ? (
        <EmptyState title="No field changes" description="No source has changed its published fields." />
      ) : (
        <ul>
          {ids.map((id) => {
            const { since, added, removed, changedTypes } = flags[id] as FlagRecord;
            return (
              <li key={id}>
                <strong>{nameOf(id)}</strong> since {since.slice(0, 10)}. {names('Added', added)}
                {names('Removed', removed)}
                {names('Type changed', changedTypes)}
                <Btn onClick={() => onClear(id)} disabled={busyId === id}>
                  Clear
                </Btn>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
