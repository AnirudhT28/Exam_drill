import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import type { Api, Course } from "./api";
import { Bar, Drill } from "./Drill";
import type { Entered } from "./Feedback";

const Figures = lazy(() => import("./Figures").then((m) => ({ default: m.Figures })));
const Questions = lazy(() => import("./Questions").then((m) => ({ default: m.Questions })));

type View = "drill" | "figures" | "questions";
const viewOfHash = (): View => (location.hash.startsWith("#figures") ? "figures" : location.hash.startsWith("#questions") ? "questions" : "drill");

/** A whole-page view with one heading, which takes focus when the view appears. */
export function Page({ title, children }: { title: string; children?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = `${title}: exam drill`;
    heading.current?.focus({ preventScroll: true });
  }, [title]);
  return (
    <main className="picker">
      <h1 ref={heading} tabIndex={-1}>{title}</h1>
      {children}
    </main>
  );
}

function CoursePicker({ courses, onPick }: { courses: Course[]; onPick: (c: Course) => void }) {
  return (
    <Page title="Choose a course">
      <ul role="list">
        {courses.map((c) => (
          <li key={c.id}>
            <button type="button" className="pick" onClick={() => onPick(c)}>
              <strong>{c.name}</strong>
              <span>{c.topics} topics, {c.questions} past-paper questions</span>
            </button>
          </li>
        ))}
      </ul>
    </Page>
  );
}

export function App({ api }: { api: Api }) {
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<Course | null>(null);
  const [view, setView] = useState<View>(viewOfHash);
  /** Said on the drill screen once, after the student asked for a question while answering another. */
  const [notice, setNotice] = useState<string | null>(null);
  /** Typed answers by question id, in memory only: they survive a visit to Questions or Figures and back. */
  const drafts = useRef(new Map<number, Entered>());
  /** Typed, unsent chat messages by question id, kept the same way. */
  const chatDrafts = useRef(new Map<number, string>());

  useEffect(() => {
    api.courses().then(setCourses, () => setFailed(true));
    const onHash = () => {
      const next = viewOfHash();
      setView(next);
      if (next !== "drill") setNotice(null);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [api]);

  if (failed) {
    return (
      <Page title="The drill server did not answer">
        <p role="alert">Start it with <code translate="no">npm start</code>, then reload this page.</p>
      </Page>
    );
  }
  if (courses === null) return <Page title="Loading…" />;
  if (courses.length === 0) {
    return (
      <Page title="No course yet">
        <p>Add past papers with <code translate="no">npm run ingest</code>, then reload this page.</p>
      </Page>
    );
  }
  const course = picked ?? (courses.length === 1 ? courses[0]! : null);
  if (course === null) return <CoursePicker courses={courses} onPick={setPicked} />;

  const nav = (
    <>
      {courses.length > 1 && <button type="button" className="quietlink" onClick={() => setPicked(null)}>Change course</button>}
      {view !== "drill" && <a className="quietlink" href="#drill">Back to the drill</a>}
      {view !== "questions" && <a className="quietlink" href="#questions">Questions</a>}
      {view !== "figures" && <a className="quietlink" href="#figures">Figures</a>}
    </>
  );
  /** A question was opened or asked for in the list: the drill screen shows it, or the wait for it. */
  const toDrill = (said: string | null) => {
    setNotice(said);
    location.hash = "#drill";
  };
  if (view === "figures" || view === "questions") {
    const name = view === "figures" ? "Figures" : "Questions";
    return (
      <section className="app" aria-label={name}>
        <Bar course={course} skipTo={`${view}-list`} skipLabel={view}>{nav}</Bar>
        <Suspense fallback={<main className="paper"><p className="quiet">Loading the {view}…</p></main>}>
          {view === "figures" ? <Figures api={api} course={course} /> : <Questions api={api} course={course} onDrill={toDrill} chatDrafts={chatDrafts.current} />}
        </Suspense>
      </section>
    );
  }
  return <Drill key={course.id} api={api} course={course} nav={nav} notice={notice} drafts={drafts.current} chatDrafts={chatDrafts.current} />;
}
