import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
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
    port: 5173,
    strictPort: true,
  },
});
