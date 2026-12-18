import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // In development the API is a separate process; proxying /api keeps the
    // browser on a single origin, which is also how production works (the
    // static site rewrites /api/* to the web service). Same-origin means the
    // session cookie is first-party in both environments.
    proxy: {
      "/api": {
        target: process.env.API_ORIGIN ?? "http://localhost:8787",
        changeOrigin: false,
      },
    },
  },
  preview: {
    // Mirrors the dev proxy so a production build can be exercised against a
    // local API; deployment still relies on the static site's `/api/*` rewrite.
    port: 4174,
    host: "127.0.0.1",
    proxy: {
      "/api": {
        target: process.env.API_ORIGIN ?? "http://localhost:8787",
        changeOrigin: false,
      },
    },
  },
  build: {
    target: "es2022",
    sourcemap: true,
    rollupOptions: {
      // Three documents, not one: `index.html` is the portal shell,
      // `collage.html` is the Collage Maker at /utilities/collage, and
      // `chess.html` is the chess trainer at /utilities/chess. The latter two
      // stay separate because their stylesheets own `html`/`body` and they
      // keep their own full-height layouts (the collage maker also needs
      // document-level `touch-action: none` — see src/collage/app.ts).
      input: {
        main: "index.html",
        collage: "collage.html",
        chess: "chess.html",
      },
    },
  },
});
