import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const API = "http://127.0.0.1:5175";
const repo = fileURLToPath(new URL("..", import.meta.url));

/** In `npm run dev`, starts the API server beside the Vite dev server and stops it with it. */
function apiServer(): Plugin {
  let child: ChildProcess | null = null;
  const stop = () => {
    child?.kill();
    child = null;
  };
  return {
    name: "api-server",
    apply: "serve",
    configureServer(server) {
      child = spawn(process.execPath, ["--import", "tsx", "server/src/http/serve.ts"], { cwd: repo, stdio: "inherit" });
      server.httpServer?.on("close", stop);
      process.once("exit", stop);
    },
  };
}

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react(), apiServer()],
  // KaTeX and React together are about 500 kB; this is a local page, so one chunk is fine.
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 700 },
  server: {
    proxy: {
      "/api": {
        target: API,
        changeOrigin: true,
        // The API accepts only its own origin; a request from this dev page is sent on as if from it, any other origin as it came.
        configure(proxy) {
          proxy.on("proxyReq", (proxyReq, req) => {
            const origin = req.headers.origin;
            if (origin !== undefined && /^(localhost|127\.0\.0\.1):\d+$/.test(req.headers.host ?? "") && origin === `http://${req.headers.host}`) {
              proxyReq.setHeader("origin", API);
            }
          });
        },
      },
    },
  },
});
