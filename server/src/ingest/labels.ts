/** A part label without surrounding space, a leading word "Part", or a trailing colon or full stop. */
export const normalLabel = (label: string): string =>
  label.trim().replace(/^part(?![a-z])\s*/i, "").replace(/[:.]\s*$/, "").trim();

/** A question ref normalised like a label, and also without a leading "Q" or "Question". */
export const normalRef = (ref: string): string => normalLabel(ref.trim().replace(/^(question|q)(?![a-z])\.?\s*/i, ""));
