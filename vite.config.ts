import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Inlined files would break the strict content security policy.
  build: { assetsInlineLimit: 0 },
  server: {
    host: "localhost", port: 5173, strictPort: true, watch: { ignored: ["**/.vercel/**", "**/dist/**"] },
    proxy: { "/api": { target: "http://127.0.0.1:4870", changeOrigin: false } },
  },
});
