import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { httpApi, type Api, type Course } from "./api";
import { Bar, Drill } from "./Drill";
import { Figures } from "./Figures";
import "./tokens.css";
import "./app.css";

type View = "drill" | "figures";
const viewOfHash = (): View => (location.hash === "#figures" ? "figures" : "drill");

function CoursePicker({ courses, onPick }: { courses: Course[]; onPick: (c: Course) => void }) {
  return (
    <main className="picker">
      <h1>Choose a course</h1>
      <ul>
        {courses.map((c) => (
          <li key={c.id}>
            <button type="button" className="pick" onClick={() => onPick(c)}>
              <strong>{c.name}</strong>
              <span>{c.topics} topics, {c.questions} past-paper questions</span>
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}

function Message({ title, children }: { title: string; children: string }) {
  return (
    <main className="picker" role="alert">
      <h1>{title}</h1>
      <p>{children}</p>
    </main>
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

  if (failed) return <Message title="The drill server did not answer">Start it with npm start, then reload this page.</Message>;
  if (courses === null) return <p className="loading">Loading.</p>;
  if (courses.length === 0) return <Message title="No course yet">Add past papers with npm run ingest, then reload this page.</Message>;
  const course = picked ?? (courses.length === 1 ? courses[0]! : null);
  if (course === null) return <CoursePicker courses={courses} onPick={setPicked} />;

  const nav = (
    <>
      {courses.length > 1 && <button type="button" className="quietlink" onClick={() => setPicked(null)}>Change course</button>}
      {view === "drill" ? <a className="quietlink" href="#figures">Figures</a> : <a className="quietlink" href="#">Back to the drill</a>}
    </>
  );
  if (view === "figures") {
    return (
      <section className="app" aria-label="Figures">
        <Bar course={course}>{nav}</Bar>
        <Figures api={api} course={course} />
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
