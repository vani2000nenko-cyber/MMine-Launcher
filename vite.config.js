import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({ base: './', plugins: [react()], server: { allowedHosts: ['.e2b.app'] }, build: { rollupOptions: { output: { manualChunks: { vendor: ['react', 'react-dom'] } } } } });
