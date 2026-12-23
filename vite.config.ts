import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
// Node's environment without pulling in Node type definitions.
const env =
  (globalThis as { process?: { env: Record<string, string | undefined> } })
    .process?.env ?? {};
export default defineConfig({
  plugins: [react(), tailwind()],
  resolve: {
    // "@/shared/ui/button" resolves from the project root, as in tsconfig paths.
    alias: [{ find: /^@\//, replacement: "/src/" }],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom"],
          ui: ["radix-ui", "cmdk", "sonner"],
        },
      },
    },
  },
  server: {
    watch: {
      ignored: ["**/target/**", "**/.tools/**", "**/src-tauri/**", "**/*.log"],
    },
    // E2E_PORT lets a second checkout run the e2e modes beside this one.
    port: Number(env.E2E_PORT || 5173),
    strictPort: true,
  },
});
