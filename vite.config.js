import { defineConfig, loadEnv } from 'vite';
import { createStudyHandler } from './server/study.js';
import { groqDevWarning } from './server/groq-dev-diagnostics.js';
import { studyFailureWarning } from './server/study-diagnostics.js';

export function localStudyPlugin(env,mode,send){
  const handle = createStudyHandler(env,send);
  const middleware = handle => async (req,res,next) => {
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
  return {
    name:'local-study-api',
    configureServer(server){
      const diagnostics={};
      if(mode==='development'&&env.AI_STUDY_DEV_DIAGNOSTICS==='1'){
        diagnostics.onStudyFailure=detail=>server.config.logger.warn(studyFailureWarning(detail));
      }
      if(mode==='development'&&env.AI_GROQ_DEV_DIAGNOSTICS==='1'){
        diagnostics.onGroqHttpError=(...details)=>server.config.logger.warn(groqDevWarning(...details));
        if(!diagnostics.onStudyFailure){
          diagnostics.onStudyFailure=detail=>{
            if(detail?.provider==='groq'&&detail.operation!=='lookup'&&detail.failureStage!=='provider_http'&&detail.failureStage!=='provider_rate_limit'){
              server.config.logger.warn(studyFailureWarning(detail));
            }
          };
        }
      }
      if(mode==='development'&&env.AI_LOOKUP_DEV_DIAGNOSTICS==='1'){
        diagnostics.onLookupRejection=({ruleId,field,category})=>
          server.config.logger.warn(`[study:lookup] ${JSON.stringify({ruleId,field,category})}`);
      }
      const devHandle=Object.keys(diagnostics).length?createStudyHandler(env,send,diagnostics):handle;
      server.middlewares.use(middleware(devHandle));
    },
    configurePreviewServer(server){server.middlewares.use(middleware(handle));},
  };
}

export default defineConfig(({mode}) => ({
  plugins:[localStudyPlugin({...loadEnv(mode,process.cwd(),''),...process.env},mode)],
}));
