import type { Attempt } from "../drill/produce.js";
import type { Part } from "../drill/block.js";
import { ANGLES } from "../../test/angleFixture.js";
import { ALLOWANCE, KEPT_BACK } from "./budget.js";
import { leastBudget, type BlockResult, type DiagnosisResult, type MapResult, type Report } from "./realcheck.js";

/* The results of the real-model check as a page for a person. The full record is in results.json beside it. */

const cell = (text: string | null) => (text ?? "").replace(/\s+/g, " ").replace(/\|/g, "\\|").trim() || "–";
const money = (n: number) => `$${n.toFixed(3)}`;
const list = (items: string[]) => (items.length === 0 ? "none" : items.join("; "));

const STATUS: Record<Report["status"], string> = {
  running: "Not finished. This file was written part way, and the run may have been killed", complete: "Ran to the end", stopped: "Stopped early",
  failed: "Failed", refused: "Refused to start",
};

function mapSection({ state, error, comparison }: MapResult): string[] {
  const head = ["## 1. The angle map", ""];
  if (!comparison) return [...head, { "not run": "Not run.", running: "The map was being built when this was written; nothing to compare yet.", stopped: "Stopped before it was finished; nothing to compare.", failed: `The built map was refused: ${error ?? ""}`, done: "" }[state]];
  const { angles, parts, links } = comparison;
  const matched = angles.filter((a) => a.matches !== null).length;
  return [
    ...head,
    `- Angles built: ${angles.length}, of which ${matched} match one of the ${ANGLES.length} hand-written ones.`,
    `- Reference parts put on the matching angle: ${parts.same} of ${parts.of}.`,
    `- Hand-written prerequisite links found: ${links.found} of ${links.found + links.missing.length}. Missing: ${list(links.missing)}. Extra: ${list(links.extra)}.`,
    "", "| Question type | Built angle | Description | Parts | Hand-written angle |", "| --- | --- | --- | --- | --- |",
    ...angles.map((a) => `| ${cell(a.type)} | ${cell(a.name)} | ${cell(a.description)} | ${a.parts} | ${cell(a.matches)} |`),
  ];
}

function diagnosisSection(cases: DiagnosisResult[]): string[] {
  const run = cases.filter((c) => c.outcome === "match" || c.outcome === "different" || c.outcome === "no result");
  const named = run.filter((c) => c.prerequisiteNamed !== null);
  return [
    "## 2. Why a part was missed", "",
    `- Causes that match: ${run.filter((c) => c.outcome === "match").length} of ${run.length} cases run (${cases.length} written).`,
    `- No usable result: ${run.filter((c) => c.outcome === "no result").length}.`,
    `- Missing earlier angle named, where the cause matched: ${named.filter((c) => c.prerequisiteNamed).length} of ${named.length}.`,
    "", "| Case | Part | Student's answer | What they typed | Cause by hand | Cause given | Confident | Mistake, or what went wrong | Result |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...cases.map((c) => `| ${c.id} | ${c.question} (${c.part}) | ${cell(c.answer)} | ${cell(c.line)} | ${c.cause} | ${cell(c.got)} | ${c.confident === null ? "–" : c.confident ? "yes" : "no"} | ${cell(c.description ?? c.problem)} | ${c.outcome}${c.prerequisiteNamed === false ? ", other angle" : ""} |`),
  ];
}

function partLines(part: Part): string[] {
  const key = part.kind === "choice" ? part.choices[part.correct]! : part.kind === "value" ? `${part.answer}${part.unit ? ` ${part.unit}` : ""}` : part.answer;
  return [
    "", `**(${part.label})** ${part.prompt}`, "",
    ...(part.kind === "choice" ? [...part.choices.map((c, i) => `${i + 1}. ${c}${i === part.correct ? " (key)" : ` (mistake: ${part.mistakes[i]})`}`), ""] : []),
    `Answer: ${key}`, "", "Steps:", "", ...part.steps.map((s) => `- ${s}`),
  ];
}

function attemptLines(a: Attempt, i: number): string[] {
  return [
    "", `#### Try ${i + 1}: ${a.outcome}`, "", ...a.reasons.map((r) => `- ${r}`),
    ...(a.block ? ["", a.block.setup, ...a.block.parts.flatMap(partLines)] : []),
  ];
}

function judgeLines(b: BlockResult): string[] {
  if (!b.judge) return b.state === "served" ? ["Blind judge: no answer on record."] : [];
  const { options, picked, reason, pickedFrom, matched, problem } = b.judge;
  const which = matched ? "the logged mistake" : `not the logged mistake${pickedFrom === "same angle" ? " but the other one of the same angle" : pickedFrom === "another angle" ? " but one of another angle" : ""}`;
  return [
    `Blind judge: ${matched === null ? `no usable answer (${problem})` : `picked ${picked === null ? "none of them" : `"${picked}"`}, which is ${which}`}.`,
    ...(reason ? [`Its reason: ${reason}`] : []), `It was offered: ${options.map((o) => `${o.option}. ${o.mistake}`).join("; ")}.`,
  ];
}

function blockSection(blocks: BlockResult[]): string[] {
  const served = blocks.filter((b) => b.state === "served");
  const from = (where: NonNullable<BlockResult["judge"]>["pickedFrom"]) => blocks.filter((b) => b.judge?.pickedFrom === where).length;
  return [
    "## 3. A question for each purpose", "",
    `- Written and passed by the checks and the separate solver: ${served.length} of ${blocks.length}.`,
    `- The blind judge picked the logged mistake for ${blocks.filter((b) => b.judge?.matched).length} of ${blocks.length}${served.length < blocks.length ? `, and ${served.length} could be judged` : ""}.`,
    `- Wrong picks: ${from("same angle")} the other mistake of the same angle, ${from("another angle")} a mistake of another angle, ${from("none")} none of the four.`,
    "- What to hold that against: picking blindly is right 1 in 4. Two of the four choices are on the question's own angle, so a judge that can tell only the angle, and not the mistake, is right 1 in 2.",
    "- Whatever the score, it does not show that a question targets the logged mistake rather than its angle. Read the questions below to judge that.",
    ...blocks.flatMap((b) => [
      "", `### ${b.purpose}: ${b.state}`, "", `Angle: ${b.angle}. Logged mistake (${b.cause}): ${b.mistake}.`, "", ...judgeLines(b).flatMap((l) => [l, ""]), ...b.attempts.flatMap(attemptLines),
    ]),
  ];
}

/** What to do about the money before another run is thought of, or null for a run that ended by itself or never began. */
export function restartNote({ status, spend, attemptsPerRequest }: Report): string | null {
  if (status === "complete" || status === "refused") return null;
  const left = Math.max(0, Math.floor((ALLOWANCE - spend.atMost) * 100 + 1e-6) / 100);
  const least = leastBudget(attemptsPerRequest);
  return `This is only part of the check. Before considering another run, take the most this one can have cost, ${money(spend.atMost)}, off the $${ALLOWANCE.toFixed(2)} allowed in all, and whatever earlier runs cost: at most $${left.toFixed(2)} is left.`
    + (left < least ? ` A run needs at least $${least.toFixed(2)}, so another would not start on that.` : "")
    + " Nothing resumes by itself: another run begins again and pays for everything a second time.";
}

export function markdownOf(report: Report): string {
  const { spend, ledger } = report;
  const pending = ledger.filter((r) => r.state === "pending");
  const unknown = ledger.filter((r) => r.state === "unknown");
  const note = restartNote(report);
  const steps = [...new Set(ledger.map((r) => r.step))];
  return [
    "# Real-model check", "",
    `${STATUS[report.status]}${report.stopReason ? `: ${report.stopReason}` : ""}.`, "",
    `- Started ${report.startedAt}, ended ${report.finishedAt ?? "–"}. Model: ${list([...new Set(ledger.map((r) => r.model))])}.`,
    `- Requests sent: ${spend.requests - pending.length}${pending.length > 0 ? ", and one more in flight" : ""}. Charged by the replies' own token counts: ${money(spend.known)}. The most it can have cost: ${money(spend.atMost)} of the ${money(report.budget)} budget.`,
    ...pending.map((r) => `- The ${r.step} request was in flight when this was written: it may or may not have been sent or charged. Its worst, ${money(r.reserved)}, is in the most the run can have cost.`),
    ...unknown.map((r) => `- The ${r.step} request was sent and its charge is not known. Its worst, ${money(r.reserved)}, is in the most the run can have cost.`),
    `- $${KEPT_BACK} of the budget is kept back from everything but the judge, so the rest of the check ends before the budget does.`,
    ...(note === null ? [] : ["", `**${note}**`]),
    "", ...mapSection(report.map), "", ...diagnosisSection(report.diagnosis), "", ...blockSection(report.blocks),
    "", "## Spend by step", "", "| Step | Requests | Input tokens | Output tokens | Dollars charged | Booked at worst, charge not known |", "| --- | --- | --- | --- | --- | --- |",
    ...steps.map((s) => {
      const rows = ledger.filter((r) => r.step === s);
      const sum = (of: (r: (typeof rows)[number]) => number | null) => rows.reduce((n, r) => n + (of(r) ?? 0), 0);
      return `| ${s} | ${rows.length} | ${sum((r) => r.tokensIn)} | ${sum((r) => r.tokensOut)} | ${money(sum((r) => r.dollars))} | ${money(sum((r) => (r.dollars === null ? r.reserved : 0)))} |`;
    }),
    "", "## How this was measured, and what it does not show", "",
    "- The course, its papers and the students are made up. Every request used the app's own code; output was capped lower than in the app for the map and the solver.",
    "- A built angle matches a hand-written one when they share the most reference parts. A link through a third angle counts as missing or extra, though it may be as good.",
    "- Causes are compared with one person's reading of 20 cases, one request each. A few cases more or less right mean nothing by themselves.",
    "- The blind judge is the same model as the writer, in a separate request, with four mistakes to choose from, two of them on the question's angle: a blind guess is right 1 in 4, and one that knows only the angle 1 in 2. It saw neither the purpose, the logged mistake as such, nor the key.",
    "- It does not show how the model reads real students or real papers, or whether any of this helps anyone learn.",
    "",
  ].join("\n");
}
