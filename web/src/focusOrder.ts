/**
 * Which focus to show while changes to it and reads that carry it are answered in any order. A change is shown at once and stands
 * until it is answered; of the changes stored, the one asked for last stands; and a read is believed only when it was asked for
 * with no change on its way, as the server may have answered it before storing one. `ask` numbers the requests in order.
 */
export function focusOrder() {
  let asked = 0;
  /** Changes on their way, and when the last of them was answered. */
  let out = 0;
  let settled = 0;
  let stored: { at: number; focus: number[] } = { at: 0, focus: [] };
  let wanted: { at: number; focus: number[] } | null = null;
  let newest = 0;
  const ask = () => ++asked;
  return {
    ask,
    focus: () => wanted?.focus ?? stored.focus,
    read(at: number, focus: number[]) {
      if (out === 0 && at > settled && at > stored.at) stored = { at, focus };
    },
    /** A change is about to be asked for. */
    want(focus: number[]): number {
      wanted = { at: ask(), focus };
      newest = wanted.at;
      out += 1;
      return newest;
    },
    /** The change was answered: with the focus as stored, or null when it was not. Returns whether no later one was asked for. */
    done(at: number, focus: number[] | null): boolean {
      out -= 1;
      settled = ask();
      if (focus && at > stored.at) stored = { at, focus };
      if (wanted?.at === at) wanted = null;
      return at === newest;
    },
  };
}
