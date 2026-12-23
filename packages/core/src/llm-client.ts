import type { BuiltMessage, Preset, ProviderConfig } from './types.ts';

export interface StreamCallbacks {
  onChunk: (delta: string, fullText: string, reasoning: string) => void;
  onDone?: (fullText: string, reasoning: string) => void;
  signal?: AbortSignal;
}

export interface ParsedThoughts {
  content: string;
  reasoning: string;
}

export function splitThinkingTags(raw: string): ParsedThoughts {
  let reasoning = '';
  let content = raw;

  // Extract <think>...</think> or <thinking>...</thinking> blocks
  const completeRegex = /<(?:think|thinking|thought)>([\s\S]*?)<\/(?:think|thinking|thought)>/gi;
  content = content.replace(completeRegex, (_, inner: string) => {
    reasoning += (reasoning ? '\n' : '') + inner.trim();
    return '';
  });

  // Handle still-streaming unclosed <think> / <thinking>
  const openMatch = content.match(/<(?:think|thinking|thought)>([\s\S]*)$/i);
  if (openMatch) {
    reasoning += (reasoning ? '\n' : '') + openMatch[1].trim();
    content = content.slice(0, openMatch.index);
  }

  return { content: content.trimStart(), reasoning: reasoning.trim() };
}

export async function fetchProviderModels(provider: ProviderConfig): Promise<string[]> {
  if (!provider.apiKey.trim()) {
    throw new Error('请先填写 API Key');
  }

  if (provider.type === 'gemini') {
    const base = (provider.baseUrl || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
    const url = `${base}/v1beta/models?key=${encodeURIComponent(provider.apiKey.trim())}`;
    const res = await fetch(url);
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Google AI Studio 连接失败 (${res.status}): ${errText.slice(0, 200)}`);
    }
    const data = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const models = (data.models ?? [])
      .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name ?? '').replace(/^models\//, ''))
      .filter((name) => name.includes('gemini'))
      .sort((a, b) => b.localeCompare(a));
    return models;
  }

  // OpenAI-compatible (OpenAI, DeepSeek, OpenRouter, Custom Reverse Proxy)
  const base = provider.baseUrl.replace(/\/+$/, '');
  const url = base.endsWith('/v1') ? `${base}/models` : `${base}/v1/models`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${provider.apiKey.trim()}`,
    },
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`拉取模型列表失败 (${res.status}): ${errText.slice(0, 200)}`);
  }
  const data = (await res.json()) as { data?: Array<{ id?: string }> };
  return (data.data ?? []).map((m) => String(m.id ?? '')).filter(Boolean).sort();
}

export async function streamChatCompletion(
  provider: ProviderConfig,
  preset: Preset,
  messages: BuiltMessage[],
  callbacks: StreamCallbacks,
): Promise<ParsedThoughts> {
  if (!provider.apiKey.trim()) {
    throw new Error('尚未配置 API Key，请先到设置页填写。');
  }
  if (!provider.selectedModel.trim()) {
    throw new Error('尚未选择模型，请先拉取并选择一个模型。');
  }

  if (provider.type === 'gemini') {
    return streamGemini(provider, preset, messages, callbacks);
  }
  return streamOpenAICompatible(provider, preset, messages, callbacks);
}

async function streamGemini(
  provider: ProviderConfig,
  preset: Preset,
  messages: BuiltMessage[],
  callbacks: StreamCallbacks,
): Promise<ParsedThoughts> {
  const base = (provider.baseUrl || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
  const model = provider.selectedModel.replace(/^models\//, '');
  const url = `${base}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(provider.apiKey.trim())}`;

  // Convert BuiltMessage[] into Gemini systemInstruction + contents
  const systemParts: Array<{ text: string }> = [];
  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

  for (const m of messages) {
    if (m.role === 'system') {
      if (contents.length === 0) {
        systemParts.push({ text: m.content });
      } else {
        // Mid-conversation system injection -> merge cleanly as user context
        contents.push({ role: 'user', parts: [{ text: m.content }] });
      }
      continue;
    }
    const role = m.role === 'assistant' ? 'model' : 'user';
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) {
      prev.parts.push({ text: m.content });
    } else {
      contents.push({ role, parts: [{ text: m.content }] });
    }
  }

  if (contents.length === 0) {
    contents.push({ role: 'user', parts: [{ text: '继续' }] });
  }

  const body: Record<string, unknown> = {
    contents,
    generationConfig: {
      temperature: preset.temperature,
      topP: preset.topP,
      ...(typeof preset.topK === 'number' && preset.topK > 0 ? { topK: preset.topK } : {}),
      maxOutputTokens: Math.min(Math.max(preset.maxTokens || 4096, 256), 65536),
    },
    safetySettings: [
      { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'OFF' },
      { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'OFF' },
      { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'OFF' },
      { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'OFF' },
    ],
  };

  if (systemParts.length > 0) {
    body.systemInstruction = { parts: systemParts };
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: callbacks.signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini 请求失败 (${res.status}): ${errText.slice(0, 300)}`);
  }

  return consumeSseStream(res, (jsonStr) => {
    const obj = JSON.parse(jsonStr) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
      }>;
    };
    const parts = obj.candidates?.[0]?.content?.parts ?? [];
    let textDelta = '';
    let thoughtDelta = '';
    for (const part of parts) {
      if (!part.text) continue;
      if (part.thought) thoughtDelta += part.text;
      else textDelta += part.text;
    }
    return { textDelta, thoughtDelta };
  }, callbacks);
}

async function streamOpenAICompatible(
  provider: ProviderConfig,
  preset: Preset,
  messages: BuiltMessage[],
  callbacks: StreamCallbacks,
): Promise<ParsedThoughts> {
  const base = provider.baseUrl.replace(/\/+$/, '');
  const url = base.endsWith('/v1')
    ? `${base}/chat/completions`
    : `${base}/v1/chat/completions`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${provider.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: provider.selectedModel,
      messages,
      temperature: preset.temperature,
      top_p: preset.topP,
      max_tokens: preset.maxTokens || 4096,
      stream: true,
    }),
    signal: callbacks.signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`API 请求失败 (${res.status}): ${errText.slice(0, 300)}`);
  }

  return consumeSseStream(res, (jsonStr) => {
    const obj = JSON.parse(jsonStr) as {
      choices?: Array<{
        delta?: { content?: string; reasoning_content?: string; reasoning?: string };
      }>;
    };
    const delta = obj.choices?.[0]?.delta;
    return {
      textDelta: delta?.content ?? '',
      thoughtDelta: delta?.reasoning_content ?? delta?.reasoning ?? '',
    };
  }, callbacks);
}

async function consumeSseStream(
  res: Response,
  extract: (jsonStr: string) => { textDelta: string; thoughtDelta: string },
  callbacks: StreamCallbacks,
): Promise<ParsedThoughts> {
  if (!res.body) {
    throw new Error('响应流为空');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let rawText = '';
  let nativeThought = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;

      try {
        const { textDelta, thoughtDelta } = extract(payload);
        if (thoughtDelta) nativeThought += thoughtDelta;
        if (textDelta) rawText += textDelta;
        if (textDelta || thoughtDelta) {
          const split = splitThinkingTags(rawText);
          const combinedReasoning = [nativeThought, split.reasoning].filter(Boolean).join('\n');
          callbacks.onChunk(textDelta, split.content, combinedReasoning);
        }
      } catch {
        // Ignore partial or heartbeat JSON lines
      }
    }
  }

  const finalSplit = splitThinkingTags(rawText);
  const finalResult: ParsedThoughts = {
    content: finalSplit.content,
    reasoning: [nativeThought, finalSplit.reasoning].filter(Boolean).join('\n'),
  };
  callbacks.onDone?.(finalResult.content, finalResult.reasoning);
  return finalResult;
}
