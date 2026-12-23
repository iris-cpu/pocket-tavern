import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { parseCharacterPng, parsePresetJson, normalizeWorldBookEntries, chatBody, flags } from '../packages/core/src/index.ts';

const hash = value => createHash('sha256').update(value).digest('hex');
const id = (...fields) => 'st-'+hash(JSON.stringify(fields)).slice(0,32);
const json = value => JSON.stringify(value);
const same = (a,b) => json(a)===json(b);
const check = ok => { if (!ok) throw Error('Invalid or changed document'); };
const stem = f => path.parse(f).name;
const files = (dir,ext) => fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isFile() && e.name.endsWith(ext)).map(e=>e.name);
const parse = text => JSON.parse(text.replace(/^\uFEFF/,''));
const time = (v, fallback) => (typeof v==='number' ? v : Date.parse(v)) || fallback;
const validId = v => typeof v==='string' && /^[a-z0-9_-]{1,120}$/i.test(v) && !Object.hasOwn(Object.prototype,v);

function readChat(text, card, filename, modified) {
  const rows = text.split(/\r?\n/).filter(s=>s.trim()).map(parse);
  const header = rows[0] && !('mes' in rows[0]) ? rows.shift() : {chat_metadata:{}};
  const key = id('chat',card.id,filename);
  const messages = rows.map((r,i)=>{
    check(typeof r.mes==='string');
    const createdAt = time(r.send_date,modified-rows.length+i);
    const list = r.swipes?.length ? [...r.swipes] : [r.mes];
    const activeSwipe = Number.isInteger(r.swipe_id) && r.swipe_id>=0 && r.swipe_id<list.length ? r.swipe_id : 0;
    list[activeSwipe]=r.mes;
    const swipes = list.map((content,n)=>{
      const info = r.swipe_info?.[n];
      const reasoning = (n===activeSwipe ? r.extra?.reasoning : null) ?? info?.extra?.reasoning;
      return {content:String(content),createdAt:time(info?.send_date,createdAt),
        ...(typeof reasoning==='string' && reasoning ? {reasoning} : {})};
    });
    return {id:id(key,i,r.send_date),role:r.is_system?'system':r.is_user?'user':'assistant',createdAt,activeSwipe,swipes};
  });
  const variables=Object.fromEntries(Object.entries(header.chat_metadata?.variables??{}).filter(([,v])=>typeof v==='string'));
  return {header,rows,chat:{id:key,characterId:card.id,title:stem(filename),messages,variables,updatedAt:modified}};
}

function writeChat(chat, old, card, user) {
  const header = structuredClone(old?.header ?? {user_name:user,character_name:card.name,chat_metadata:{}});
  header.chat_metadata ??= {};
  // A desktop tab which loaded the previous file must reload before saving it.
  header.chat_metadata.integrity = randomUUID();
  const prior = new Map(old?.chat.messages.map((m,i)=>[m.id,old.rows[i]]));
  const rows = chat.messages.map(m=>{
    check(['user','assistant','system'].includes(m.role) && Array.isArray(m.swipes) && Number.isInteger(m.activeSwipe) && m.swipes[m.activeSwipe]);
    const previous = prior.get(m.id);
    const row = structuredClone(previous ?? {name:m.role==='user'?user:card.name,is_user:m.role==='user',is_system:m.role==='system',extra:{}});
    const orig = previous?.swipe_id ?? 0;
    const info = m.swipes.map((s,n)=>{
      check(typeof s.content==='string' && Number.isFinite(s.createdAt));
      const meta = structuredClone(previous?.swipe_info?.[n] ?? {});
      meta.send_date ??= new Date(s.createdAt).toISOString();
      meta.extra = structuredClone((n===orig && previous?.extra) || meta.extra || {});
      if (typeof s.reasoning==='string') meta.extra.reasoning=s.reasoning;
      return meta;
    });
    const cur = info[m.activeSwipe];
    Object.assign(row,{mes:m.swipes[m.activeSwipe].content,send_date:cur.send_date,extra:cur.extra});
    if (m.role==='assistant' || previous?.swipes || info.length>1)
      Object.assign(row,{swipes:m.swipes.map(s=>s.content),swipe_info:info,swipe_id:m.activeSwipe});
    return row;
  });
  return [header,...rows].map(json).join('\n');
}

function cardBytes(c) {
  if (c.avatarDataUrl?.startsWith('data:image/png;base64,')) {
    const bytes=Buffer.from(c.avatarDataUrl.slice(22),'base64');
    check(parseCharacterPng(bytes).character.name===c.name);
    return bytes;
  }
  // Supply a small PNG container for JSON-only cards.
  const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  const data={name:c.name,description:c.description,personality:c.personality,scenario:c.scenario,
    first_mes:c.firstMes,alternate_greetings:c.alternateGreetings,mes_example:c.mesExample,
    system_prompt:c.systemPrompt,post_history_instructions:c.postHistoryInstructions,creator:c.creator,tags:c.tags};
  const encoded=Buffer.from(json({...data,spec:'chara_card_v2',spec_version:'2.0',data})).toString('base64');
  const chunk=Buffer.from('tEXtchara\0'+encoded,'latin1'),len=Buffer.alloc(4),sum=Buffer.alloc(4);
  len.writeUInt32BE(chunk.length-4);
  sum.writeUInt32BE(crc32(chunk));
  return Buffer.concat([image.subarray(0,-12),len,chunk,sum,image.subarray(-12)]);
}

function presetFile(p) {
  return {temperature:p.temperature,top_p:p.topP,top_k:p.topK,openai_max_tokens:p.maxTokens,openai_max_context:p.maxContext,
    show_thoughts:p.showThoughts,reasoning_effort:p.reasoningEffort,squash_system_messages:p.squashSystemMessages,
    function_calling:p.functionCalling,prompts:p.prompts,prompt_order:[{character_id:100001,order:p.promptOrder}],
    extensions:{regex_scripts:p.regexScripts}};
}

export class Library {
  constructor(root, includeKey=false) {
    this.root=fs.realpathSync(root);
    this.includeKey=includeKey;
    this.cache=new Map();
  }
  file(...parts) {
    let current=this.root;
    for (const part of parts) {
      check(typeof part==='string' && part && !/[/\\:\0]/.test(part) && !/^\.+$/.test(part));
      current=path.join(current,part);
      check(!fs.lstatSync(current,{throwIfNoEntry:false})?.isSymbolicLink());
    }
    return current;
  }
  load(file, decode) {
    const s=fs.statSync(file,{bigint:true});
    const stamp=[s.ino,s.mtimeNs,s.ctimeNs,s.size].join('.');
    let obj=this.cache.get(file);
    if (!obj || obj.stamp!==stamp) {
      const bytes=fs.readFileSync(file);
      obj={stamp,rev:hash(bytes),file,value:decode(bytes,Number(s.mtimeMs))};
      this.cache.set(file,obj);
    }
    return obj;
  }
  // Only replace the exact bytes observed during reconciliation. No deletes.
  save(file, bytes, before) {
    if (!before) {
      fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});
      return;
    }
    const buf=fs.readFileSync(file);
    check(hash(buf)===before);
    const backups=this.file('backups','pocket-sync');
    fs.mkdirSync(backups,{recursive:true});
    const backup=this.file('backups','pocket-sync',hash(path.relative(this.root,file)).slice(0,16)+'-'+before+'.bak');
    if (!fs.existsSync(backup)) fs.writeFileSync(backup,buf,{flag:'wx',mode:0o600});
    const tmp=file+'.'+randomUUID()+'.tmp';
    try {
      fs.writeFileSync(tmp,bytes,{flag:'wx',mode:0o600});
      check(hash(fs.readFileSync(file))===before);
      fs.renameSync(tmp,file);
    } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
    this.cache.delete(file);
  }

  scan() {
    const docs=new Map();
    const add=(type,doc,src,extra={})=>docs.set(doc.id,{type,doc,src,...extra});
    const getJSON=(...p)=>this.load(this.file(...p),bytes=>parse(bytes.toString()));
    const settings=getJSON('settings.json');
    const s=settings.value, o=s.oai_settings??{}, power=s.power_user??{};
    const profile={name:s.username||'旅人',description:power.persona_description??'',model:o.chat_completion_source==='makersuite'?o.google_model||'':''};
    const selected=o.preset_settings_openai;
    let activeCharacter=null,activeChat=null,last=-1;
    const globals=new Set(s.world_info_settings?.world_info?.globalSelect??[]);
    const books = new Set(files(this.file('worlds'),'.json').map(stem));
    const addBook=(name,card,embedded,source)=>{
      const key=id('book',name,card?.id);
      const src=books.has(name)?getJSON('worlds',name+'.json'):source;
      const entries=src===source?embedded.entries:normalizeWorldBookEntries(src.value.entries);
      add('worldBooks',{id:key,name,entries,boundCharacterIds:card?[card.id]:[],updatedAt:0},src,{editable:src!==source});
      if (card) card.boundWorldBookIds.push(key);
    };
    for (const f of files(this.file('characters'),'.png')) {
      const src=this.load(this.file('characters',f),bytes=>parseCharacterPng(bytes));
      const c={...src.value.character,id:id('card',f),boundWorldBookIds:[],updatedAt:0};
      const w=src.value.embeddedWorldBook;
      if (w && !globals.has(w.name)) addBook(w.name,c,w,src);
      const folder=stem(f);
      add('characters',c,src,{folder});
      if (s.active_character===f) activeCharacter=c.id;
      const dir=this.file('chats',folder);
      if (!fs.existsSync(dir)) continue;
      for (const name of files(dir,'.jsonl')) {
        const raw=this.load(this.file('chats',folder,name),(buf,t)=>readChat(buf.toString(),c,name,t));
        const chat=raw.value.chat;
        if (!chat.messages.length) continue;
        add('chats',chat,raw);
        if (activeCharacter===c.id && chat.updatedAt>last) {activeChat=chat.id; last=chat.updatedAt;}
      }
    }
    for (const name of globals) if (books.has(name)) addBook(name);
    const presets=new Set(files(this.file('OpenAI Settings'),'.json').map(stem));
    if (selected && o.prompts) presets.add(selected);
    for (const name of presets) {
      const live=name===selected && o.prompts;
      const src=live?settings:getJSON('OpenAI Settings',name+'.json');
      const p=parsePresetJson(live?o:src.value,name);
      const doc={...p,id:id('preset',name),name,updatedAt:0};
      add('presets',doc,{...src,rev:hash(json(doc))});
    }
    let geminiKey;
    if (this.includeKey && o.chat_completion_source==='makersuite' && !o.reverse_proxy) {
      const keys=getJSON('secrets.json').value.api_key_makersuite;
      geminiKey=typeof keys==='string'?keys:keys?.find(k=>k.active===true)?.value;
    }
    return {docs,profile,settings,selectedPreset:id('preset',selected),activeCharacter,activeChat,geminiKey};
  }


  reconcile(input) {
    const {known,cards,chats,books,presets,profile}=input;
    check(known && [cards,chats,books,presets].every(Array.isArray));
    const aliases=Object.create(null),warnings=[],refresh=new Set();
    let snapshot=this.scan();
    const label=(s)=>String(s).replace(/[<>:"/\\|?*\x00-\x1F]/g,'_').slice(0,45).trim()||'手机';
    for (const c of cards) {
      check(validId(c.id) && !c.id.startsWith('st-'));
      const bytes=cardBytes(c);
      const existing=[...snapshot.docs.values()].find(d=>d.type==='characters' && d.src.rev===hash(bytes));
      const name='PT-'+hash(bytes).slice(0,20)+'.png';
      if (!existing) this.save(this.file('characters',name),bytes);
      aliases[c.id]=existing?.doc.id??id('card',name);
      if (!existing) snapshot=this.scan();
    }
    for (const p of presets) {
      check(validId(p.id) && !p.id.startsWith('st-'));
      const portable=presetFile(p);
      parsePresetJson(portable);
      const name='PT-'+label(p.name)+'-'+hash(p.id).slice(0,10);
      const key=id('preset',name);
      if (!snapshot.docs.has(key)) this.save(this.file('OpenAI Settings',name+'.json'),json(portable));
      aliases[p.id]=key;
    }
    for (const c of chats) {
      check(validId(c.id) && c.messages?.length);
      const card=snapshot.docs.get(aliases[c.characterId]??c.characterId);
      if (card?.type!=='characters') { warnings.push('找不到对应角色，聊天已留在手机'); continue; }
      const old=snapshot.docs.get(c.id);
      if (old) {
        check(old.type==='chats' && old.doc.characterId===card.doc.id);
        if (same(chatBody(c),chatBody(old.doc))) continue;
        if (known[c.id]===old.src.rev) {
          const bytes=writeChat(c,old.src.value,card.doc,snapshot.profile.name);
          this.save(old.src.file,bytes,old.src.rev);
          continue;
        }
      }
      const conflict=!!old || c.id.startsWith('st-');
      const tag=hash(json([c.id,chatBody(c)])).slice(0,16);
      const name=(conflict?'PT-分支-':'PT-手机-')+tag+'.jsonl';
      const key=id('chat',card.doc.id,name);
      fs.mkdirSync(this.file('chats',card.folder),{recursive:true});
      if (!snapshot.docs.has(key)) this.save(this.file('chats',card.folder,name),writeChat(c,old?.src.value,card.doc,snapshot.profile.name));
      aliases[c.id]=key;
      if (conflict) warnings.push('聊天两端都有改动，已保留电脑原版和手机分支');
    }
    for (const book of books) {
      check(validId(book.id));
      const owner=aliases[book.boundCharacterIds[0]]??book.boundCharacterIds[0];
      const doc=snapshot.docs.get(book.id)??snapshot.docs.get(id('book',book.name,owner));
      if (!doc || doc.type!=='worldBooks') {
        const name='PT-'+label(book.name)+'-'+hash(book.id).slice(0,10);
        const file=this.file('worlds',name+'.json');
        const entries=Object.fromEntries(book.entries.map((e,n)=>[n,{...e,uid:n,key:e.keys,keysecondary:e.secondaryKeys,disable:!e.enabled}]));
        if (!fs.existsSync(file)) this.save(file,json({entries}));
        else if (known[book.id]===hash(fs.readFileSync(file))) this.save(file,json({entries}),known[book.id]);
        else if (!same(parse(fs.readFileSync(file,'utf8')).entries,entries)) {
          warnings.push('独立世界书有冲突，电脑和手机各自保留'); continue;
        }
        warnings.push('独立世界书已保存到电脑，需在酒馆手动绑定');
        aliases[book.id]=book.id;
        refresh.add(book.id);
        continue;
      }
      if (book.id!==doc.doc.id) aliases[book.id]=doc.doc.id;
      if (same(flags(book),flags(doc.doc))) continue;
      if (known[book.id]!==doc.src.rev || !doc.editable) {
        refresh.add(doc.doc.id);
        warnings.push('世界书有冲突或仅内嵌于卡中，保留电脑文件'); continue;
      }
      const raw=structuredClone(doc.src.value);
      const wanted=new Map(flags(book));
      for (const [idx,e] of Object.entries(raw.entries)) {
        const uid=String(e.uid??e.id??idx);
        if (!wanted.has(uid)) continue;
        const on=wanted.get(uid);
        check(typeof on==='boolean');
        e.disable=!on;
        if ('enabled' in e) e.enabled=on;
      }
      this.save(doc.src.file,json(raw),doc.src.rev);
    }
    if (profile) {
      const s=structuredClone(snapshot.settings.value);
      let dirty=false;
      for (const field of ['name','description','model']) {
        const next=profile.next[field], current=snapshot.profile[field];
        if (next===profile.base[field] || current===next) continue;
        if (profile.base[field]!==current || (field==='model' && !current)) {
          warnings.push('人设或模型同时修改，沿用电脑设置'); continue;
        }
        check(typeof next==='string' && next.length<=65536);
        if (field==='model') s.oai_settings.google_model=next;
        if (field==='name') {
          s.username=next;
          if (Object.hasOwn(s.power_user.personas??{},s.user_avatar)) s.power_user.personas[s.user_avatar]=next;
        }
        if (field==='description') {
          s.power_user.persona_description=next;
          const person=s.power_user.persona_descriptions?.[s.user_avatar];
          if (person) person.description=next;
        }
        dirty=true;
      }
      if (dirty) this.save(snapshot.settings.file,json(s),snapshot.settings.rev);
    }
    const {docs,geminiKey,...meta}=this.scan();
    const reply={characters:[],worldBooks:[],presets:[],chats:[],aliases,warnings,rev:{},
      profile:meta.profile,selectedPreset:meta.selectedPreset,activeCharacter:meta.activeCharacter,activeChat:meta.activeChat,
      ...(input.wantKey && geminiKey?{geminiKey}:{})};
    for (const book of books) if (aliases[book.id]===book.id) {
      const file=this.file('worlds','PT-'+label(book.name)+'-'+hash(book.id).slice(0,10)+'.json');
      reply.rev[book.id]=hash(fs.readFileSync(file));
    }
    for (const [key,{type,doc,src}] of docs) {
      reply.rev[key]=src.rev;
      if (known[key]!==src.rev || refresh.has(key) || Object.values(aliases).includes(key)) reply[type].push(doc);
    }
    return reply;
  }
}
