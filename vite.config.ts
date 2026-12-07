import { defineConfig } from 'vite';

export default defineConfig({
  // 相对路径：部署在平台域名下的未知子路径时绝对路径会 404
  base: './',
  build: {
    target: 'es2022',
    assetsInlineLimit: 4096,
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // 单 chunk，减少首屏请求数
        manualChunks: undefined,
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5175,
  },
});
