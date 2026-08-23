import { defineConfig } from "astro/config";
import mdx from "@astrojs/mdx";
import react from "@astrojs/react";
import stylex from "@stylexjs/unplugin";

export default defineConfig({
  integrations: [mdx(), react()],
  vite: {
    plugins: [
      stylex.vite({
        useCSSLayers: true,
        cssInjectionTarget: (fileName) => fileName.includes("room-simulator"),
      }),
    ],
  },
});
