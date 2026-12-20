import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/chess/**/*.spec.{ts,tsx}"],
  },
});
