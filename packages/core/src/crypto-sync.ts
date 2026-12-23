import type { ChatMessage, ChatSession } from './types.ts';

export interface EncryptedEnvelope {
  version: 1;
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
  createdAt: number;
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  if (typeof btoa === 'function') return btoa(bin);
  const globalBuf = (globalThis as Record<string, unknown>).Buffer as
    | { from(b: Uint8Array): { toString(enc: string): string } }
    | undefined;
  return globalBuf ? globalBuf.from(bytes).toString('base64') : '';
}

function fromBase64(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const globalBuf = (globalThis as Record<string, unknown>).Buffer as
    | { from(s: string, enc: string): Uint8Array }
    | undefined;
  return globalBuf ? new Uint8Array(globalBuf.from(b64, 'base64')) : new Uint8Array();
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('当前环境不支持 WebCrypto 加密（请通过 HTTPS、localhost 或 Capacitor 原生 App 打开以使用端到端加密同步）');
  }
  const keyMaterial = await subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptSyncPayload(data: unknown, passphrase: string): Promise<EncryptedEnvelope> {
  if (!passphrase || passphrase.length < 4) {
    throw new Error('同步密码至少需要 4 位字符');
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const iterations = 120_000;
  const key = await deriveKey(passphrase, salt, iterations);

  const plaintext = new TextEncoder().encode(JSON.stringify(data));
  const cipherBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintext,
  );

  return {
    version: 1,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(cipherBuf)),
    createdAt: Date.now(),
  };
}

export async function decryptSyncPayload<T = unknown>(
  envelope: EncryptedEnvelope,
  passphrase: string,
): Promise<T> {
  if (envelope.version !== 1 || envelope.alg !== 'AES-256-GCM') {
    throw new Error('不支持的同步加密包版本');
  }
  const salt = fromBase64(envelope.salt);
  const iv = fromBase64(envelope.iv);
  const cipherBytes = fromBase64(envelope.ciphertext);
  const key = await deriveKey(passphrase, salt, envelope.iterations || 120_000);

  try {
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      cipherBytes as BufferSource,
    );
    return JSON.parse(new TextDecoder('utf-8').decode(plainBuf)) as T;
  } catch {
    throw new Error('解密失败：同步密码不正确或文件已损坏');
  }
}

/** Export a chat session to SillyTavern-compatible .jsonl format */
export function exportChatToStJsonl(
  session: ChatSession,
  charName: string,
  userName: string,
): string {
  const header = JSON.stringify({
    user_name: userName,
    character_name: charName,
    create_date: new Date(session.updatedAt).toISOString(),
  });

  const rows = session.messages.map((m) =>
    JSON.stringify({
      name: m.role === 'user' ? userName : charName,
      is_user: m.role === 'user',
      is_system: m.role === 'system',
      send_date: m.createdAt,
      mes: m.swipes[m.activeSwipe]?.content ?? '',
      swipes: m.swipes.map((s) => s.content),
      swipe_id: m.activeSwipe,
    }),
  );

  return [header, ...rows].join('\n');
}

/** Import a SillyTavern .jsonl chat file into ChatMessage[] */
export function importChatFromStJsonl(jsonl: string): ChatMessage[] {
  const lines = jsonl
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const messages: ChatMessage[] = [];
  for (let i = 0; i < lines.length; i++) {
    try {
      const obj = JSON.parse(lines[i]) as Record<string, unknown>;
      // Skip ST header line
      if (i === 0 && 'user_name' in obj && !('mes' in obj)) continue;
      const role: ChatMessage['role'] = obj.is_system
        ? 'system'
        : obj.is_user
          ? 'user'
          : 'assistant';
      const swipesRaw = Array.isArray(obj.swipes) ? obj.swipes.map(String) : [String(obj.mes ?? '')];
      const activeSwipe =
        typeof obj.swipe_id === 'number' && obj.swipe_id >= 0 && obj.swipe_id < swipesRaw.length
          ? obj.swipe_id
          : 0;
      const ts = typeof obj.send_date === 'number' ? obj.send_date : Date.now() + i;
      messages.push({
        id: `msg_${ts}_${i}`,
        role,
        swipes: swipesRaw.map((c) => ({ content: c, createdAt: ts })),
        activeSwipe,
        createdAt: ts,
      });
    } catch {
      // Skip malformed line
    }
  }
  return messages;
}
