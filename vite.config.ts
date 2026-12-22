import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * La vue 3D est affichée dès l'ouverture : on annonce ses fichiers dans index.html pour qu'ils se
 * téléchargent en même temps que l'application, au lieu d'attendre qu'elle ait démarré.
 */
function preload3d(): Plugin {
  return {
    name: 'preload-3d',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const files = Object.keys(ctx.bundle ?? {}).filter((f) => /assets\/(three|FurnitureScene)-[^/]+\.js$/.test(f));
        return files.map((f) => ({
          tag: 'link',
          attrs: { rel: 'modulepreload', crossorigin: true, href: `/${f}` },
          injectTo: 'head' as const,
        }));
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), preload3d()],
  build: {
    // three.js pèse à lui seul environ 610 Ko (150 Ko compressé).
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        // Bibliothèques à part : leur fichier ne change pas d'une version à l'autre du site,
        // le navigateur garde donc three.js et React en cache et ne retélécharge que notre code.
        manualChunks(id) {
          if (/[\\/]node_modules[\\/]three[\\/](build|examples[\\/]jsm[\\/](controls|environments))[\\/]/.test(id)) return 'three';
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react';
          return undefined;
        },
      },
    },
  },
});
