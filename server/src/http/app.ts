import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { Hono, type Context } from "hono";
import type { Db } from "../db/open.js";
import {
  courseById, courseSummaries, figureFile, figuresForReview, focusOf, getSetting, levelsOf, setFigureExcluded, spentThisMonth,
} from "../db/records.js";
import { CHAT_MAX_MESSAGE } from "../drill/chat.js";
import { LINE_MAX } from "../drill/diagnose.js";
import { topicMastery } from "../drill/evidence.js";
import type { Answer } from "../drill/grade.js";
import { progressOf } from "../drill/progress.js";
import { makeSession, NO_FOCUSED_TOPIC, type NextResult } from "../drill/session.js";
import { LIKELY_EACH, SET_MAX, type Sets } from "../drill/sets.js";
import { isCeiling, OverCeiling, setCeiling, type Ask } from "../llm/ask.js";

export type AppOptions = {
  webDir?: string; log?: (line: string) => void; now?: () => Date;
  /** The port the server listens on; when absent, any port is accepted on the local host names. */
  port?: number;
  /** Figure images are served only from inside this folder; when absent the check is skipped. */
  dataDir?: string;
  /** Prepares sets of questions at half price; when absent the set routes answer 404. */
  sets?: Sets;
};

const LOCAL_NAMES = new Set(["127.0.0.1", "localhost"]);

/** Whether `host` (a Host header value) names this machine on the server's port. */
function isLocalHost(host: string | undefined, port: number | undefined): boolean {
  if (host === undefined) return false;
  let url: URL;
  try {
    url = new URL(`http://${host}`);
  } catch {
    return false;
  }
  if (url.username !== "" || url.password !== "" || url.pathname !== "/" || !LOCAL_NAMES.has(url.hostname)) return false;
  return port === undefined || url.port === String(port);
}

function isLocalOrigin(origin: string, port: number | undefined): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && url.origin === origin && isLocalHost(url.host, port);
  } catch {
    return false;
  }
}

const FAILED_REASON = "The question could not be prepared.";
const CHAT_FAILED = "the chat gave no usable reply";
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".map": "application/json; charset=utf-8",
};

/** A body that does not match its shape; the message names the field and never repeats a value. */
class BadBody extends Error {}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

async function bodyOf(c: Context): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new BadBody("body must be JSON");
  }
  if (!isRecord(body)) throw new BadBody("body must be a JSON object");
  return body;
}

function integerField(body: Record<string, unknown>, name: string): number {
  const v = body[name];
  if (typeof v !== "number" || !Number.isInteger(v)) throw new BadBody(`${name} must be an integer`);
  return v;
}

function answersOf(body: Record<string, unknown>): Answer[] {
  const list = body.answers;
  if (!Array.isArray(list)) throw new BadBody("answers must be an array");
  return list.map((item: unknown, i): Answer => {
    const at = `answers[${i}]`;
    if (!isRecord(item)) throw new BadBody(`${at} must be an object`);
    if (typeof item.label !== "string") throw new BadBody(`${at}.label must be a string`);
    const answer: Answer = { label: item.label };
    if (item.choice !== undefined) {
      if (typeof item.choice !== "number" || !Number.isInteger(item.choice)) throw new BadBody(`${at}.choice must be an integer`);
      answer.choice = item.choice;
    }
    if (item.text !== undefined) {
      if (typeof item.text !== "string") throw new BadBody(`${at}.text must be a string`);
      answer.text = item.text;
    }
    if (item.selfMark !== undefined) {
      if (typeof item.selfMark !== "boolean") throw new BadBody(`${at}.selfMark must be a boolean`);
      answer.selfMark = item.selfMark;
    }
    return answer;
  });
}

/** The typed lines by part label, as they came. The caller checks that each label is one a line may be given for. */
function linesOf(body: Record<string, unknown>): Map<string, string> {
  if (body.lines === undefined) return new Map();
  if (!isRecord(body.lines)) throw new BadBody("lines must be an object");
  return new Map(Object.entries(body.lines).map(([label, line]): [string, string] => {
    if (typeof line !== "string" || line.length > LINE_MAX) throw new BadBody(`each of lines must be a string of at most ${LINE_MAX} characters`);
    return [label, line];
  }));
}

/** The file for a request path inside `webDir`, falling back to index.html; null when the path leaves the folder. */
function staticFile(webDir: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const root = resolve(webDir);
  const file = resolve(root, `.${decoded.startsWith("/") ? "" : "/"}${decoded}`);
  if (file !== root && !file.startsWith(root + sep)) return null;
  if (existsSync(file) && statSync(file).isFile()) return file;
  // A missing file with an extension is a missing asset, not a page route.
  if (extname(decoded) !== "") return null;
  const index = resolve(root, "index.html");
  return existsSync(index) ? index : null;
}

export function makeApp(db: Db, ask: Ask, opts: AppOptions = {}): Hono {
  const log = opts.log ?? ((line: string) => console.error(line));
  const now = opts.now ?? (() => new Date());
  const session = makeSession(db, ask, now, log);
  const app = new Hono();
  const api = new Hono();

  // Another site open in the same browser must not drive the API, and a rebinding host name must not read it.
  api.use("*", async (c, next) => {
    const origin = c.req.header("origin");
    if (!isLocalHost(c.req.header("host") ?? new URL(c.req.url).host, opts.port) || (origin !== undefined && !isLocalOrigin(origin, opts.port))) {
      return c.json({ error: "forbidden" }, 403);
    }
    if (c.req.method !== "GET" && !/^application\/json\s*(;|$)/i.test(c.req.header("content-type") ?? "")) {
      return c.json({ error: "content type must be application/json" }, 415);
    }
    await next();
  });

  /** The course named in the path, or null when it is not a known course. */
  const courseOf = (c: Context): number | null => {
    const id = Number(c.req.param("id"));
    return Number.isInteger(id) && courseById(db, id) ? id : null;
  };
  const notFound = (c: Context) => c.json({ error: "not found" }, 404);

  /**
   * A failed result's reason can quote a discarded block's checks, so only a fixed text leaves the server; the one exception
   * is the fixed text saying the student's own focus leaves nothing to prepare.
   */
  const forPage = (result: NextResult): NextResult => {
    if (result.state !== "failed" || result.reason === NO_FOCUSED_TOPIC) return result;
    log(`question could not be prepared: ${result.reason}`);
    return { state: "failed", reason: FAILED_REASON };
  };

  api.get("/courses", (c) => c.json(courseSummaries(db)));

  /** The monthly spend ceiling; the session reads it afresh, so a raised ceiling lets the next question be prepared. */
  api.put("/settings/spend-ceiling", async (c) => {
    const { dollars } = await bodyOf(c);
    if (!isCeiling(dollars)) throw new BadBody("dollars must be a number from 1 to 500 with at most 2 decimals");
    setCeiling(db, dollars);
    return c.json({ ceiling: dollars, spentThisMonth: spentThisMonth(db, now()) });
  });

  /** The topics with their levels. In a course with an angle map each also has `mastery`, two counts and nothing else of its angles. */
  const mapOf = (id: number) => {
    const mastery = topicMastery(db, id, now());
    return {
      topics: levelsOf(db, id).map((t) => ({
        topicId: t.topicId, name: t.name, share: t.share, level: t.level, ...(mastery ? { mastery: mastery.get(t.topicId)! } : {}),
      })),
      spentThisMonth: spentThisMonth(db, now()),
      ceiling: Number(getSetting(db, "spend_ceiling", "20")),
      focus: focusOf(db, id),
    };
  };

  api.get("/courses/:id/map", (c) => {
    const id = courseOf(c);
    return id === null ? notFound(c) : c.json(mapOf(id));
  });

  /**
   * Every angle with where the student stands on it, the mistakes that come back, why the last question was given, and whether
   * there is a next one. Nothing that could be a cue to a question being answered, put aside or still to come; see `Progress`.
   */
  api.get("/courses/:id/progress", (c) => {
    const id = courseOf(c);
    return id === null ? notFound(c) : c.json(progressOf(db, id, now(), session.upcoming(id)));
  });

  /** The topics to drill; an empty list means every topic. */
  api.put("/courses/:id/focus", async (c) => {
    const id = courseOf(c);
    if (id === null) return notFound(c);
    const { topicIds } = await bodyOf(c);
    if (!Array.isArray(topicIds) || !topicIds.every((t) => typeof t === "number" && Number.isInteger(t))) {
      throw new BadBody("topicIds must be an array of integers");
    }
    const known = new Set(levelsOf(db, id).map((t) => t.topicId));
    if (!topicIds.every((t: number) => known.has(t))) throw new BadBody("topicIds must name topics of this course");
    session.setFocus(id, topicIds as number[]);
    return c.json(mapOf(id));
  });

  api.get("/courses/:id/questions", (c) => {
    const id = courseOf(c);
    return id === null ? notFound(c) : c.json(session.questions(id));
  });

  api.post("/courses/:id/skip", async (c) => {
    const id = courseOf(c);
    if (id === null) return notFound(c);
    const result = session.skip(id, integerField(await bodyOf(c), "questionId"));
    return "error" in result ? c.json(result, 409) : c.json(forPage(result));
  });

  api.post("/courses/:id/open", async (c) => {
    const id = courseOf(c);
    if (id === null) return notFound(c);
    const result = session.open(id, integerField(await bodyOf(c), "questionId"));
    if ("error" in result) return result.error === "not found" ? notFound(c) : c.json(result, 409);
    return c.json(result);
  });

  api.post("/courses/:id/request", async (c) => {
    const id = courseOf(c);
    if (id === null) return notFound(c);
    const result = session.request(id, integerField(await bodyOf(c), "typeId"));
    if ("error" in result) throw new BadBody("typeId must name a question type of this course that is not excluded and can be generated");
    return c.json(forPage(result));
  });

  const setOf = (sets: Sets, id: number) => ({ set: sets.status(id), max: SET_MAX, fits: sets.fits(), likelyEach: LIKELY_EACH });

  /** The newest set of questions prepared at half price, and how many a new one may hold. */
  api.get("/courses/:id/set", (c) => {
    const id = courseOf(c);
    return id === null || !opts.sets ? notFound(c) : c.json(setOf(opts.sets, id));
  });

  /** Sends up to `count` questions to be written and checked at half price; they are ready within a day, usually within hours. */
  api.post("/courses/:id/set", async (c) => {
    const id = courseOf(c);
    if (id === null || !opts.sets) return notFound(c);
    const count = integerField(await bodyOf(c), "count");
    if (count < 1 || count > SET_MAX) throw new BadBody(`count must be from 1 to ${SET_MAX}`);
    const result = await opts.sets.start(id, count);
    if (!("error" in result)) return c.json(setOf(opts.sets, id));
    return c.json({ ...result, ...setOf(opts.sets, id) }, result.error === "over ceiling" ? 402 : 409);
  });

  /**
   * The question to show now. `?diagnose=<questionId>` is for the Next button of a question's feedback alone, never a load or a
   * poll: the student moves on from that question without a line, and why it was missed may be worked out from the choice
   * made. The server decides from what is stored whether to; an id it has no use for changes nothing of the answer.
   */
  api.post("/courses/:id/next", (c) => {
    const id = courseOf(c);
    if (id === null) return notFound(c);
    const leaving = c.req.query("diagnose");
    if (leaving !== undefined && !(/^[1-9]\d*$/.test(leaving) && Number.isSafeInteger(Number(leaving)))) throw new BadBody("diagnose must be a question id");
    return c.json(forPage(session.next(id, leaving === undefined ? undefined : Number(leaving))));
  });

  api.post("/courses/:id/skip-topic", (c) => {
    const id = courseOf(c);
    if (id === null) return notFound(c);
    session.skipTopic(id);
    return c.json(forPage(session.next(id)));
  });

  api.post("/courses/:id/commit", async (c) => {
    const id = courseOf(c);
    if (id === null) return notFound(c);
    const body = await bodyOf(c);
    const questionId = integerField(body, "questionId");
    const answers = answersOf(body);
    try {
      const result = await session.commit(id, questionId, answers);
      return "error" in result ? c.json(result, 409) : c.json(result);
    } catch (error) {
      if (error instanceof OverCeiling) return c.json({ error: "over ceiling" }, 402);
      throw error;
    }
  });

  /**
   * The next hint rung of one part of the question being answered, with the rungs already shown on it. Only those: the
   * rungs not yet asked for, and everything in the key, stay on the server.
   */
  api.post("/courses/:id/hint", async (c) => {
    const id = courseOf(c);
    if (id === null) return notFound(c);
    const body = await bodyOf(c);
    const questionId = integerField(body, "questionId");
    if (typeof body.label !== "string") throw new BadBody("label must be a string");
    const result = session.hint(id, questionId, body.label);
    if (!("error" in result)) return c.json(result);
    if (result.error === "bad label") throw new BadBody("label must name a part of the question");
    return c.json(result, 409);
  });

  /**
   * One message to the side chat about a question, answered with the reply and the question's whole chat. Before the
   * question is committed the model is shown only what the student sees, and the message counts as help.
   */
  api.post("/courses/:id/chat", async (c) => {
    const id = courseOf(c);
    if (id === null) return notFound(c);
    const body = await bodyOf(c);
    const questionId = integerField(body, "questionId");
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (message === "" || message.length > CHAT_MAX_MESSAGE) throw new BadBody(`message must be a non-empty string of at most ${CHAT_MAX_MESSAGE} characters`);
    const result = await session.chat(id, questionId, message);
    if (!("error" in result)) return c.json(result);
    if (result.error === "over ceiling") return c.json(result, 402);
    if (result.error === "bad reply") return c.json({ error: CHAT_FAILED }, 502);
    return c.json(result, 409);
  });

  /**
   * Why the missed parts of a committed block were missed, from one optional typed line per missed part. Which parts those
   * are is read from the stored marks, never from the body. Refused for any block that is not committed.
   */
  api.post("/courses/:id/diagnose", async (c) => {
    const id = courseOf(c);
    if (id === null) return notFound(c);
    const body = await bodyOf(c);
    const result = await session.diagnose(id, integerField(body, "questionId"), linesOf(body));
    if (!("error" in result)) return c.json(result);
    if (result.error === "bad label") throw new BadBody("lines must be keyed by the labels of parts marked wrong");
    return c.json(result, 409);
  });

  /** "That's not it": the cause given for one part is taken back and stays unknown. */
  api.post("/courses/:id/diagnose/decline", async (c) => {
    const id = courseOf(c);
    if (id === null) return notFound(c);
    const body = await bodyOf(c);
    const questionId = integerField(body, "questionId");
    if (typeof body.label !== "string") throw new BadBody("label must be a string");
    const result = session.declineDiagnosis(id, questionId, body.label);
    return "error" in result ? c.json(result, 409) : c.json(result);
  });

  api.post("/courses/:id/report", async (c) => {
    const id = courseOf(c);
    if (id === null) return notFound(c);
    const questionId = integerField(await bodyOf(c), "questionId");
    return c.json(session.report(id, questionId));
  });

  api.post("/courses/:id/self-mark", async (c) => {
    const id = courseOf(c);
    if (id === null) return notFound(c);
    const body = await bodyOf(c);
    const questionId = integerField(body, "questionId");
    if (typeof body.label !== "string") throw new BadBody("label must be a string");
    if (typeof body.right !== "boolean") throw new BadBody("right must be a boolean");
    const result = session.selfMark(id, questionId, body.label, body.right);
    return "error" in result ? c.json(result, 409) : c.json(result);
  });

  api.get("/courses/:id/figures", (c) => {
    const id = courseOf(c);
    if (id === null) return notFound(c);
    return c.json(figuresForReview(db, id).map((f) => ({ id: f.id, paper: f.paper, question: f.question, verdict: f.verdict, excluded: f.excluded })));
  });

  /** A figure of a known course, or null. */
  const figureOf = (c: Context) => {
    const id = Number(c.req.param("id"));
    const figure = Number.isInteger(id) ? figureFile(db, id) : null;
    return figure && courseById(db, figure.courseId) ? { id, ...figure } : null;
  };

  api.get("/figures/:id/image", (c) => {
    const figure = figureOf(c);
    if (!figure || figure.imagePath === null || !existsSync(figure.imagePath)) return notFound(c);
    const file = realpathSync(figure.imagePath);
    if (opts.dataDir !== undefined && !file.startsWith(realpathSync(opts.dataDir) + sep)) return notFound(c);
    return c.body(new Uint8Array(readFileSync(file)), 200, { "content-type": "image/png", "cache-control": "no-cache" });
  });

  api.post("/figures/:id/excluded", async (c) => {
    const figure = figureOf(c);
    if (!figure) return notFound(c);
    const { excluded } = await bodyOf(c);
    if (typeof excluded !== "boolean") throw new BadBody("excluded must be a boolean");
    setFigureExcluded(db, figure.id, excluded);
    return c.json({ ok: true });
  });

  api.all("*", notFound);
  app.route("/api", api);

  const webDir = opts.webDir;
  app.get("*", (c) => {
    const file = webDir !== undefined && existsSync(webDir) ? staticFile(webDir, c.req.path) : null;
    if (file === null) return notFound(c);
    return c.body(new Uint8Array(readFileSync(file)), 200, { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" });
  });

  app.onError((error, c) => {
    if (error instanceof BadBody) return c.json({ error: error.message }, 400);
    log(`request failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    return c.json({ error: "something went wrong" }, 500);
  });
  return app;
}
