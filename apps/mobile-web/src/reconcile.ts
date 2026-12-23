import { chatBody, digest, flags, type Changes, type Delta, type Profile } from '@pocket-tavern/core';
import type { AppState } from './db.ts';

const isPC = (id:string)=>id.startsWith('st-');
function profileOf(s:AppState):Profile {
  const persona=s.personas.find(p=>p.isDefault)??s.personas[0];
  return { name:persona.name, description:persona.description,
    model:s.providers.find(p=>p.type==='gemini')?.selectedModel??'' };
}

export async function changes(s:AppState):Promise<Changes & {wantKey:boolean}> {
  const base=s.lan;
  const result:Changes & {wantKey:boolean}={known:base?.rev??{},chats:[],cards:[],books:[],presets:[],
    wantKey:!s.providers.some(p=>p.type==='gemini' && p.apiKey.trim())};
  // First fetch the PC catalogue so legacy .ptsync imports can be matched.
  if (!base) return result;
  for (const c of s.chats) {
    if (c.messages.length && await digest(chatBody(c))!==base.local[c.id]) result.chats.push(c);
  }
  for (const w of s.worldBooks) {
    if (await digest(flags(w))!==base.local[w.id]) result.books.push(w);
  }
  result.cards=s.characters.filter(c=>!isPC(c.id));
  result.presets=s.presets.filter(p=>!isPC(p.id) && p.id!=='preset_builtin_default');
  if (base.profile) {
    const next=profileOf(s);
    if (!base.profile.model) next.model='';
    if (JSON.stringify(next)!==JSON.stringify(base.profile)) result.profile={base:base.profile,next};
  }
  return result;
}

export async function applyDelta(s:AppState,d:Delta):Promise<AppState> {
  const first=!s.lan;
  const warnings=d.warnings.length?d.warnings:s.lan?.warnings??[];
  const local={...s.lan?.local};
  const rev={...s.lan?.rev,...d.rev};
  const aliases=new Map(Object.entries(d.aliases));
  const map=(id:string)=>aliases.get(id)??id;
  const characters=[...s.characters];
  for (const c of d.characters) {
    const i=characters.findIndex(x=>map(x.id)===c.id || (!isPC(x.id) && !!c.avatarDataUrl && x.avatarDataUrl===c.avatarDataUrl));
    if (i<0) characters.push(c);
    else { aliases.set(characters[i].id,c.id); characters[i]=c; }
  }
  const worldBooks=s.worldBooks.map(w=>({...w,boundCharacterIds:w.boundCharacterIds.map(map)}));
  for (const w of d.worldBooks) {
    const i=worldBooks.findIndex(x=>map(x.id)===w.id || (!isPC(x.id) && x.name===w.name &&
      x.boundCharacterIds[0]===w.boundCharacterIds[0]));
    if (i<0) worldBooks.push(w);
    else worldBooks[i]=w;
    local[w.id]=await digest(flags(w));
  }
  for (const w of worldBooks) if (d.aliases[w.id]===w.id) local[w.id]=await digest(flags(w));
  const presets=[...s.presets];
  for (const p of d.presets) {
    const i=presets.findIndex(x=>map(x.id)===p.id || (!isPC(x.id) && x.name===p.name &&
      JSON.stringify(x.prompts)===JSON.stringify(p.prompts)));
    if (i<0) presets.push(p);
    else {aliases.set(presets[i].id,p.id);presets[i]=p;}
  }
  const chats=s.chats.map(c=>({...c,id:map(c.id),characterId:map(c.characterId)}));
  for (const c of d.chats) {
    const i=chats.findIndex(x=>x.id===c.id || (!isPC(x.id) && x.characterId===c.characterId && x.title===c.title &&
      JSON.stringify(chatBody(x))===JSON.stringify(chatBody(c))));
    if (i<0) chats.push(c);
    else {aliases.set(chats[i].id,c.id);chats[i]=c;}
    local[c.id]=await digest(chatBody(c));
  }
  chats.sort((a,b)=>b.updatedAt-a.updatedAt);
  const activeCharacterId=s.activeCharacterId?map(s.activeCharacterId):d.activeCharacter;
  const activeChatId=s.activeChatId?map(s.activeChatId):chats.find(c=>c.characterId===activeCharacterId)?.id??null;
  const providers=s.providers.map(p=>{
    if (p.type!=='gemini') return p;
    const model=d.profile.model||p.selectedModel;
    // Never route a synced key to a custom URL from a restored backup.
    const apiKey=p.apiKey||(p.baseUrl==='https://generativelanguage.googleapis.com'?d.geminiKey:'')||'';
    return {...p,selectedModel:model,availableModels:[...new Set([model,...p.availableModels])],apiKey};
  });
  const personas=s.personas.map(p=>p.isDefault?{...p,name:d.profile.name,description:d.profile.description}:p);
  const activePresetId=first && s.activePresetId==='preset_builtin_default' && presets.some(p=>p.id===d.selectedPreset)
    ?d.selectedPreset:map(s.activePresetId);
  return {...s,characters,worldBooks,presets,chats,providers,personas,activeCharacterId,activeChatId,activePresetId,
    onboardingDone:true,lan:{rev,local,profile:d.profile,warnings}};
}
