import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Local dev talks to a local backend; set BLUNDERPRINT_API to proxy to another one (e.g. the deployed API for
// latency runs that should include Render's engine time).
const api = process.env.BLUNDERPRINT_API ?? "http://localhost:8080";
const target = { target: api, changeOrigin: true };

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/voice": target,
      "/players": target,
      "/engine": target,
      "/analysis": target,
    },
  },
  test: { environment: "node" },
});
