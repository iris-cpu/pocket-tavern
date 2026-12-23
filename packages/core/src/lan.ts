import type { CharacterCard, ChatSession, WorldBook, Preset } from './types.ts';

export type Pair = { host: string; key: string };
export type Library = {
  characters: CharacterCard[]; chats: ChatSession[]; worldBooks: WorldBook[]; presets: Preset[];
};
export type Profile = { name: string; description: string; model: string };
export type Tracking = {
  rev: Record<string, string>;
  local: Record<string, string>;
  profile?: Profile;
  warnings?: string[];
};
export interface Changes {
  known: Record<string,string>;
  chats: ChatSession[];
  cards: CharacterCard[];
  books: WorldBook[];
  presets: Preset[];
  profile?: { base: Profile; next: Profile };
}
export interface Delta extends Library {
  rev: Record<string,string>;
  aliases: Record<string,string>;
  profile: Profile;
  selectedPreset: string;
  activeCharacter: string | null;
  activeChat: string | null;
  geminiKey?: string;
  warnings: string[];
}

export function parsePair(input: string): Pair {
  const [,host,key] = /^PT1:([\d.]+):([a-f\d]{32})$/i.exec(input.trim()) ?? [];
  if (!host || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
      || host.split('.').length !== 4 || host.split('.').some(n=>!n || String(Number(n)) !== n || Number(n)>255))
    throw Error('请使用电脑同步窗口中的配对码');
  return {host, key:key.toLowerCase()};
}

function b64(bytes: Uint8Array) {
  const chunks = [];
  for (let i=0;i<bytes.length;i+=16384) chunks.push(String.fromCharCode(...bytes.subarray(i,i+16384)));
  return btoa(chunks.join(''));
}
const unb64 = (s:string) => Uint8Array.from(atob(s), c=>c.charCodeAt(0));
const encode = (s:string) => new TextEncoder().encode(s);
async function aes(key:string) {
  if (!/^[a-f\d]{32}$/i.test(key)) throw Error('配对码无效');
  return crypto.subtle.importKey('raw', Uint8Array.from(key.match(/../g)!, x=>parseInt(x,16)), 'AES-GCM', false, ['encrypt','decrypt']);
}
export async function seal(key:string, scope:string, data:unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const buf = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encode(scope)},await aes(key),encode(JSON.stringify(data)));
  return {iv:b64(iv), data:b64(new Uint8Array(buf))};
}
export async function openBox<T>(key:string, scope:string, box:{iv:string;data:string}):Promise<T> {
  const buf = await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(box.iv),additionalData:encode(scope)},await aes(key),unb64(box.data));
  return JSON.parse(new TextDecoder().decode(buf));
}

// The desktop may add swipe metadata and assign new message IDs on save.
export function chatBody(c:ChatSession) {
  return c.messages.map(m=>[m.role,m.activeSwipe,m.swipes.map(s=>[s.content,s.reasoning||''])]);
}
export function flags(b:WorldBook) {
  return b.entries.map(e=>[String(e.uid),e.enabled]);
}
export async function digest(data:unknown) {
  return b64(new Uint8Array(await crypto.subtle.digest('SHA-256',encode(JSON.stringify(data)))));
}
export async function exchange(pair:Pair, changes:Changes, signal:AbortSignal, transport = fetch):Promise<Delta> {
  const {host,key}=parsePair('PT1:'+pair.host+':'+pair.key);
  const origin = 'http://'+host+':18998';
  const options:RequestInit = {signal, credentials:'omit', redirect:'error', cache:'no-store'};
  const challenge = await transport(origin+'/challenge', options);
  if (!challenge.ok) throw Error('电脑同步工具未就绪');
  const {nonce} = await challenge.json();
  if (!/^[a-f0-9]{32}$/.test(nonce)) throw Error('请核对电脑地址');
  const request = crypto.randomUUID();
  const box = await seal(key,'send:'+nonce+':'+request,changes);
  const res = await transport(origin+'/sync',{...options,method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({nonce,request,...box})});
  if (res.status===403) throw Error('配对失效，请重新扫描电脑二维码');
  if (res.status===413) throw Error('本次改动过大，请分批导入');
  if (!res.ok) throw Error('电脑忙或存档正在更新，稍后自动重试');
  return openBox<Delta>(key,'reply:'+nonce+':'+request,await res.json());
}
