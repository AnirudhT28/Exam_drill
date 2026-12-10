import { lazy, StrictMode, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { httpApi, type Api, type Course } from "./api";
import { Bar, Drill } from "./Drill";
import "./tokens.css";
import "./app.css";

const Figures = lazy(() => import("./Figures").then((m) => ({ default: m.Figures })));

type View = "drill" | "figures";
const viewOfHash = (): View => (location.hash.startsWith("#figures") ? "figures" : "drill");

/** A whole-page view with one heading, which takes focus when the view appears. */
function Page({ title, children }: { title: string; children?: ReactNode }) {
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

function App({ api }: { api: Api }) {
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<Course | null>(null);
  const [view, setView] = useState<View>(viewOfHash);

  useEffect(() => {
    api.courses().then(setCourses, () => setFailed(true));
    const onHash = () => setView(viewOfHash());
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
      {view === "drill" ? <a className="quietlink" href="#figures">Figures</a> : <a className="quietlink" href="#drill">Back to the drill</a>}
    </>
  );
  if (view === "figures") {
    return (
      <section className="app" aria-label="Figures">
        <Bar course={course} skipTo="figures-list">{nav}</Bar>
        <Suspense fallback={<main className="paper"><p className="quiet">Loading the figures…</p></main>}>
          <Figures api={api} course={course} />
        </Suspense>
      </section>
    );
  }
  return <Drill key={course.id} api={api} course={course} nav={nav} />;
}

async function start() {
  // The demo fixture mode shows the design brief's made-up sample block with no server; only with ?demo in the URL.
  const demo = new URLSearchParams(location.search).get("demo");
  const api = demo === null ? httpApi : (await import("./demo")).demoApi(demo);
  createRoot(document.getElementById("root")!).render(<StrictMode><App api={api} /></StrictMode>);
}

void start();
