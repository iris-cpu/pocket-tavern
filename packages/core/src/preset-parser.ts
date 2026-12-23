import type { Preset, PresetCompatReport, PromptItem, RegexScript } from './types.ts';

function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'preset_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function normalizeRole(role: unknown): 'system' | 'user' | 'assistant' {
  if (role === 'user' || role === 'assistant' || role === 'system') return role;
  return 'system';
}

export function parsePresetJson(raw: Record<string, unknown>, fallbackName = '导入预设'): Preset {
  const rawPrompts = Array.isArray(raw.prompts) ? (raw.prompts as Record<string, unknown>[]) : [];
  const prompts: PromptItem[] = rawPrompts.map((p, idx) => ({
    identifier: String(p.identifier ?? `prompt_${idx}`),
    name: String(p.name ?? p.identifier ?? `模块 ${idx + 1}`),
    enabled: p.enabled !== false,
    role: normalizeRole(p.role),
    content: String(p.content ?? ''),
    marker: Boolean(p.marker),
    injection_position: typeof p.injection_position === 'number' ? p.injection_position : 0,
    injection_depth: typeof p.injection_depth === 'number' ? p.injection_depth : 4,
    injection_order: typeof p.injection_order === 'number' ? p.injection_order : 100,
    system_prompt: Boolean(p.system_prompt),
  }));

  // Pick ST prompt_order: prefer character_id 100001 (global default in ST), else first non-empty order
  let promptOrder: Array<{ identifier: string; enabled: boolean }> = [];
  if (Array.isArray(raw.prompt_order)) {
    const orders = raw.prompt_order as Array<{
      character_id?: number;
      order?: Array<{ identifier?: string; enabled?: boolean }>;
    }>;
    const preferred =
      orders.find((o) => o.character_id === 100001 && Array.isArray(o.order)) ??
      orders.find((o) => Array.isArray(o.order) && o.order.length > 0);
    if (preferred?.order) {
      promptOrder = preferred.order
        .filter((item) => typeof item.identifier === 'string')
        .map((item) => ({
          identifier: String(item.identifier),
          enabled: item.enabled !== false,
        }));
    }
  }
  if (promptOrder.length === 0) {
    promptOrder = prompts.map((p) => ({ identifier: p.identifier, enabled: p.enabled }));
  }

  const ext = (raw.extensions && typeof raw.extensions === 'object'
    ? raw.extensions
    : {}) as Record<string, unknown>;

  const rawRegex = Array.isArray(ext.regex_scripts)
    ? (ext.regex_scripts as Record<string, unknown>[])
    : [];
  const regexScripts: RegexScript[] = rawRegex.map((r, idx) => ({
    id: String(r.id ?? `regex_${idx}`),
    scriptName: String(r.scriptName ?? `正则 ${idx + 1}`),
    findRegex: String(r.findRegex ?? ''),
    replaceString: String(r.replaceString ?? ''),
    trimStrings: Array.isArray(r.trimStrings) ? r.trimStrings.map(String) : [],
    placement: Array.isArray(r.placement) ? r.placement.map(Number) : [2],
    disabled: Boolean(r.disabled),
    markdownOnly: Boolean(r.markdownOnly),
    promptOnly: Boolean(r.promptOnly),
    runOnEdit: r.runOnEdit !== false,
    minDepth: typeof r.minDepth === 'number' ? r.minDepth : null,
    maxDepth: typeof r.maxDepth === 'number' ? r.maxDepth : null,
  }));

  const tavernHelper = ext.tavern_helper as Record<string, unknown> | undefined;
  const thScriptsRaw = Array.isArray(tavernHelper?.scripts)
    ? (tavernHelper?.scripts as Record<string, unknown>[])
    : [];
  const tavernHelperScripts = thScriptsRaw
    .map((s) => String(s.name ?? s.id ?? '未命名脚本'))
    .filter(Boolean);

  const initialVariables =
    tavernHelper?.variables && typeof tavernHelper.variables === 'object'
      ? (tavernHelper.variables as Record<string, unknown>)
      : {};

  const spreset = ext.SPreset as Record<string, unknown> | undefined;
  const spresetFeatures = spreset ? Object.keys(spreset) : [];

  const enabledPromptCount = promptOrder.filter((o) => o.enabled).length;
  const hasTavernHelper = tavernHelperScripts.length > 0;
  const hasSPreset = spresetFeatures.length > 0;

  let level: PresetCompatReport['level'] = 'L1';
  let summary = `原生 100% 支持（${enabledPromptCount}/${prompts.length} 个启用的提示词模块，${regexScripts.length} 条正则）`;
  if (hasTavernHelper) {
    level = 'L3';
    summary = `核心提示词与 ${regexScripts.length} 条正则已原生启用；检测到 ${tavernHelperScripts.length} 个酒馆助手脚本（${tavernHelperScripts.join('、')}），将自动运行在渐进兼容层。`;
  } else if (hasSPreset) {
    level = 'L2';
    summary = `核心提示词与 ${regexScripts.length} 条正则已原生启用，SPreset 扩展规则已自动适配。`;
  }

  return {
    id: uid(),
    name: String(raw.name ?? fallbackName).replace(/\.json$/i, ''),
    temperature: typeof raw.temperature === 'number' ? raw.temperature : 1.0,
    topP: typeof raw.top_p === 'number' ? raw.top_p : 0.95,
    topK: typeof raw.top_k === 'number' ? raw.top_k : undefined,
    maxTokens: typeof raw.openai_max_tokens === 'number' ? raw.openai_max_tokens : 4096,
    maxContext: typeof raw.openai_max_context === 'number' ? raw.openai_max_context : 64000,
    showThoughts: Boolean(raw.show_thoughts),
    reasoningEffort: typeof raw.reasoning_effort === 'string' ? raw.reasoning_effort : undefined,
    squashSystemMessages: Boolean(raw.squash_system_messages),
    functionCalling: Boolean(raw.function_calling),
    prompts,
    promptOrder,
    regexScripts,
    initialVariables,
    compat: {
      promptCount: prompts.length,
      enabledPromptCount,
      regexCount: regexScripts.length,
      hasTavernHelper,
      tavernHelperScripts,
      hasSPreset,
      spresetFeatures,
      level,
      summary,
    },
    updatedAt: Date.now(),
  };
}

export function createDefaultPreset(): Preset {
  const prompts: PromptItem[] = [
    {
      identifier: 'main',
      name: '主系统指令',
      enabled: true,
      role: 'system',
      content:
        '你正在进行沉浸式中文角色扮演。请紧扣 {{char}} 的性格、背景与当下场景，使用细腻自然的中文描写动作、神态与对话；绝不代替 {{user}} 说话或做决定。',
    },
    { identifier: 'worldInfoBefore', name: '世界书（角色前）', enabled: true, role: 'system', content: '', marker: true },
    { identifier: 'personaDescription', name: '玩家人设', enabled: true, role: 'system', content: '', marker: true },
    { identifier: 'charDescription', name: '角色描述', enabled: true, role: 'system', content: '', marker: true },
    { identifier: 'charPersonality', name: '角色性格', enabled: true, role: 'system', content: '', marker: true },
    { identifier: 'scenario', name: '场景设定', enabled: true, role: 'system', content: '', marker: true },
    { identifier: 'worldInfoAfter', name: '世界书（角色后）', enabled: true, role: 'system', content: '', marker: true },
    { identifier: 'dialogueExamples', name: '对话示例', enabled: true, role: 'system', content: '', marker: true },
    { identifier: 'chatHistory', name: '聊天记录', enabled: true, role: 'system', content: '', marker: true },
  ];

  return {
    id: 'preset_builtin_default',
    name: 'PocketTavern 简洁默认预设',
    temperature: 1.0,
    topP: 0.95,
    maxTokens: 4096,
    maxContext: 64000,
    showThoughts: true,
    squashSystemMessages: false,
    functionCalling: false,
    prompts,
    promptOrder: prompts.map((p) => ({ identifier: p.identifier, enabled: p.enabled })),
    regexScripts: [],
    initialVariables: {},
    compat: {
      promptCount: prompts.length,
      enabledPromptCount: prompts.length,
      regexCount: 0,
      hasTavernHelper: false,
      tavernHelperScripts: [],
      hasSPreset: false,
      spresetFeatures: [],
      level: 'L1',
      summary: '内置轻量中文扮演预设，开箱即用。',
    },
    updatedAt: Date.now(),
  };
}
