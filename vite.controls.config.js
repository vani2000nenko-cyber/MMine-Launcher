import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {resolve} from 'node:path';
export default defineConfig({base:'./',plugins:[react(),{name:'controls-home',configureServer(server){server.middlewares.use((req,_res,next)=>{if(req.url==='/')req.url='/mobile-controls-preview.html';next()})}}],build:{outDir:'dist-controls',rollupOptions:{input:resolve(process.cwd(),'mobile-controls-preview.html')}},server:{host:'0.0.0.0',allowedHosts:['.e2b.app']}});
