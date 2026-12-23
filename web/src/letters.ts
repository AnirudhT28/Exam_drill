/** "(a)" for a part labelled "a" or "(a)". */
export const letter = (label: string) => `(${label.replace(/^\((.*)\)$/, "$1")})`;

/** "(a)", "(a) and (b)", "(a), (b) and (c)". */
export function letters(labels: string[]): string {
  const shown = labels.map(letter);
  return shown.length <= 1 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}
