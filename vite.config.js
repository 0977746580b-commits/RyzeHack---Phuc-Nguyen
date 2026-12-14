import { defineConfig, loadEnv } from 'vite';
import { createStudyHandler } from './server/study.js';

export default defineConfig(({mode}) => {
  const handle = createStudyHandler({...loadEnv(mode,process.cwd(),''),...process.env});
  const middleware = async (req,res,next) => {
    if ((req.url||'').split('?')[0]!=='/api/study') return next();
    try {
      const method=req.method||'GET';
      const chunks=[];
      if(method==='POST') {
        let size=0;
        for await (const chunk of req) {
          size+=chunk.length;
          if(size>65536){res.writeHead(413,{'content-type':'application/json'}).end('{"error":"This request is too large."}');return;}
          chunks.push(chunk);
        }
      }
      const response=await handle(new Request('http://localhost/api/study',{method,headers:req.headers,...(method==='POST'?{body:Buffer.concat(chunks)}:{})}));
      res.writeHead(response.status,Object.fromEntries(response.headers)).end(await response.text());
    } catch {res.writeHead(500,{'content-type':'application/json'}).end('{"error":"Local study server error."}');}
  };
  return {plugins:[{name:'local-study-api',configureServer(server){server.middlewares.use(middleware);},configurePreviewServer(server){server.middlewares.use(middleware);}}]};
});
