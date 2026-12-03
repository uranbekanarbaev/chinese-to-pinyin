// HTTP labels use a fixed allowlist. Durable per-event files survive worker restarts.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ROOT=process.env.TELEMETRY_SPOOL_PATH||'/tmp/pinyin-telemetry';
const URL=process.env.TELEMETRY_URL, TOKEN=process.env.TELEMETRY_INGEST_TOKEN;
const product='pinyin',counts=new Map(),durations=new Map();let inflight=0,flushing=false,errors=0,pending=0,rejected=0;
const buckets=[.01,.05,.1,.25,.5,1,2.5,5,10,30,120];
const routes=['/', '/api/events', '/api/exercises/answer', '/api/exercises/next', '/api/export/anki', '/api/export/pdf', '/api/health', '/api/lookup', '/api/oauth/login', '/api/oauth/logout', '/api/tts', '/api/vocabulary', '/api/whoami', '/oauth/callback'];
function routeOf(raw){const p=new global.URL(raw,'http://localhost').pathname;return routes.includes(p)?p:'__unmatched__';}
function bindAnonymous(req,value){
 if(!req||typeof value!=='string'||!value||value.length>128)return;
 const hex=crypto.createHash('sha256').update('pinyin-client:'+value).digest('hex').slice(0,32);
 req.telemetryAnonymous=[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
async function emit(event_type,feature,properties={},req=null,result='success'){
 if(!URL||!TOKEN)return;
 const validUUID=x=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x||'')?x:null;
 const surface=['website','extension'].includes(req?.headers['x-telemetry-surface'])?req.headers['x-telemetry-surface']:'unknown';
 const event={event_id:crypto.randomUUID(),product,feature,event_type,event_source:'backend',surface,
 anonymous_id:validUUID(req?.headers['x-anonymous-id'])||validUUID(req?.telemetryAnonymous),session_id:validUUID(req?.headers['x-session-id']),account_id:null,
 occurred_at:new Date().toISOString(),result,properties};
 try{
  await fs.promises.mkdir(ROOT,{recursive:true,mode:0o700});
  const file=path.join(ROOT,event.event_id+'.json');
  await fs.promises.writeFile(file+'.tmp',JSON.stringify(event),{mode:0o600,flag:'wx'});
  await fs.promises.rename(file+'.tmp',file);
 }catch{errors++;}
}
async function flush(){
 if(flushing||!URL||!TOKEN)return;flushing=true;
 try{
  const inventory=await fs.promises.readdir(ROOT);
  const queued=inventory.filter(f=>/^[a-f0-9-]{36}\.json$/.test(f));pending=queued.length;rejected=inventory.filter(f=>f.endsWith('.json.rejected')).length;
  const files=queued.slice(0,30);
  for(const name of files){
   const file=path.join(ROOT,name),body=await fs.promises.readFile(file,'utf8');
   const r=await fetch(URL+'/internal/events',{method:'POST',headers:{Authorization:'Bearer '+TOKEN,'Content-Type':'application/json'},body,signal:AbortSignal.timeout(3000)});
   if([400,413,422].includes(r.status)){await fs.promises.rename(file,file+'.rejected');errors++;pending--;rejected++;continue;}
   if(!r.ok){errors++;break;}await fs.promises.unlink(file);pending--;
  }
 }catch(e){if(e.code!=='ENOENT')errors++;}finally{flushing=false;}
}
function metrics(){
 let s='# TYPE backend_http_requests_total counter\n';
 for(const [key,value] of counts){const [method,route,status]=JSON.parse(key);s+=`backend_http_requests_total{product="${product}",method="${method}",route="${route}",status="${status}"} ${value}\n`;}
 s+='# TYPE backend_http_duration_seconds histogram\n';
 for(const [key,d] of durations){const [method,route]=JSON.parse(key),label=`product="${product}",method="${method}",route="${route}"`;
 for(let i=0;i<buckets.length;i++)s+=`backend_http_duration_seconds_bucket{${label},le="${buckets[i]}"} ${d.b[i]}\n`;
 s+=`backend_http_duration_seconds_bucket{${label},le="+Inf"} ${d.n}\nbackend_http_duration_seconds_sum{${label}} ${d.sum}\nbackend_http_duration_seconds_count{${label}} ${d.n}\n`;
 }
 return s+`# TYPE backend_http_inflight gauge\nbackend_http_inflight{product="${product}"} ${inflight}\n# TYPE backend_telemetry_errors_total counter\nbackend_telemetry_errors_total{product="${product}",stage="delivery"} ${errors}\n# TYPE backend_telemetry_pending gauge\nbackend_telemetry_pending{product="${product}"} ${pending}\n# TYPE backend_telemetry_rejected gauge\nbackend_telemetry_rejected{product="${product}"} ${rejected}\n`;
}
function instrumentHandler(handler){return async(req,res)=>{
 if(new global.URL(req.url,'http://localhost').pathname==='/metrics'){res.writeHead(200,{'Content-Type':'text/plain; version=0.0.4'});return res.end(metrics());}
 const route=routeOf(req.url),method=['GET','POST','PUT','DELETE','PATCH','OPTIONS','HEAD'].includes(req.method)?req.method:'OTHER',start=performance.now();inflight++;
 let done=false;const finish=()=>{if(done)return;done=true;inflight--;const key=JSON.stringify([method,route,String(res.statusCode)]);counts.set(key,(counts.get(key)||0)+1);
 const dt=(performance.now()-start)/1000,k=JSON.stringify([method,route]),d=durations.get(k)||{n:0,sum:0,b:buckets.map(()=>0)};d.n++;d.sum+=dt;buckets.forEach((v,i)=>{if(dt<=v)d.b[i]++;});durations.set(k,d);};
 res.once('finish',finish);res.once('close',finish);return handler(req,res);
};}
if(URL&&TOKEN)setInterval(()=>void flush(),5000).unref();
module.exports={emit,bindAnonymous,flush,metrics,instrumentHandler,routeOf};
