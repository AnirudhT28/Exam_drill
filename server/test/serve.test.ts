import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { tmpDir } from "./fixtures.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const tsx = join(root, "node_modules", ".bin", "tsx");

/**
 * Starts the server from `cwd` with a stand-in key. Every run here stops before listening, so no request is served and no
 * model request is made.
 */
function serve(cwd: string, ...args: string[]) {
  const r = spawnSync(tsx, [join(root, "server", "src", "http", "serve.ts"), "--data", "store", ...args], {
    cwd, env: { ...process.env, ANTHROPIC_API_KEY: "not-a-real-key" }, encoding: "utf8", timeout: 20_000,
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

describe("serve", () => {
  it("without a built page, says how to build it and exits 1", () => {
    const r = serve(tmpDir(), "--port", "5999");
    expect(r.code).toBe(1);
    expect(r.err.trim()).toBe(`the page is not built: ${join("web", "dist")} is missing. Run npm run build:web, or start with npm start, which builds it first.`);
  }, 30_000);

  it("names a port that is already in use and exits 1, with no stack trace", async () => {
    const dir = tmpDir();
    mkdirSync(join(dir, "web", "dist"), { recursive: true });
    writeFileSync(join(dir, "web", "dist", "index.html"), "<p>home</p>");
    const taken = createServer();
    await new Promise<void>((go) => taken.listen(0, "127.0.0.1", go));
    const port = (taken.address() as AddressInfo).port;
    try {
      const r = serve(dir, "--port", String(port));
      expect(r.code).toBe(1);
      expect(r.err.trim()).toBe(`port ${port} is already in use`);
    } finally {
      taken.close();
    }
  }, 30_000);
});
