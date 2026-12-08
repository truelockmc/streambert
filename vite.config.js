import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

export default defineConfig(({ mode }) => {
  const isDist = process.env.ELECTRON_DIST === "1";
  const isIosBuild = process.env.CAPACITOR_TARGET === "ios" || mode === "ios";
  return {
    plugins: [react()],
    base: "./",
    define: {
      __STREAMBERT_APP_VERSION__: JSON.stringify(pkg.version || "2.7.0"),
      __STREAMBERT_BUILD_TARGET__: JSON.stringify(isIosBuild ? "ios" : "electron"),
    },
    build: {
      minify: "terser",
      terserOptions: {
        compress: {
          drop_console: isDist || isIosBuild,
          drop_debugger: isDist || isIosBuild,
        },
      },
      rollupOptions: {
        output: {
          manualChunks: {
            react: ["react", "react-dom"],
            settings: ["./src/pages/SettingsPage"],
            movie: ["./src/pages/MoviePage"],
            tv: ["./src/pages/TVPage"],
            downloads: ["./src/pages/DownloadsPage"],
          },
        },
      },
    },
  };
});
