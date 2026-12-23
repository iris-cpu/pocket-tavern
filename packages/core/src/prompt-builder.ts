import { replaceMacros, type MacroContext } from './macros.ts';
import { applyRegexScripts, REGEX_PLACEMENT } from './regex.ts';
import { scanWorldBooks } from './worldbook.ts';
import type {
  BuiltMessage,
  CharacterCard,
  ChatMessage,
  Persona,
  Preset,
  PromptItem,
  WorldBook,
} from './types.ts';

export interface BuildPromptParams {
  character: CharacterCard;
  persona: Persona;
  preset: Preset;
  worldBooks: WorldBook[];
  chatMessages: ChatMessage[];
  variables?: Record<string, string>;
}

export interface BuildPromptResult {
  messages: BuiltMessage[];
  activatedWorldEntries: string[];
  estimatedTokens: number;
}

export function getActiveContent(msg: ChatMessage): string {
  return msg.swipes[msg.activeSwipe]?.content ?? msg.swipes[0]?.content ?? '';
}

function estimateTokens(text: string): number {
  // Practical CJK + Latin heuristic (~1.5 chars/token for Chinese, ~4 chars/token for ASCII)
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x2e80) cjk++;
    else other++;
  }
  return Math.ceil(cjk * 0.75 + other * 0.28);
}

export function buildChatMessages(params: BuildPromptParams): BuildPromptResult {
  const { character, persona, preset, worldBooks, chatMessages } = params;
  const vars: Record<string, string> = { ...(params.variables ?? {}) };

  const activeTexts = chatMessages.map(getActiveContent);
  const lastUserMsg = [...chatMessages].reverse().find((m) => m.role === 'user');
  const lastCharMsg = [...chatMessages].reverse().find((m) => m.role === 'assistant');

  const macroCtx: MacroContext = {
    charName: character.name,
    userName: persona.name || 'User',
    personaDescription: persona.description,
    charDescription: character.description,
    charPersonality: character.personality,
    scenario: character.scenario,
    lastUserMessage: lastUserMsg ? getActiveContent(lastUserMsg) : '',
    lastCharMessage: lastCharMsg ? getActiveContent(lastCharMsg) : '',
    variables: vars,
  };

  const wi = scanWorldBooks(worldBooks, character.id, activeTexts);

  const promptById = new Map<string, PromptItem>();
  for (const p of preset.prompts) {
    promptById.set(p.identifier, p);
  }

  // Separate relative prompts vs in-chat depth injections
  const depthInjections: Array<{
    depth: number;
    order: number;
    role: 'system' | 'user' | 'assistant';
    content: string;
  }> = [];

  for (const entry of wi.atDepth) {
    const text = applyRegexScripts(
      replaceMacros(entry.content, macroCtx),
      preset.regexScripts,
      { placement: REGEX_PLACEMENT.WORLD_INFO, isDisplay: false, isPrompt: true },
    ).trim();
    if (text) {
      depthInjections.push({
        depth: entry.depth,
        order: entry.order,
        role: entry.role,
        content: text,
      });
    }
  }

  const beforeHistory: BuiltMessage[] = [];
  const afterHistory: BuiltMessage[] = [];
  let seenHistoryMarker = false;

  const pushMsg = (role: 'system' | 'user' | 'assistant', rawContent: string) => {
    const content = replaceMacros(rawContent, macroCtx).trim();
    if (!content) return;
    if (seenHistoryMarker) afterHistory.push({ role, content });
    else beforeHistory.push({ role, content });
  };

  for (const orderItem of preset.promptOrder) {
    if (!orderItem.enabled) continue;
    const item = promptById.get(orderItem.identifier);
    if (!item) continue;

    // Built-in ST markers
    switch (item.identifier) {
      case 'worldInfoBefore': {
        const text = wi.beforeChar.map((e) => e.content).join('\n\n');
        if (text) pushMsg('system', text);
        continue;
      }
      case 'worldInfoAfter': {
        const text = wi.afterChar.map((e) => e.content).join('\n\n');
        if (text) pushMsg('system', text);
        continue;
      }
      case 'personaDescription': {
        if (persona.description.trim()) {
          pushMsg('system', `[玩家人设: ${persona.name}]\n${persona.description}`);
        }
        continue;
      }
      case 'charDescription': {
        if (character.description.trim()) pushMsg('system', character.description);
        continue;
      }
      case 'charPersonality': {
        if (character.personality.trim()) {
          pushMsg('system', `[${character.name}的性格]\n${character.personality}`);
        }
        continue;
      }
      case 'scenario': {
        if (character.scenario.trim()) {
          pushMsg('system', `[当前场景]\n${character.scenario}`);
        }
        continue;
      }
      case 'dialogueExamples': {
        if (character.mesExample.trim()) pushMsg('system', character.mesExample);
        continue;
      }
      case 'chatHistory': {
        seenHistoryMarker = true;
        continue;
      }
      default:
        break;
    }

    if (item.marker) continue;

    if (item.injection_position === 1) {
      const content = replaceMacros(item.content, macroCtx).trim();
      if (content) {
        depthInjections.push({
          depth: item.injection_depth ?? 4,
          order: item.injection_order ?? 100,
          role: item.role,
          content,
        });
      }
    } else {
      pushMsg(item.role, item.content);
    }
  }

  // If character has post_history_instructions and preset didn't override it
  if (character.postHistoryInstructions.trim()) {
    afterHistory.push({
      role: 'system',
      content: replaceMacros(character.postHistoryInstructions, macroCtx).trim(),
    });
  }

  // Build chat history with prompt-only regex applied
  const historyMsgs: BuiltMessage[] = chatMessages.map((m, idx) => {
    const depth = chatMessages.length - 1 - idx;
    const raw = replaceMacros(getActiveContent(m), macroCtx);
    const placement = m.role === 'user' ? REGEX_PLACEMENT.USER_INPUT : REGEX_PLACEMENT.AI_OUTPUT;
    const processed = applyRegexScripts(raw, preset.regexScripts, {
      placement,
      isDisplay: false,
      isPrompt: true,
      depth,
    });
    return { role: m.role, content: processed };
  });

  // Apply in-chat depth injections (depth 0 = end of chat, depth N = N messages before end)
  depthInjections.sort((a, b) => a.order - b.order);
  const mergedHistory = [...historyMsgs];
  // Group by depth to preserve insertion order cleanly
  const byDepth = new Map<number, BuiltMessage[]>();
  for (const inj of depthInjections) {
    const d = Math.max(0, inj.depth);
    const arr = byDepth.get(d) ?? [];
    arr.push({ role: inj.role, content: inj.content });
    byDepth.set(d, arr);
  }
  const depthsDesc = Array.from(byDepth.keys()).sort((a, b) => b - a);
  for (const d of depthsDesc) {
    const insertAt = Math.max(0, mergedHistory.length - d);
    mergedHistory.splice(insertAt, 0, ...(byDepth.get(d) ?? []));
  }

  let finalMessages: BuiltMessage[] = [...beforeHistory, ...mergedHistory, ...afterHistory];

  // Optional: squash consecutive system messages (very helpful for Gemini & Claude!)
  if (preset.squashSystemMessages) {
    const squashed: BuiltMessage[] = [];
    for (const msg of finalMessages) {
      const prev = squashed[squashed.length - 1];
      if (msg.role === 'system' && prev && prev.role === 'system') {
        prev.content += '\n\n' + msg.content;
      } else {
        squashed.push({ ...msg });
      }
    }
    finalMessages = squashed;
  }

  const totalTokens = finalMessages.reduce((acc, m) => acc + estimateTokens(m.content), 0);

  return {
    messages: finalMessages,
    activatedWorldEntries: wi.allActivated.map((e) => e.comment),
    estimatedTokens: totalTokens,
  };
}
