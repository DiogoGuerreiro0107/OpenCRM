import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // O motor das fórmulas (Fase F2a) é TypeScript puro: o browser usa o código-fonte, sem esperar pelo build.
      "@opencrm/formulas": path.resolve(__dirname, "../../packages/formulas/src"),
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    host: true,
    port: 5173,
  },
});
