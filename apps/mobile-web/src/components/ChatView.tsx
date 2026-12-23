import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  applyRegexScripts,
  buildChatMessages,
  exportChatToStJsonl,
  getActiveContent,
  REGEX_PLACEMENT,
  replaceMacros,
  streamChatCompletion,
  type CharacterCard,
  type ChatMessage,
  type ChatSession,
  type Persona,
  type Preset,
  type ProviderConfig,
  type WorldBook,
} from '@pocket-tavern/core';

interface Props {
  sessions: ChatSession[];
  onSession: (id:string)=>void;
  onGenerating: (running:boolean)=>void;
  character: CharacterCard | null;
  session: ChatSession | null;
  provider: ProviderConfig;
  preset: Preset;
  presets: Preset[];
  persona: Persona;
  worldBooks: WorldBook[];
  onUpdateSession: (session: ChatSession) => void;
  onNewSession: () => void;
  onSwitchModel: (model: string) => void;
  onSwitchPreset: (presetId: string) => void;
  onGoCharacters: () => void;
  onOpenOnboarding: () => void;
}

/** Extract an embedded HTML status block if present so it renders cleanly in a sandboxed card */
function extractHtmlStatus(text: string): { mainText: string; statusHtml: string | null } {
  // Check ```html ... ``` code blocks or <details> / <div style= / <table blocks
  const fenced = text.match(/```html\s*([\s\S]*?)```/i);
  if (fenced) {
    return {
      mainText: text.replace(fenced[0], '').trim(),
      statusHtml: fenced[1].trim(),
    };
  }
  const detailsMatch = text.match(/(<details[\s\S]*?<\/details>)/i);
  if (detailsMatch) {
    return {
      mainText: text.replace(detailsMatch[0], '').trim(),
      statusHtml: detailsMatch[1].trim(),
    };
  }
  return { mainText: text, statusHtml: null };
}

function wrapSandboxDoc(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:10px;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;font-size:12.5px;line-height:1.5;color:#e5eaf5;background:#151923;}table{width:100%;border-collapse:collapse;}td,th{border:1px solid #2b3348;padding:4px 6px;}</style></head><body>${html}</body></html>`;
}

export const ChatView: React.FC<Props> = ({
  sessions,onSession,onGenerating,
  character,
  session,
  provider,
  preset,
  presets,
  persona,
  worldBooks,
  onUpdateSession,
  onNewSession,
  onSwitchModel,
  onSwitchPreset,
  onGoCharacters,
  onOpenOnboarding,
}) => {
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [showQuickBar, setShowQuickBar] = useState(false);
  const [lastTokenHint, setLastTokenHint] = useState<string>('');
  const abortRef = useRef<AbortController | null>(null);
  const feedEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session?.messages.length, streaming]);

  const macroCtx = useMemo(
    () => ({
      charName: character?.name ?? 'AI',
      userName: persona.name || 'User',
      personaDescription: persona.description,
      variables: session?.variables ?? {},
    }),
    [character, persona, session],
  );

  if (!character || !session) {
    return (
      <div className="scroll-page" style={{ justifyContent: 'center', alignItems: 'center', textAlign: 'center' }}>
        <div style={{ fontSize: 40 }}>💬</div>
        <div style={{ fontSize: 16, fontWeight: 700 }}>选择一个角色开始对话</div>
        <div className="muted">去「角色」页挑一张卡，或在「导入」页加载内置示例卡</div>
        <button className="btn primary" onClick={onGoCharacters}>前往角色库</button>
      </div>
    );
  }

  const runGeneration = async (targetSession: ChatSession, appendSwipeToLastAi: boolean) => {
    if (!provider.apiKey.trim()) {
      setErrorText('尚未填写 API Key，点上方齿轮或按钮即可 10 秒填入。');
      onOpenOnboarding();
      return;
    }

    setErrorText(null);
    const controller = new AbortController();
    abortRef.current = controller;

    // Messages sent as context (if re-rolling last AI message, exclude that last AI message from history)
    const contextMessages = appendSwipeToLastAi
      ? targetSession.messages.slice(0, -1)
      : targetSession.messages;

    const built = buildChatMessages({
      character,
      persona,
      preset,
      worldBooks,
      chatMessages: contextMessages,
      variables: targetSession.variables,
    });

    setLastTokenHint(
      `上下文 ~${built.estimatedTokens} tokens · 世界书触发 ${built.activatedWorldEntries.length} 条`,
    );

    const now = Date.now();
    let workingSession: ChatSession;

    if (appendSwipeToLastAi && targetSession.messages.length > 0) {
      const lastIdx = targetSession.messages.length - 1;
      const lastMsg = targetSession.messages[lastIdx];
      const nextSwipes = [...lastMsg.swipes, { content: '', reasoning: '', createdAt: now }];
      const updatedMsgs = [...targetSession.messages];
      updatedMsgs[lastIdx] = {
        ...lastMsg,
        swipes: nextSwipes,
        activeSwipe: nextSwipes.length - 1,
      };
      workingSession = { ...targetSession, messages: updatedMsgs, updatedAt: now };
    } else {
      const aiMsg: ChatMessage = {
        id: `msg_${now}_ai`,
        role: 'assistant',
        swipes: [{ content: '', reasoning: '', createdAt: now }],
        activeSwipe: 0,
        createdAt: now,
      };
      workingSession = {
        ...targetSession,
        messages: [...targetSession.messages, aiMsg],
        updatedAt: now,
      };
    }

    setStreaming(true);
    onGenerating(true);
    try {
      onUpdateSession(workingSession);
      await streamChatCompletion(provider, preset, built.messages, {
        signal: controller.signal,
        onChunk: (_delta, fullText, reasoning) => {
          const msgs = [...workingSession.messages];
          const lastIdx = msgs.length - 1;
          const last = msgs[lastIdx];
          const swipes = [...last.swipes];
          swipes[last.activeSwipe] = {
            ...swipes[last.activeSwipe],
            content: fullText,
            reasoning,
          };
          msgs[lastIdx] = { ...last, swipes };
          workingSession = { ...workingSession, messages: msgs, updatedAt: Date.now() };
          onUpdateSession(workingSession);
        },
      });
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setErrorText(err instanceof Error ? err.message : String(err));
      }
    } finally {
      onGenerating(false);
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const handleSend = async () => {
    const text = input.trim();
    if (!text || streaming) return;
    setInput('');
    const now = Date.now();
    const userMsg: ChatMessage = {
      id: `msg_${now}_u`,
      role: 'user',
      swipes: [{ content: text, createdAt: now }],
      activeSwipe: 0,
      createdAt: now,
    };
    const nextSession: ChatSession = {
      ...session,
      messages: [...session.messages, userMsg],
      updatedAt: now,
    };
    onUpdateSession(nextSession);
    await runGeneration(nextSession, false);
  };

  const handleSwipe = async (msgIndex: number, delta: number) => {
    if (streaming) return;
    const msg = session.messages[msgIndex];
    if (!msg) return;

    const targetSwipe = msg.activeSwipe + delta;
    // Swiping right past the last swipe on the final assistant message generates a brand new swipe!
    if (
      delta > 0 &&
      targetSwipe >= msg.swipes.length &&
      msgIndex === session.messages.length - 1 &&
      msg.role === 'assistant' &&
      msgIndex > 0
    ) {
      await runGeneration(session, true);
      return;
    }

    const wrapped = (targetSwipe + msg.swipes.length) % msg.swipes.length;
    const updated = [...session.messages];
    updated[msgIndex] = { ...msg, activeSwipe: wrapped };
    onUpdateSession({ ...session, messages: updated, updatedAt: Date.now() });
  };

  const handleSaveEdit = (msgIndex: number) => {
    const updated = [...session.messages];
    const msg = updated[msgIndex];
    const swipes = [...msg.swipes];
    swipes[msg.activeSwipe] = { ...swipes[msg.activeSwipe], content: editDraft };
    updated[msgIndex] = { ...msg, swipes };
    onUpdateSession({ ...session, messages: updated, updatedAt: Date.now() });
    setEditingMsgId(null);
  };

  const handleDeleteMsg = (msgIndex: number) => {
    const updated = session.messages.filter((_, i) => i !== msgIndex);
    onUpdateSession({ ...session, messages: updated, updatedAt: Date.now() });
  };

  const handleExportJsonl = () => {
    const content = exportChatToStJsonl(session, character.name, persona.name);
    const blob = new Blob([content], { type: 'application/jsonl' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${character.name}-${Date.now()}.jsonl`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {/* Top Header */}
      <div className="top-bar">
        <div className="row" style={{ minWidth: 0, flex: 1 }}>
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              overflow: 'hidden',
              background: 'var(--primary-soft)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            {character.avatarDataUrl ? (
              <img src={character.avatarDataUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              character.name.slice(0, 1)
            )}
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {character.name}
            </div>
            <div className="muted" style={{ fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {preset.name} · {persona.name}
            </div>
          </div>
        </div>
        <button className="badge ok" style={{ cursor: 'pointer' }} onClick={() => setShowQuickBar((v) => !v)}>
          {provider.selectedModel.slice(0, 18)} ▾
        </button>
      </div>

      {/* Collapsible Quick Control Bar */}
      {showQuickBar && (
        <div className="card" style={{ borderRadius: 0, borderLeft: 'none', borderRight: 'none', borderTop: 'none' }}>
          <div className="row">
            <span className="label">聊天记录</span>
            <select className="select" style={{width:'68%'}} disabled={streaming || !!editingMsgId}
              value={session.id} onChange={e=>onSession(e.target.value)}>
              {sessions.map(c=><option key={c.id} value={c.id}>{c.title} · {c.messages.length} 条</option>)}
            </select>
          </div>
          <div className="row">
            <span className="label">快速切模型</span>
            <select
              className="select mono"
              style={{ width: '62%', padding: '6px 8px' }}
              value={provider.selectedModel}
              onChange={(e) => onSwitchModel(e.target.value)}
            >
              {Array.from(new Set([provider.selectedModel, ...provider.availableModels])).map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
          <div className="row">
            <span className="label">当前预设</span>
            <select
              className="select"
              style={{ width: '62%', padding: '6px 8px' }}
              value={preset.id}
              onChange={(e) => onSwitchPreset(e.target.value)}
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          {lastTokenHint && <div className="muted">{lastTokenHint}</div>}
          <div className="row">
            <button className="btn sm" onClick={onNewSession}>新开一局对话</button>
            <button className="btn sm" onClick={handleExportJsonl}>导出 ST (.jsonl)</button>
          </div>
        </div>
      )}

      {/* Messages Feed */}
      <div className="chat-messages">
        {session.messages.map((msg, idx) => {
          const activeSwipeObj = msg.swipes[msg.activeSwipe] ?? msg.swipes[0];
          const rawContent = getActiveContent(msg);
          const displayRaw = replaceMacros(rawContent, macroCtx);
          const displayText =
            msg.role === 'assistant'
              ? applyRegexScripts(displayRaw, preset.regexScripts, {
                  placement: REGEX_PLACEMENT.AI_OUTPUT,
                  isDisplay: true,
                  isPrompt: false,
                  depth: session.messages.length - 1 - idx,
                })
              : displayRaw;

          const { mainText, statusHtml } =
            msg.role === 'assistant'
              ? extractHtmlStatus(displayText)
              : { mainText: displayText, statusHtml: null };

          const isLastAi = idx === session.messages.length - 1 && msg.role === 'assistant';
          const isEditing = editingMsgId === msg.id;

          return (
            <div key={msg.id} className={`msg-wrap ${msg.role}`}>
              <div className="msg-bubble">
                {activeSwipeObj?.reasoning && preset.showThoughts && (
                  <details className="thought-card">
                    <summary>💭 思考过程（点此展开）</summary>
                    <div style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}>{activeSwipeObj.reasoning}</div>
                  </details>
                )}

                {isEditing ? (
                  <div className="col" style={{ gap: 8 }}>
                    <textarea
                      className="textarea"
                      style={{ minHeight: 110 }}
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                    />
                    <div className="row">
                      <button className="btn primary sm" onClick={() => handleSaveEdit(idx)}>保存修改</button>
                      <button className="btn sm" onClick={() => setEditingMsgId(null)}>取消</button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div>{mainText || (streaming && isLastAi ? '正在生成中...' : '')}</div>
                    {statusHtml && (
                      <details className="status-sandbox" open>
                        <summary>📊 状态栏（沙箱隔离渲染）</summary>
                        <iframe
                          className="status-iframe"
                          sandbox=""
                          title="status-bar"
                          srcDoc={wrapSandboxDoc(statusHtml)}
                        />
                      </details>
                    )}
                  </>
                )}
              </div>

              {!isEditing && (
                <div className="msg-actions">
                  <div className="action-group">
                    {(msg.swipes.length > 1 || (isLastAi && idx > 0)) && (
                      <>
                        <button className="icon-chip" onClick={() => handleSwipe(idx, -1)} disabled={streaming}>
                          ◀
                        </button>
                        <span>
                          {msg.activeSwipe + 1} / {msg.swipes.length}
                        </span>
                        <button className="icon-chip" onClick={() => handleSwipe(idx, 1)} disabled={streaming}>
                          {isLastAi && idx > 0 && msg.activeSwipe === msg.swipes.length - 1 ? '▶ 新Roll' : '▶'}
                        </button>
                      </>
                    )}
                  </div>
                  <div className="action-group">
                    <button
                      className="icon-chip"
                      onClick={() => {
                        setEditingMsgId(msg.id);
                        setEditDraft(rawContent);
                      }}
                    >
                      ✏️ 编辑
                    </button>
                    {idx > 0 && (
                      <button className="icon-chip" onClick={() => handleDeleteMsg(idx)} disabled={streaming}>
                        🗑
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {errorText && <div className="banner err">{errorText}</div>}
        <div ref={feedEndRef} />
      </div>

      {/* Composer */}
      <div className="composer-bar">
        <textarea
          className="composer-input"
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={`以「${persona.name}」的身份回复 ${character.name}...`}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
        />
        {streaming ? (
          <button className="btn danger sm" onClick={() => abortRef.current?.abort()}>
            停止
          </button>
        ) : (
          <button className="btn primary sm" onClick={handleSend} disabled={!input.trim()}>
            发送
          </button>
        )}
      </div>
    </div>
  );
};
