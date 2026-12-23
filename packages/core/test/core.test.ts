import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseCharacterPng,
  parsePresetJson,
  scanWorldBooks,
  applyRegexScripts,
  REGEX_PLACEMENT,
  replaceMacros,
  buildChatMessages,
  splitThinkingTags,
  encryptSyncPayload,
  decryptSyncPayload,
  exportChatToStJsonl,
  importChatFromStJsonl,
} from '../src/index.ts';

const WORKSPACE_ST = path.resolve(
  import.meta.dirname,
  '../../../../SillyTavern/data/default-user',
);
const REAL_CARD_PATH = path.join(WORKSPACE_ST, 'characters', '我们走失在名为过去的夏天.png');
const REAL_PRESET_PATH = path.join(WORKSPACE_ST, 'OpenAI Settings', '我即浪潮-1221-détruire.json');
const HAS_LOCAL_ST_FIXTURES = fs.existsSync(REAL_CARD_PATH) && fs.existsSync(REAL_PRESET_PATH);

test('parseCharacterPng rejects Discord WebP thumbnails with clear guidance', () => {
  const fakeWebp = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  ]);
  assert.throws(() => parseCharacterPng(fakeWebp), /WebP/);
});

test('parseCharacterPng parses synthetic V2 PNG card + isolated worldbook (CI safe)', () => {
  const cardPayload = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: '测试角色',
      description: '描述',
      first_mes: '你好 {{user}}',
      alternate_greetings: ['备选开场'],
      character_book: {
        name: '专属书',
        entries: [{ uid: 1, key: ['秘密'], content: '秘密内容', constant: true, enabled: true }],
      },
    },
  };
  const b64 = Buffer.from(JSON.stringify(cardPayload), 'utf8').toString('base64');
  const textBytes = Buffer.concat([Buffer.from('chara\0', 'latin1'), Buffer.from(b64, 'latin1')]);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(textBytes.length, 0);
  const fakePng = Buffer.concat([
    sig,
    lenBuf,
    Buffer.from('tEXt', 'ascii'),
    textBytes,
    Buffer.alloc(4),
    Buffer.alloc(4),
    Buffer.from('IEND', 'ascii'),
    Buffer.alloc(4),
  ]);

  const bundle = parseCharacterPng(fakePng);
  assert.equal(bundle.character.name, '测试角色');
  assert.equal(bundle.character.alternateGreetings.length, 1);
  assert.equal(bundle.embeddedWorldBook?.entries.length, 1);
  assert.deepEqual(bundle.embeddedWorldBook?.boundCharacterIds, [bundle.character.id]);
});

test(
  'parseCharacterPng parses real local character card + isolated 17-entry worldbook',
  { skip: !HAS_LOCAL_ST_FIXTURES },
  () => {
    const buf = fs.readFileSync(REAL_CARD_PATH);
    const bundle = parseCharacterPng(buf);

    assert.equal(bundle.character.name, '我们走失在名为过去的夏天');
    assert.ok(bundle.character.firstMes.length > 20);
    assert.equal(bundle.character.alternateGreetings.length, 3);
    assert.ok(bundle.character.avatarDataUrl?.startsWith('data:image/png;base64,'));
    assert.ok(bundle.embeddedWorldBook, 'Should extract embedded worldbook');
    assert.equal(bundle.embeddedWorldBook.entries.length, 17);
    assert.deepEqual(bundle.embeddedWorldBook.boundCharacterIds, [bundle.character.id]);
  },
);

test(
  'parsePresetJson parses real flagship preset 我即浪潮 + 16 regexes + compat report',
  { skip: !HAS_LOCAL_ST_FIXTURES },
  () => {
    const raw = JSON.parse(fs.readFileSync(REAL_PRESET_PATH, 'utf8')) as Record<string, unknown>;
    const preset = parsePresetJson(raw, '我即浪潮-1221-détruire');

    assert.equal(preset.prompts.length, 168);
    assert.equal(preset.promptOrder.length, 168);
    assert.equal(preset.regexScripts.length, 16);
    assert.equal(preset.compat.hasTavernHelper, true);
    assert.equal(preset.compat.hasSPreset, true);
    assert.ok(preset.compat.tavernHelperScripts.length >= 2);
  },
);

test(
  'scanWorldBooks enforces character isolation and activates constant entries',
  { skip: !HAS_LOCAL_ST_FIXTURES },
  () => {
    const bundle = parseCharacterPng(fs.readFileSync(REAL_CARD_PATH));
    const wb = bundle.embeddedWorldBook!;

    const ownScan = scanWorldBooks([wb], bundle.character.id, ['你好']);
    assert.ok(ownScan.allActivated.length > 0, 'Constant entries should activate for bound character');

    const otherCharScan = scanWorldBooks([wb], 'other-char-id', ['你好', '危机', '关系网']);
    assert.equal(otherCharScan.allActivated.length, 0, 'Isolated worldbook must NEVER leak to another character');
  },
);

test(
  'buildChatMessages assembles full prompt pipeline with real card + real preset',
  { skip: !HAS_LOCAL_ST_FIXTURES },
  () => {
    const bundle = parseCharacterPng(fs.readFileSync(REAL_CARD_PATH));
    const rawPreset = JSON.parse(fs.readFileSync(REAL_PRESET_PATH, 'utf8')) as Record<string, unknown>;
    const preset = parsePresetJson(rawPreset, '我即浪潮');

    const result = buildChatMessages({
      character: bundle.character,
      persona: { id: 'p1', name: '林屿', description: '男，性格温和，高三毕业生。', isDefault: true },
      preset,
      worldBooks: bundle.embeddedWorldBook ? [bundle.embeddedWorldBook] : [],
      chatMessages: [
        {
          id: 'm1',
          role: 'assistant',
          swipes: [{ content: bundle.character.firstMes, createdAt: 1 }],
          activeSwipe: 0,
          createdAt: 1,
        },
        {
          id: 'm2',
          role: 'user',
          swipes: [{ content: '好久不见，这个夏天过得还好吗？', createdAt: 2 }],
          activeSwipe: 0,
          createdAt: 2,
        },
      ],
    });

    assert.ok(result.messages.length >= 3);
    assert.ok(result.activatedWorldEntries.length > 0);
    assert.ok(result.estimatedTokens > 500);
    const fullJoined = result.messages.map((m) => m.content).join('\n');
    assert.ok(fullJoined.includes('林屿'), 'Persona macro {{user}} should be substituted');
    assert.ok(!fullJoined.includes('{{user}}'), 'Raw {{user}} macro should be replaced');
  },
);

test('macros & regex scripts execute accurately', () => {
  const vars: Record<string, string> = {};
  const text = replaceMacros('{{setvar::mood::开心}}{{char}}对{{user}}笑了，心情：{{getvar::mood}}', {
    charName: '夏目',
    userName: '林屿',
    variables: vars,
  });
  assert.equal(text, '夏目对林屿笑了，心情：开心');

  const cleaned = applyRegexScripts(
    '第一行\\n第二行',
    [
      {
        id: 'r1',
        scriptName: 'unescape',
        findRegex: '/\\\\n/g',
        replaceString: '\n',
        trimStrings: [],
        placement: [REGEX_PLACEMENT.AI_OUTPUT],
        disabled: false,
        markdownOnly: true,
        promptOnly: false,
        runOnEdit: true,
      },
    ],
    { placement: REGEX_PLACEMENT.AI_OUTPUT, isDisplay: true, isPrompt: false },
  );
  assert.equal(cleaned, '第一行\n第二行');
});

test('splitThinkingTags extracts complete and streaming thoughts cleanly', () => {
  const full = splitThinkingTags('<thinking>先构思场景</thinking>\n晚风吹过操场。');
  assert.equal(full.reasoning, '先构思场景');
  assert.equal(full.content, '晚风吹过操场。');

  const partial = splitThinkingTags('<think>正在思考中...');
  assert.equal(partial.reasoning, '正在思考中...');
  assert.equal(partial.content, '');
});

test('AES-256-GCM sync encryption & ST JSONL chat round-trip', async () => {
  const secretData = { apiKey: 'AQ.TEST_KEY_123', chats: [{ id: 'c1' }] };
  const env = await encryptSyncPayload(secretData, 'my-secret-pin');
  assert.equal(env.alg, 'AES-256-GCM');
  assert.ok(!env.ciphertext.includes('TEST_KEY_123'));

  const decrypted = await decryptSyncPayload<typeof secretData>(env, 'my-secret-pin');
  assert.deepEqual(decrypted, secretData);

  await assert.rejects(() => decryptSyncPayload(env, 'wrong-pin'), /解密失败/);

  const jsonl = exportChatToStJsonl(
    {
      id: 's1',
      characterId: 'c1',
      title: '测试',
      variables: {},
      updatedAt: 1000,
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          swipes: [
            { content: '开场白A', createdAt: 1 },
            { content: '开场白B', createdAt: 2 },
          ],
          activeSwipe: 1,
          createdAt: 1,
        },
        {
          id: 'm2',
          role: 'user',
          swipes: [{ content: '你好！', createdAt: 3 }],
          activeSwipe: 0,
          createdAt: 3,
        },
      ],
    },
    '夏目',
    '林屿',
  );

  const imported = importChatFromStJsonl(jsonl);
  assert.equal(imported.length, 2);
  assert.equal(imported[0].activeSwipe, 1);
  assert.equal(imported[0].swipes[1].content, '开场白B');
  assert.equal(imported[1].role, 'user');
});
