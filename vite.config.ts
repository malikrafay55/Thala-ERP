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
        // A function, so every file of a package lands in its chunk (the list form only
        // named entry modules, which left the react chunk empty). Chart code is left to
        // the lazy screens that use it.
        manualChunks(id: string) {
          const m = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(id);
          if (!m) return undefined;
          const pkg = m[1];
          if (["react", "react-dom", "scheduler"].includes(pkg)) return "react";
          if (
            pkg.startsWith("@radix-ui/") ||
            [
              "radix-ui",
              "cmdk",
              "sonner",
              "@floating-ui/core",
              "@floating-ui/dom",
              "@floating-ui/react-dom",
              "@floating-ui/utils",
            ].includes(pkg)
          )
            return "ui";
          return undefined;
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
