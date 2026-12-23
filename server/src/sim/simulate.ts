import { writeFileSync } from "node:fs";
import { PROTOCOL } from "./protocol.js";
import { markdownOf, REPORT_JSON, REPORT_MD, serialize, simulate } from "./report.js";

/** `npm run simulate`: runs the whole protocol twice, checks that both give the same bytes, and writes the report. */
const report = simulate(PROTOCOL);
const json = serialize(report);
if (serialize(simulate(PROTOCOL)) !== json) throw new Error("two runs with the same seed gave different reports; nothing was written");
writeFileSync(REPORT_JSON, json);
writeFileSync(REPORT_MD, markdownOf(report));
for (const m of report.marks) console.log(`${m.pass ? "pass" : "FAIL"}  ${m.id.padEnd(2)}  ${m.case}: ${m.count}/${m.of}, needed ${m.needed}`);
console.log(`the second run gave the same bytes\nwrote ${REPORT_JSON}\nwrote ${REPORT_MD}`);
