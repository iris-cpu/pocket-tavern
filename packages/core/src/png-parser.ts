import type { CharacterCard, WorldBook, WorldBookEntry } from './types.ts';

export interface ParsedCardBundle {
  character: CharacterCard;
  embeddedWorldBook?: WorldBook;
  warnings: string[];
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'id_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function bytesToLatin1(bytes: Uint8Array): string {
  let out = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return out;
}

function decodeBase64Utf8(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }
  // Node fallback without importing node:buffer
  const globalBuf = (globalThis as Record<string, unknown>).Buffer as
    | { from(s: string, enc: string): Uint8Array }
    | undefined;
  if (globalBuf) {
    return new TextDecoder('utf-8').decode(globalBuf.from(clean, 'base64'));
  }
  throw new Error('Base64 decoder unavailable in current runtime');
}

function encodeBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    return btoa(bytesToLatin1(bytes));
  }
  const globalBuf = (globalThis as Record<string, unknown>).Buffer as
    | { from(b: Uint8Array): { toString(enc: string): string } }
    | undefined;
  if (globalBuf) {
    return globalBuf.from(bytes).toString('base64');
  }
  return '';
}

function isWebP(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  );
}

function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

function normalizeRole(role: unknown): 'system' | 'user' | 'assistant' {
  if (role === 1 || role === 'user') return 'user';
  if (role === 2 || role === 'assistant') return 'assistant';
  return 'system';
}

function parsePosition(pos: unknown, extPos: unknown): number {
  if (typeof extPos === 'number') return extPos;
  if (typeof pos === 'number') return pos;
  if (pos === 'before_char') return 0;
  if (pos === 'after_char') return 1;
  return 0;
}

export function normalizeWorldBookEntries(rawEntries: unknown): WorldBookEntry[] {
  const list: Record<string, unknown>[] = Array.isArray(rawEntries)
    ? rawEntries
    : rawEntries && typeof rawEntries === 'object'
      ? Object.values(rawEntries as Record<string, Record<string, unknown>>)
      : [];

  return list.map((e, idx) => {
    const ext = (e.extensions as Record<string, unknown> | undefined) ?? {};
    const keysRaw = e.keys ?? e.key ?? [];
    const secRaw = e.secondary_keys ?? e.keysecondary ?? [];
    const keys = Array.isArray(keysRaw)
      ? keysRaw.map(String).filter(Boolean)
      : typeof keysRaw === 'string'
        ? keysRaw.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
    const secondaryKeys = Array.isArray(secRaw)
      ? secRaw.map(String).filter(Boolean)
      : typeof secRaw === 'string'
        ? secRaw.split(',').map((s) => s.trim()).filter(Boolean)
        : [];

    const enabled =
      typeof e.enabled === 'boolean'
        ? e.enabled
        : typeof e.disable === 'boolean'
          ? !e.disable
          : true;

    return {
      uid: (e.uid ?? e.id ?? idx) as number | string,
      keys,
      secondaryKeys,
      comment: String(e.comment ?? e.name ?? `词条 ${idx + 1}`),
      content: String(e.content ?? ''),
      enabled,
      constant: Boolean(e.constant),
      selective: Boolean(e.selective),
      order: Number(e.insertion_order ?? e.order ?? 100),
      position: parsePosition(e.position, ext.position),
      depth: Number(ext.depth ?? e.depth ?? 4),
      role: normalizeRole(ext.role ?? e.role),
      scanDepth: (ext.scan_depth ?? e.scanDepth ?? null) as number | null,
      caseSensitive: Boolean(ext.case_sensitive ?? e.caseSensitive ?? false),
      matchWholeWords: Boolean(ext.match_whole_words ?? e.matchWholeWords ?? false),
      probability: Number(ext.probability ?? e.probability ?? 100),
      excludeRecursion: Boolean(ext.exclude_recursion ?? e.excludeRecursion ?? false),
      preventRecursion: Boolean(ext.prevent_recursion ?? e.preventRecursion ?? false),
    };
  });
}

export function parseCharacterJson(
  raw: Record<string, unknown>,
  avatarDataUrl?: string,
): ParsedCardBundle {
  const warnings: string[] = [];
  const data = (raw.data && typeof raw.data === 'object'
    ? raw.data
    : raw) as Record<string, unknown>;

  const name = String(data.name ?? raw.name ?? '未命名角色').trim() || '未命名角色';
  const charId = uid();

  const altGreetingsRaw = data.alternate_greetings;
  const alternateGreetings = Array.isArray(altGreetingsRaw)
    ? altGreetingsRaw.map(String).filter((s) => s.trim().length > 0)
    : [];

  let embeddedWorldBook: WorldBook | undefined;
  const boundWorldBookIds: string[] = [];
  const rawBook = data.character_book as Record<string, unknown> | undefined;

  if (rawBook && rawBook.entries) {
    const entries = normalizeWorldBookEntries(rawBook.entries);
    if (entries.length > 0) {
      const wbId = uid();
      embeddedWorldBook = {
        id: wbId,
        name: String(rawBook.name ?? name),
        entries,
        // Isolated to this character by default — NEVER pollutes global!
        boundCharacterIds: [charId],
        updatedAt: Date.now(),
      };
      boundWorldBookIds.push(wbId);
    }
  }

  const character: CharacterCard = {
    id: charId,
    name,
    description: String(data.description ?? raw.description ?? ''),
    personality: String(data.personality ?? raw.personality ?? ''),
    scenario: String(data.scenario ?? raw.scenario ?? ''),
    firstMes: String(data.first_mes ?? raw.first_mes ?? ''),
    alternateGreetings,
    mesExample: String(data.mes_example ?? raw.mes_example ?? ''),
    systemPrompt: String(data.system_prompt ?? ''),
    postHistoryInstructions: String(data.post_history_instructions ?? ''),
    creatorNotes: String(data.creator_notes ?? raw.creatorcomment ?? ''),
    creator: String(data.creator ?? ''),
    tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    specVersion: String(raw.spec_version ?? (raw.spec === 'chara_card_v3' ? '3.0' : '2.0')),
    avatarDataUrl,
    boundWorldBookIds,
    updatedAt: Date.now(),
  };

  if (!character.firstMes && alternateGreetings.length === 0) {
    warnings.push('该角色卡未包含开场白，进入对话后你可以直接发消息开始。');
  }

  return { character, embeddedWorldBook, warnings };
}

export function parseCharacterPng(buffer: ArrayBuffer | Uint8Array): ParsedCardBundle {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);

  if (isWebP(bytes)) {
    throw new Error(
      '检测到这是 WebP 缩略图而非 PNG 原图！在 Discord 保存角色卡时，请先点开图片 → 点「在浏览器中打开」→ 再保存原图 (.png)。',
    );
  }
  if (!isPng(bytes)) {
    throw new Error('文件不是有效的 PNG 图片或角色卡 JSON。');
  }

  const chunks: Record<string, string> = {};
  let pos = 8;

  while (pos + 12 <= bytes.length) {
    const length = readUint32BE(bytes, pos);
    const type = bytesToLatin1(bytes.subarray(pos + 4, pos + 8));
    const dataStart = pos + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > bytes.length) break;

    if (type === 'tEXt') {
      const chunkData = bytes.subarray(dataStart, dataEnd);
      const nulIdx = chunkData.indexOf(0);
      if (nulIdx > 0) {
        const keyword = bytesToLatin1(chunkData.subarray(0, nulIdx)).toLowerCase();
        const text = bytesToLatin1(chunkData.subarray(nulIdx + 1));
        if (keyword === 'chara' || keyword === 'ccv3') {
          chunks[keyword] = text;
        }
      }
    } else if (type === 'iTXt') {
      const chunkData = bytes.subarray(dataStart, dataEnd);
      const nulIdx = chunkData.indexOf(0);
      if (nulIdx > 0) {
        const keyword = bytesToLatin1(chunkData.subarray(0, nulIdx)).toLowerCase();
        if (keyword === 'chara' || keyword === 'ccv3') {
          const compressionFlag = chunkData[nulIdx + 1];
          if (compressionFlag === 0) {
            // Skip compressionFlag(1), compressionMethod(1), languageTag\0, translatedKeyword\0
            let cursor = nulIdx + 3;
            const langEnd = chunkData.indexOf(0, cursor);
            if (langEnd !== -1) {
              const transEnd = chunkData.indexOf(0, langEnd + 1);
              if (transEnd !== -1) {
                chunks[keyword] = new TextDecoder('utf-8').decode(chunkData.subarray(transEnd + 1));
              }
            }
          }
        }
      }
    } else if (type === 'IEND') {
      break;
    }

    pos = dataEnd + 4; // skip 4-byte CRC
  }

  const rawPayload = chunks.ccv3 || chunks.chara;
  if (!rawPayload) {
    throw new Error(
      '这张 PNG 图片中没有找到角色卡数据（chara / ccv3）。可能是被聊天软件压缩过的图片，请获取原始 PNG 角色卡。',
    );
  }

  let parsedJson: Record<string, unknown>;
  try {
    const decoded = decodeBase64Utf8(rawPayload);
    parsedJson = JSON.parse(decoded) as Record<string, unknown>;
  } catch {
    throw new Error('角色卡元数据解码失败，文件可能已损坏。');
  }

  const avatarDataUrl = `data:image/png;base64,${encodeBase64(bytes)}`;
  return parseCharacterJson(parsedJson, avatarDataUrl);
}
