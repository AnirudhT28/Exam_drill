import { sendOnce } from "../llm/ask.js";
import { realcheckCommand } from "./realcheckCommand.js";

/**
 * `npm run realcheck`. `attempts` is 1 because `sendOnce` posts a request at most once, so one worst case is booked for each and
 * a $5 budget covers the run's start. The two belong together: the app's `sendToModel` may post three times without saying so.
 */
const LIVE = { send: sendOnce, attempts: 1 };

realcheckCommand(process.argv.slice(2), { env: process.env, transport: LIVE, cwd: process.cwd(), log: (line) => console.log(line) }).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  },
);
