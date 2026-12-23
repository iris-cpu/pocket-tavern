import {
  createDefaultPreset,
  type CharacterCard,
  type ChatSession,
  type Persona,
  type Preset,
  type ProviderConfig,
  type WorldBook,
} from '@pocket-tavern/core';

export interface WebDavConfig {
  url: string;
  username: string;
  password: string;
  remotePath: string;
}

export interface AppState {
  lan?: import('@pocket-tavern/core').Tracking;
  version: 1;
  theme: 'dark' | 'light';
  onboardingDone: boolean;
  activeProviderId: string;
  activePresetId: string;
  activeCharacterId: string | null;
  activeChatId: string | null;
  providers: ProviderConfig[];
  personas: Persona[];
  characters: CharacterCard[];
  worldBooks: WorldBook[];
  presets: Preset[];
  chats: ChatSession[];
  webdav: WebDavConfig;
}

const DB_NAME = 'pocket_tavern_db';
const STORE_NAME = 'kv';
const STATE_KEY = 'app_state_v1';

export function createInitialState(): AppState {
  const defaultPreset = createDefaultPreset();
  const defaultProvider: ProviderConfig = {
    id: 'provider_gemini_default',
    name: 'Google AI Studio',
    type: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    apiKey: '',
    selectedModel: 'gemini-4-neon',
    availableModels: ['gemini-4-neon', 'gemini-4-argon', 'gemini-3.8-flash'],
    updatedAt: Date.now(),
  };

  return {
    version: 1,
    theme: 'dark',
    onboardingDone: false,
    activeProviderId: defaultProvider.id,
    activePresetId: defaultPreset.id,
    activeCharacterId: null,
    activeChatId: null,
    providers: [
      defaultProvider,
      {
        id: 'provider_openai_default',
        name: 'OpenAI / 反代',
        type: 'custom',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: '',
        selectedModel: 'gpt-4o',
        availableModels: ['gpt-4o', 'gpt-4.1', 'claude-sonnet-4-5'],
        updatedAt: Date.now(),
      },
      {
        id: 'provider_deepseek_default',
        name: 'DeepSeek',
        type: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: '',
        selectedModel: 'deepseek-chat',
        availableModels: ['deepseek-chat', 'deepseek-reasoner'],
        updatedAt: Date.now(),
      },
    ],
    personas: [
      {
        id: 'persona_default',
        name: '旅人',
        description: '性格温和，观察细致。',
        isDefault: true,
      },
    ],
    characters: [],
    worldBooks: [],
    presets: [defaultPreset],
    chats: [],
    webdav: {
      url: '',
      username: '',
      password: '',
      remotePath: 'pocket-tavern-sync.ptsync.json',
    },
  };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadAppState(): Promise<AppState> {
  try {
    const db = await openDb();
    return await new Promise<AppState>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(STATE_KEY);
      getReq.onsuccess = () => {
        const saved = getReq.result as AppState | undefined;
        if (saved && saved.version === 1) {
          resolve({ ...createInitialState(), ...saved });
        } else {
          resolve(createInitialState());
        }
      };
      getReq.onerror = () => resolve(createInitialState());
    });
  } catch {
    return createInitialState();
  }
}

export async function saveAppState(state: AppState): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(state, STATE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function createDemoCharacter(): CharacterCard {
  return {
    id: 'char_demo_summer',
    name: '夏川 汐（内置示例）',
    description:
      '夏川汐是一名刚毕业的高中摄影社社长，喜欢在傍晚六点带着一台老旧胶片机去教学楼天台。外表安静克制，说话轻缓，但对熟悉的人会流露出细腻而执拗的温柔。',
    personality: '安静、敏感、外冷内热、念旧',
    scenario: '盛夏傍晚六点半的旧教学楼天台，晚风吹拂，远处操场传来零星蝉鸣。',
    firstMes:
      '蝉鸣在傍晚六点半忽然矮了半截。她站在天台生锈的栏杆边，手里的胶片机垂在身侧，听见铁门吱呀一声才转过头，眼睛被夕阳染成浅琥珀色：\n\n“{{user}}，我以为你今天不会来了。……刚好，最后一卷胶片还剩两张。”',
    alternateGreetings: [
      '【雨夜车站】末班公交车卷起一阵水雾远去。候车亭下只剩你们两个人，夏川汐把半湿的帆布包往你这边挪了半寸：“{{user}}，伞坏了，要不……先在这儿等雨停？”',
      '【旧书店偶遇】午后细碎的阳光穿过玻璃橱窗。你在二手摄影集架子前伸手去拿同一本书，指尖意外碰到了夏川汐的袖口。她愣了一下，轻轻弯起嘴角：“真巧，{{user}}。”',
    ],
    mesExample: '',
    systemPrompt: '',
    postHistoryInstructions: '',
    creatorNotes: '内置示例角色卡，用于 30 秒验证对话、多开场白 Swipe、流式生成与原地编辑功能。',
    creator: 'PocketTavern',
    tags: ['示例卡', '青春', '日常'],
    specVersion: '2.0',
    boundWorldBookIds: [],
    updatedAt: Date.now(),
  };
}
