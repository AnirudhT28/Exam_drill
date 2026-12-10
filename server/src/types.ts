/** [x0, y0, x1, y1] in fractions of the page, origin top left. */
export type Box = [number, number, number, number];

export type Kind = "choice" | "value" | "expression" | "self_marked";

export type Effort = "low" | "medium";
