import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { request as httpRequest } from 'node:http';
let starting;
const base = 'http://127.0.0.1:8796';
async function ensure() {
  const config = JSON.parse(await readFile(new URL('./feudal-exact-project.json', import.meta.url), 'utf8'));
  try { const h = await fetch(base + '/health', {signal:AbortSignal.timeout(1000)}).then(r=>r.json()); if (h.project.replaceAll('\\','/').toLowerCase() === config.project.replaceAll('\\','/').toLowerCase()) return; throw new Error('精确内核端口已由另一个项目占用'); }
  catch (e) { if (e.message.includes('另一个项目')) throw e; }
  starting ??= (async () => {
    const child = spawn(config.python, [fileURLToPath(new URL('./feudal-exact-kernel.py', import.meta.url)), '--project', config.project], {windowsHide:true, stdio:'ignore'});
    let error; child.on('error', e => { error=e; });
    for (let i=0;i<60;i++) { if(error)throw error; try { const r=await fetch(base+'/health',{signal:AbortSignal.timeout(500)}); if(r.ok)return; } catch {} await new Promise(r=>setTimeout(r,250)); }
    throw new Error('精确几何内核启动超时');
  })().finally(()=>{starting=undefined;});
  await starting;
}
export async function handleFeudalExact(req,res) {
  if (!req.url?.startsWith('/api/feudal-exact/')) return false;
  try {
    await ensure();
    const path=req.url.slice('/api/feudal-exact'.length);
    if (!/^\/(health|manifest|part\/[a-f0-9]{20}|export\/[a-f0-9]{20})$/.test(path)) throw new Error('精确建模请求无效');
    const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>2_000_000)throw new Error('请求过大');chunks.push(c);}
    await new Promise((resolve,reject)=>{
      const body=Buffer.concat(chunks);
      const upstream=httpRequest(base+path,{method:req.method,headers:{'Content-Type':'application/json','Content-Length':body.length},timeout:120000},response=>{
        res.writeHead(response.statusCode||502,{'Content-Type':'application/json; charset=utf-8','Content-Encoding':response.headers['content-encoding']||'identity'});
        response.on('error',reject);response.on('end',resolve);response.pipe(res);
      });
      upstream.on('error',reject);upstream.on('timeout',()=>upstream.destroy(new Error('精确运算超时')));upstream.end(body);
    });
  } catch(e){res.writeHead(500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:String(e.message||e)}));}
  return true;
}
