import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { bridge } from './bridge.mjs';
import { Library } from './library.mjs';
import { createInitialState, createDemoCharacter } from '../apps/mobile-web/src/db.ts';
import { changes, applyDelta } from '../apps/mobile-web/src/reconcile.ts';
import { exchange, parsePair } from '../packages/core/src/index.ts';

function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pt-sync-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  for (const d of ['characters','chats','worlds','OpenAI Settings']) fs.mkdirSync(path.join(root,d));
  const settings=path.join(root,'settings.json');
  fs.writeFileSync(settings,JSON.stringify({username:'Alice',power_user:{},untouched:'keep',oai_settings:{chat_completion_source:'makersuite',google_model:'demo'}}));
  fs.writeFileSync(path.join(root,'secrets.json'),JSON.stringify({api_key_makersuite:[{active:true,value:'unit-test'}]}));
  const lib=new Library(root);
  const round=async state=>applyDelta(state,structuredClone(lib.reconcile(await changes(state))));
  return {root,settings,lib,round};
}
function msg(value) {
  return {role:'user',id:'x',createdAt:1000,activeSwipe:0,swipes:[{createdAt:1000,content:value}]};
}
async function seeded(round) {
  const phone=await round(createInitialState());
  const card=createDemoCharacter();
  phone.characters.push(card);
  phone.chats.push({id:'chat_1',title:'chat',characterId:card.id,messages:[msg('hello')],updatedAt:1,variables:{}});
  phone.activeCharacterId=card.id;
  phone.activeChatId='chat_1';
  return round(phone);
}
test('new phone card & chat, desktop edit, phone edit, preserved metadata, backups and idempotence', async t=>{
  const {root,round,lib,settings}=fixture(t);
  let mobile=await seeded(round);
  assert.equal(mobile.chats.length,1);
  assert.equal(mobile.activeChatId,mobile.chats[0].id);
  const file=[...lib.scan().docs.values()].find(x=>x.type==='chats').src.file;
  const rows=fs.readFileSync(file,'utf8').split('\n').map(JSON.parse);
  rows[1].mes='desktop';
  rows[1].extra={opaque:'preserved'};
  fs.writeFileSync(file,rows.map(x=>JSON.stringify(x)).join('\n'));
  mobile=await round(mobile);
  assert.equal(mobile.chats[0].messages[0].swipes[0].content,'desktop');
  mobile.chats[0].messages.push(msg('mobile'));
  mobile.personas[0].name='Bob';
  mobile.providers[0].selectedModel='new';
  const push=await changes(mobile);
  lib.reconcile(push); // drop the response
  mobile=await round(mobile);
  assert.equal(mobile.chats.length,1);
  const raw=fs.readFileSync(file,'utf8').split('\n').map(JSON.parse);
  assert.equal(raw[1].extra.opaque,'preserved');
  assert.equal(raw[2].mes,'mobile');
  assert.notEqual(raw[0].chat_metadata.integrity,rows[0].chat_metadata.integrity);
  const next=JSON.parse(fs.readFileSync(settings,'utf8'));
  assert.equal(next.username,'Bob');
  assert.equal(next.oai_settings.google_model,'new');
  assert.equal(next.untouched,'keep');
  assert.equal(fs.readdirSync(path.join(root,'backups','pocket-sync')).length,2);
  const noChange=await changes(mobile);
  assert.deepEqual(noChange.chats,[]);
  assert.deepEqual(noChange.cards,[]);
  assert.deepEqual(lib.reconcile(noChange).chats,[]);
  mobile.chats=[];
  assert.equal((await round(mobile)).chats.length,0);
  assert.ok(fs.existsSync(file));
});
test('simultaneous edits retain both branches, keep phone selection and tolerate replay',async t=>{
  const {round,lib}=fixture(t);
  const a=await seeded(round);
  const b=structuredClone(a);
  a.chats[0].messages.push(msg('left'));
  b.chats[0].messages.push(msg('right'));
  await round(a);
  const sent=await changes(b);
  lib.reconcile(sent);
  const result=await round(b);
  assert.equal(result.chats.length,2);
  assert.equal(result.chats.find(c=>c.id===result.activeChatId).messages[1].swipes[0].content,'right');
  assert.deepEqual(result.chats.map(c=>c.messages[1].swipes[0].content).sort(),['left','right']);
  assert.equal(result.lan.warnings.length,1);
  assert.equal((await round(result)).chats.length,2);
});
test('private address, sealed transport, opt-in credential, wrong key and replay rejected',async t=>{
  const {root}=fixture(t);
  const key=randomBytes(16).toString('hex');
  assert.throws(()=>parsePair('PT1:8.8.8.8:'+key));
  const pair=parsePair('PT1:192.168.1.4:'+key);
  const server=bridge({host:'127.0.0.1',mask:0xffffffff,key,root,includeKey:true});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  let replay;
  const transport=async(url,init)=>{
    const target='http://127.0.0.1:'+server.address().port+new URL(url).pathname;
    const res=await fetch(target,init);
    if (init.body) {
      assert.ok(!init.body.includes('known'));
      assert.ok(!(await res.clone().text()).includes('unit-test'));
      replay=()=>fetch(target,init);
    }
    return res;
  };
  const initial=await changes(createInitialState());
  const send=p=>exchange(p,initial,new AbortController().signal,transport);
  assert.equal((await send(pair)).geminiKey,'unit-test');
  assert.equal((await replay()).status,403);
  await assert.rejects(()=>send({...pair,key:'0'.repeat(32)}));
  assert.equal(new Library(root).reconcile(initial).geminiKey,undefined);
});
