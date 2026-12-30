import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      // The longest tests walk a whole session through a real database; 5 seconds is too little when every file runs at once.
      { test: { name: "server", include: ["server/test/**/*.test.ts"], testTimeout: 20_000 } },
      {
        plugins: [react()],
        test: { name: "web", include: ["web/test/**/*.test.tsx"], environment: "jsdom", setupFiles: ["web/test/setup.ts"], testTimeout: 20_000 },
      },
    ],
  },
});
