import { useState, type ReactNode } from "react";
import type { CourseMap, MapTopic } from "./api";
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

/** "Drilling all topics", "Drilling 1 topic", "Drilling 3 topics". */
export const drilling = (count: number) => (count === 0 ? "Drilling all topics" : `Drilling ${count} topic${count === 1 ? "" : "s"}`);

const angles = ({ mastered, total }: NonNullable<MapTopic["mastery"]>) => `${mastered} of ${total} angle${total === 1 ? "" : "s"}`;

/** The topic's id added to or taken from the focus, in topic id order. */
export const toggled = (focus: number[], topicId: number, on: boolean) =>
  (on ? [...new Set([...focus, topicId])] : focus.filter((id) => id !== topicId)).sort((a, b) => a - b);

/** How many topics are being drilled, with Clear when the student chose some, and a note when a change was not saved. */
export function FocusLine({ focus, onFocus, problem }: { focus: number[]; onFocus: (topicIds: number[]) => void; problem: string | null }) {
  return (
    <>
      <p className="focusline">
        <span>{drilling(focus.length)}</span>
        {focus.length > 0 && <button type="button" className="quietlink" onClick={() => onFocus([])}>Clear</button>}
      </p>
      {problem && <p className="problem" role="alert">{problem}</p>}
    </>
  );
}

/** A topic's focus checkbox; its name says which topic it is for. */
export function FocusBox({ topic, focus, onFocus, children }: {
  topic: { topicId: number; name: string }; focus: number[]; onFocus: (topicIds: number[]) => void; children: ReactNode;
}) {
  return (
    <label className="focusbox">
      <input
        type="checkbox" aria-label={`Focus on ${topic.name}`} checked={focus.includes(topic.topicId)}
        onChange={(e) => onFocus(toggled(focus, topic.topicId, e.currentTarget.checked))}
      />
      {children}
    </label>
  );
}

/**
 * Every topic with its level, its angles mastered when the course has an angle map, and its exam share, and a checkbox
 * to drill only the ticked topics. Beside the question on a laptop; on a phone one line for the current topic and the
 * focus, with a button that shows the whole table.
 */
export function SkillMap({ map, failed, current, currentNote, onFocus, focusProblem }: {
  /** `failed` says the last read of the map did not work; it matters only while there is no map to show. */
  map: CourseMap | null; failed: boolean; current: string | null; currentNote: string; onFocus: (topicIds: number[]) => void; focusProblem: string | null;
}) {
  const [open, setOpen] = useState(remembered);
  const here = map?.topics.find((t) => t.name === current) ?? null;
  const hasAngles = map?.topics.some((t) => t.mastery) ?? false;
  const toggle = () => {
    setOpen(!open);
    remember(!open);
  };
  return (
    <aside className="map" aria-label="Skill map">
      <div className="mapline">
        <span>
          {here ? `${here.name}: level ${here.level} of ${MAX_LEVEL}${here.mastery ? `, ${angles(here.mastery)} mastered` : ""}` : "Skill map"}
          {map && map.focus.length > 0 && <span className="quiet">. {drilling(map.focus.length)}</span>}
        </span>
        <button type="button" className="quietlink" aria-expanded={open} aria-controls="skill-table" onClick={toggle}>
          {open ? "Hide" : "Show all"}
        </button>
      </div>
      <div id="skill-table" className={open ? "maptable open" : "maptable"}>
        <h2>Skill map</h2>
        <p className="note">Your level in each topic, 0 to {MAX_LEVEL}{hasAngles && ", the angles you have mastered in it"}, and its share of the exam. Tick topics to drill only those.</p>
        {map && <FocusLine focus={map.focus} onFocus={onFocus} problem={focusProblem} />}
        {map === null ? (
          <p className="note">{failed ? "The topics could not be loaded. Reload the page to try again." : "Loading the topics…"}</p>
        ) : (
          <table>
            <thead>
              <tr><th scope="col">Topic</th><th scope="col">Level</th><th scope="col" className="n">Share</th></tr>
            </thead>
            <tbody>
              {map.topics.map((t) => (
                <tr key={t.topicId} className={t.name === current ? "here" : undefined}>
                  <td>
                    <FocusBox topic={t} focus={map.focus} onFocus={onFocus}>
                      <span>{t.name}{t.name === current && <span className="sr"> ({currentNote})</span>}</span>
                    </FocusBox>
                  </td>
                  <td className="lv">
                    <span className="bars" aria-hidden="true">
                      {Array.from({ length: MAX_LEVEL }, (_, i) => <i key={i} className={i < t.level ? "on" : undefined} />)}
                    </span>
                    {t.level}
                    {t.mastery && <span className="angles">{angles(t.mastery)}<span className="sr"> mastered</span></span>}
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
