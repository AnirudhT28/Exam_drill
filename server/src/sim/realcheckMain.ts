import { sendToModel } from "../llm/ask.js";
import { realcheckCommand } from "./realcheckCommand.js";

/**
 * `npm run realcheck`. The app's transport leaves the client library's two silent repeats on, so each request counts three
 * times and even the $5 budget is refused. Change `attempts` to 1 only together with a transport that never repeats.
 */
const LIVE = { send: sendToModel, attempts: 3 };

realcheckCommand(process.argv.slice(2), { env: process.env, transport: LIVE, cwd: process.cwd(), log: (line) => console.log(line) }).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  },
);
