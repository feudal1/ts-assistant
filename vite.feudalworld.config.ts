import { defineConfig } from "vite";

/** An independent static release, avoiding the workstation app and all local API dependencies. */
export default defineConfig({
  base: "./",
  publicDir: false,
  build: {
    outDir: "dist-feudalworld",
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: { input: "feudalworld.html" },
  },
});
