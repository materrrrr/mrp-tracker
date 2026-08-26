import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The dashboard talks to the API on a relative /api path, so that in production
// both can sit behind one host with no CORS involved at all. In development the
// backend runs separately, and this proxy stands in for that.
const API_TARGET = process.env.VITE_API_TARGET || 'http://localhost:8000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: true }
    }
  }
});
