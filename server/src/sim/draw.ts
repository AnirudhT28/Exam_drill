/**
 * A number from 0 up to 1 that depends only on the seed and the keys. Nothing is used up by asking, so one strategy taking
 * more draws than another changes nothing for either.
 */
export function draw(seed: number, ...keys: Array<string | number>): number {
  let h = 2166136261;
  for (const c of `${seed}|${keys.join("|")}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}

export const drawOne = <T>(from: readonly T[], at: number): T => from[Math.floor(at * from.length)]!;
