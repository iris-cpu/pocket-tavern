import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Library } from './library.mjs';
import { openBox, seal, parsePair } from '../packages/core/src/index.ts';

export function bridge({root,key,host,mask,includeKey,report=()=>{}}) {
  const lib=new Library(root,includeKey);
  const pending=new Map();
  const network=ip=>ip.split('.').reduce((a,x)=>a*256+Number(x),0)&mask;
  const server=http.createServer({requestTimeout:30000,headersTimeout:10000},async(req,res)=>{
    const send=(code,value={})=>{
      res.writeHead(code,{'Cache-Control':'no-store','Content-Type':'application/json','X-Content-Type-Options':'nosniff'});
      res.end(JSON.stringify(value));
    };
    if (req.headers.host!==host+':'+server.address().port || network(req.socket.remoteAddress)!==network(host)) return send(403);
    if (req.method==='GET' && req.url==='/challenge') {
      const nonce=randomBytes(16).toString('hex');
      if (pending.size>=128) pending.delete(pending.keys().next().value);
      pending.set(nonce,Date.now()+60000);
      return send(200,{nonce});
    }
    if (req.method!=='POST' || req.url!=='/sync') return send(404);
    let changes,scope;
    try {
      let length=0;
      const chunks=[];
      for await (const chunk of req) {
        length+=chunk.length;
        if (length>48*1024*1024) return send(413);
        chunks.push(chunk);
      }
      const box=JSON.parse(Buffer.concat(chunks).toString());
      const expires=pending.get(box.nonce);
      pending.delete(box.nonce);
      if (!expires || expires<Date.now() || typeof box.request!=='string' || box.request.length!==36) return send(403);
      scope=box.nonce+':'+box.request;
      changes=await openBox(key,'send:'+scope,box);
    } catch { return send(403); }
    try {
      const result=lib.reconcile(changes);
      const encrypted=await seal(key,'reply:'+scope,result);
      send(200,encrypted);
      report({event:'synced',documents:Object.keys(result.rev).length,warnings:result.warnings.length});
    } catch { report({event:'busy'}); send(409); }
  });
  server.maxConnections=8;
  server.setTimeout(35000,s=>s.destroy());
  return server;
}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const report=m=>process.stdout.write(JSON.stringify(m)+'\n');
  const root=fileURLToPath(new URL('../../SillyTavern/data/default-user/',import.meta.url));
  process.stdin.once('data',buf=>{
    const config=JSON.parse(buf.toString());
    const {host,key}=parsePair(config.code);
    const server=bridge({host,key,root,mask:config.mask,includeKey:config.includeKey===true,report});
    server.on('error',()=>{report({event:'error'});process.exitCode=1;});
    server.listen(18998,host,()=>report({event:'ready'}));
    process.stdin.on('end',()=>process.exit(0));
    process.stdin.resume();
  });
}
