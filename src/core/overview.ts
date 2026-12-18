import type { Session } from './state'

// Compares names as words: ignoring case, and numbers by value, so `web2` comes before `web10`.
const nameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

// The Overview's order: named Sessions by name, then Unnamed Sessions by label number.
export function compareInOverviewOrder (a: Session, b: Session) {
  if ((a.name === undefined) !== (b.name === undefined)) return a.name === undefined ? 1 : -1
  if (a.name !== undefined) return nameCollator.compare(a.name, b.name!)
  return a.labelNumber! - b.labelNumber!
}

// One row of the Overview: an Open Session's heading, at level 0, labelled as the Session is elsewhere, or one of its
// Tabs under it, at level 1, titled as in the Tab bar. `hiddenTab` marks a Hidden Tab's row, and `thinking` the row of a
// Tab that is Thinking.
export interface OverviewRow {
  label: string;
  level: 0 | 1;
  hiddenTab?: true;
  thinking?: true;
}
