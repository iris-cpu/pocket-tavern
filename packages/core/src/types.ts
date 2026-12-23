export type ProviderType = 'gemini' | 'openai' | 'deepseek' | 'openrouter' | 'custom';

export interface ProviderConfig {
  id: string;
  name: string;
  type: ProviderType;
  baseUrl: string;
  apiKey: string;
  selectedModel: string;
  availableModels: string[];
  updatedAt: number;
}

export interface Persona {
  id: string;
  name: string;
  description: string;
  isDefault: boolean;
}

export interface WorldBookEntry {
  uid: number | string;
  keys: string[];
  secondaryKeys: string[];
  comment: string;
  content: string;
  enabled: boolean;
  constant: boolean; // 蓝灯：常驻激活
  selective: boolean; // 绿灯：需同时匹配次级关键词
  order: number;
  /**
   * 0 = before_char, 1 = after_char, 2 = before_an, 3 = after_an, 4 = at_depth
   */
  position: number;
  depth: number;
  role: 'system' | 'user' | 'assistant';
  scanDepth?: number | null;
  caseSensitive?: boolean;
  matchWholeWords?: boolean;
  probability?: number;
  excludeRecursion?: boolean;
  preventRecursion?: boolean;
}

export interface WorldBook {
  id: string;
  name: string;
  entries: WorldBookEntry[];
  /** Character IDs this worldbook is isolated to. Empty means user manually set global. */
  boundCharacterIds: string[];
  updatedAt: number;
}

export interface RegexScript {
  id: string;
  scriptName: string;
  findRegex: string;
  replaceString: string;
  trimStrings: string[];
  /** ST placement: 1=user_input, 2=ai_output, 3=slash, 5=world_info, 6=reasoning */
  placement: number[];
  disabled: boolean;
  markdownOnly: boolean;
  promptOnly: boolean;
  runOnEdit: boolean;
  minDepth?: number | null;
  maxDepth?: number | null;
}

export interface PromptItem {
  identifier: string;
  name: string;
  enabled: boolean;
  role: 'system' | 'user' | 'assistant';
  content: string;
  marker?: boolean;
  /** 0 = relative order, 1 = in-chat at injection_depth */
  injection_position?: number;
  injection_depth?: number;
  injection_order?: number;
  system_prompt?: boolean;
}

export interface PresetCompatReport {
  promptCount: number;
  enabledPromptCount: number;
  regexCount: number;
  hasTavernHelper: boolean;
  tavernHelperScripts: string[];
  hasSPreset: boolean;
  spresetFeatures: string[];
  level: 'L1' | 'L2' | 'L3';
  summary: string;
}

export interface Preset {
  id: string;
  name: string;
  temperature: number;
  topP: number;
  topK?: number;
  maxTokens: number;
  maxContext: number;
  showThoughts: boolean;
  reasoningEffort?: string;
  squashSystemMessages: boolean;
  functionCalling: boolean;
  prompts: PromptItem[];
  promptOrder: Array<{ identifier: string; enabled: boolean }>;
  regexScripts: RegexScript[];
  initialVariables: Record<string, unknown>;
  compat: PresetCompatReport;
  updatedAt: number;
}

export interface CharacterCard {
  id: string;
  name: string;
  description: string;
  personality: string;
  scenario: string;
  firstMes: string;
  alternateGreetings: string[];
  mesExample: string;
  systemPrompt: string;
  postHistoryInstructions: string;
  creatorNotes: string;
  creator: string;
  tags: string[];
  specVersion: string;
  avatarDataUrl?: string;
  boundWorldBookIds: string[];
  updatedAt: number;
}

export interface ChatSwipe {
  content: string;
  reasoning?: string;
  createdAt: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  swipes: ChatSwipe[];
  activeSwipe: number;
  createdAt: number;
}

export interface ChatSession {
  id: string;
  characterId: string;
  title: string;
  messages: ChatMessage[];
  variables: Record<string, string>;
  updatedAt: number;
}

export interface BuiltMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}
