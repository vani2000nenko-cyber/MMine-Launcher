import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
export default defineConfig({base:'./',plugins:[react(),{name:'lite-home',configureServer(server){server.middlewares.use((req,_res,next)=>{if(req.url==='/')req.url='/lite.html';next()})}}],build:{outDir:'dist-lite',rollupOptions:{input:resolve(process.cwd(),'lite.html'),output:{manualChunks:{vendor:['react','react-dom']}}}},server:{host:'0.0.0.0',allowedHosts:['.e2b.app']}});
