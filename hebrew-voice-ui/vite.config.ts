import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      "/benchmark": {
        target: "http://127.0.0.1:7863",
        changeOrigin: true,
      },
      "/stt": {
        target: "http://127.0.0.1:7862",
        changeOrigin: true,
      },
      "/tts": {
        target: "http://127.0.0.1:7861",
        changeOrigin: true,
      },
      "/pdf": {
        target: "http://127.0.0.1:7865",
        changeOrigin: true,
      },
      "/blue-tts": {
        target: "http://127.0.0.1:7864",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/blue-tts/, "/tts"),
      },
      "/ws-client": {
        target: "ws://127.0.0.1:7860",
        ws: true,
      },
      "/status": "http://127.0.0.1:7860",
      "/diagnostician/api/generate": {
        target: "http://127.0.0.1:11435",
        rewrite: () => "/api/generate",
      },
      "/ollama/": {
        target: "http://127.0.0.1:11434",
        rewrite: (path) => path.replace(/^\/ollama/, ""),
      },
      "/api/sessions/": {
        target: "http://127.0.0.1:7860",
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
      "/api/": {
        target: "http://127.0.0.1:7860",
        rewrite: (path) => path.replace(/^\/api\/start(?=\?|$)/, "/start"),
      },
      "/sessions/": "http://127.0.0.1:7860",
    },
  },
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
})
