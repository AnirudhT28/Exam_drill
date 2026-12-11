import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { httpApi } from "./api";
import { App } from "./App";
import "./tokens.css";
import "./app.css";

async function start() {
  // The demo fixture mode shows the design brief's made-up sample block with no server; only with ?demo in the URL.
  const demo = new URLSearchParams(location.search).get("demo");
  const api = demo === null ? httpApi : (await import("./demo")).demoApi(demo);
  createRoot(document.getElementById("root")!).render(<StrictMode><App api={api} /></StrictMode>);
}

void start();
