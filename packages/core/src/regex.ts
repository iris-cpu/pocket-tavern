import type { RegexScript } from './types.ts';

export const REGEX_PLACEMENT = {
  USER_INPUT: 1,
  AI_OUTPUT: 2,
  SLASH_COMMAND: 3,
  WORLD_INFO: 5,
  REASONING: 6,
} as const;

export interface ApplyRegexOptions {
  placement: number;
  isDisplay: boolean;
  isPrompt: boolean;
  depth?: number;
}

function compileStRegex(raw: string): RegExp | null {
  if (!raw) return null;
  const match = raw.match(/^\/([\s\S]*)\/([dgimsuvy]*)$/);
  try {
    if (match) {
      return new RegExp(match[1], match[2]);
    }
    return new RegExp(raw, 'g');
  } catch {
    return null;
  }
}

export function applyRegexScripts(
  text: string,
  scripts: RegexScript[],
  options: ApplyRegexOptions,
): string {
  if (!text || scripts.length === 0) return text;
  let result = text;

  for (const script of scripts) {
    if (script.disabled) continue;
    if (!script.placement.includes(options.placement)) continue;

    if (script.markdownOnly && !options.isDisplay) continue;
    if (script.promptOnly && !options.isPrompt) continue;

    if (typeof options.depth === 'number') {
      if (typeof script.minDepth === 'number' && options.depth < script.minDepth) continue;
      if (typeof script.maxDepth === 'number' && options.depth > script.maxDepth) continue;
    }

    const regex = compileStRegex(script.findRegex);
    if (!regex) continue;

    result = result.replace(regex, (...args) => {
      let matchStr = String(args[0] ?? '');
      for (const trim of script.trimStrings) {
        if (trim) matchStr = matchStr.split(trim).join('');
      }
      // Replace {{match}} token and $1..$9 capture groups
      let out = script.replaceString.replace(/\{\{match\}\}/gi, matchStr);
      out = out.replace(/\$(\d+)/g, (_, idxStr) => {
        const idx = Number(idxStr);
        return idx > 0 && idx < args.length - 2 && args[idx] !== undefined ? String(args[idx]) : '';
      });
      return out;
    });
  }

  return result;
}
