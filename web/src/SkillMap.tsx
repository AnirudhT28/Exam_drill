import { useState } from "react";
import type { CourseMap } from "./api";
import { money } from "./SpendLimit";

const MAX_LEVEL = 5;
const OPEN_KEY = "skill-map-open";

function remembered(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

function remember(open: boolean): void {
  try {
    localStorage.setItem(OPEN_KEY, open ? "1" : "0");
  } catch {
    // Not remembered; the map still opens and closes.
  }
}

export const percent = (share: number) => `${Math.round(share * 100)}%`;

/**
 * Every topic with its level and exam share. Beside the question on a laptop; on a phone one line for the current topic
 * with a button that shows the whole table.
 */
export function SkillMap({ map, current, currentNote }: { map: CourseMap | null; current: string | null; currentNote: string }) {
  const [open, setOpen] = useState(remembered);
  const here = map?.topics.find((t) => t.name === current) ?? null;
  const toggle = () => {
    setOpen(!open);
    remember(!open);
  };
  return (
    <aside className="map" aria-label="Skill map">
      <div className="mapline">
        <span>{here ? `${here.name}: level ${here.level} of ${MAX_LEVEL}` : "Skill map"}</span>
        <button type="button" className="quietlink" aria-expanded={open} aria-controls="skill-table" onClick={toggle}>
          {open ? "Hide" : "Show all"}
        </button>
      </div>
      <div id="skill-table" className={open ? "maptable open" : "maptable"}>
        <h2>Skill map</h2>
        <p className="note">Your level in each topic, 0 to {MAX_LEVEL}, and its share of the exam.</p>
        {map === null ? (
          <p className="note">Loading the topics…</p>
        ) : (
          <table>
            <thead>
              <tr><th scope="col">Topic</th><th scope="col">Level</th><th scope="col" className="n">Share</th></tr>
            </thead>
            <tbody>
              {map.topics.map((t) => (
                <tr key={t.topicId} className={t.name === current ? "here" : undefined}>
                  <td>{t.name}{t.name === current && <span className="sr"> ({currentNote})</span>}</td>
                  <td className="lv">
                    <span className="bars" aria-hidden="true">
                      {Array.from({ length: MAX_LEVEL }, (_, i) => <i key={i} className={i < t.level ? "on" : undefined} />)}
                    </span>
                    {t.level}
                  </td>
                  <td className="n">{percent(t.share)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {map && <p className="spendline">Spent {money(map.spentThisMonth)} of {money(map.ceiling)} this month</p>}
      </div>
    </aside>
  );
}
