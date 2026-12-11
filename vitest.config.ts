import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "server", include: ["server/test/**/*.test.ts"] } },
      {
        plugins: [react()],
        test: { name: "web", include: ["web/test/**/*.test.tsx"], environment: "jsdom", setupFiles: ["web/test/setup.ts"] },
      },
    ],
  },
});
