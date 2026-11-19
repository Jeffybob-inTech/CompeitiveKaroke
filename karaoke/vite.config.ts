import { defineConfig } from 'vite';
const target = 'http://127.0.0.1:' + (process.env.KARAOKE_DEV_API_PORT || 3000);
const proxy = {
  '/api': { target, changeOrigin: true },
  '/socket.io': { target, ws: true, changeOrigin: true },
};
export default defineConfig({ server: { proxy }, preview: { proxy } });
