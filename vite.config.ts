import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'BA_');
  const crmTarget = env.BA_CRM_TARGET || 'http://127.0.0.1:8000';
  return {
    plugins: [react()],
    base: './',
    server: {
      host: '127.0.0.1',
      port: 5182,
      strictPort: true,
      proxy: { '/api': { target: crmTarget, changeOrigin: crmTarget.startsWith('https://') } },
    },
  };
});
