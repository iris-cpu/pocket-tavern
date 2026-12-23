export interface MacroContext {
  charName: string;
  userName: string;
  personaDescription?: string;
  charDescription?: string;
  charPersonality?: string;
  scenario?: string;
  lastUserMessage?: string;
  lastCharMessage?: string;
  variables?: Record<string, string>;
}

export function replaceMacros(input: string, ctx: MacroContext): string {
  if (!input) return '';
  const vars = ctx.variables ?? {};
  let out = input;

  // Strip ST comments {{// ...}}
  out = out.replace(/\{\{\/\/[\s\S]*?\}\}/g, '');

  // Handle {{setvar::name::value}}
  out = out.replace(/\{\{setvar::([^:}]+)::([\s\S]*?)\}\}/gi, (_, key: string, val: string) => {
    vars[key.trim()] = val;
    return '';
  });

  // Handle {{getvar::name}}
  out = out.replace(/\{\{getvar::([^}]+)\}\}/gi, (_, key: string) => {
    return vars[key.trim()] ?? '';
  });

  // Handle {{random::a::b::c}}
  out = out.replace(/\{\{random::([\s\S]*?)\}\}/gi, (_, body: string) => {
    const parts = body.split('::');
    if (parts.length === 0) return '';
    return parts[Math.floor(Math.random() * parts.length)] ?? '';
  });

  const now = new Date();
  const simpleMap: Record<string, string> = {
    char: ctx.charName,
    user: ctx.userName,
    persona: ctx.personaDescription ?? '',
    description: ctx.charDescription ?? '',
    personality: ctx.charPersonality ?? '',
    scenario: ctx.scenario ?? '',
    lastusermessage: ctx.lastUserMessage ?? '',
    lastcharmessage: ctx.lastCharMessage ?? '',
    date: now.toLocaleDateString('zh-CN'),
    time: now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
    newline: '\n',
  };

  out = out.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (full, name: string) => {
    const key = name.toLowerCase();
    return key in simpleMap ? simpleMap[key] : full;
  });

  // Handle {{trim}}
  out = out.replace(/\s*\{\{trim\}\}\s*/gi, '');

  return out;
}
