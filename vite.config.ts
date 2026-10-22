import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import Icons from 'unplugin-icons/vite';
import { defineConfig } from 'vite';
import { paraglideVitePlugin } from '@inlang/paraglide-js';

export default defineConfig({
  plugins: [
    sveltekit({
      adapter: adapter(),
      preprocess: vitePreprocess(),
      compilerOptions: { preserveComments: true },
      dynamicCompileOptions({ filename }) {
        if (!filename.includes('node_modules')) { return { runes: true }; }
      },
      version: { pollInterval: 0 }
    }),
    Icons({ compiler: 'svelte' }),
    paraglideVitePlugin({ project: './project.inlang' })
  ],
  // Worker-only loaders must be discovered before a file import starts.
  optimizeDeps: {
    include: ['three/addons/loaders/MTLLoader.js', 'three/addons/loaders/OBJLoader.js', 'three/addons/utils/BufferGeometryUtils.js']
  },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true }
});
