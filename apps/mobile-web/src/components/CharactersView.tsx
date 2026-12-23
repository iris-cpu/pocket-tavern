import React, { useState } from 'react';
import type { CharacterCard, WorldBook } from '@pocket-tavern/core';

interface Props {
  characters: CharacterCard[];
  worldBooks: WorldBook[];
  activeCharacterId: string | null;
  onSelectCharacter: (charId: string) => void;
  onToggleWorldBookEntry: (wbId: string, entryIndex: number) => void;
  onDeleteCharacter: (charId: string) => void;
  onLoadDemo: () => void;
  onGoImport: () => void;
}

export const CharactersView: React.FC<Props> = ({
  characters,
  worldBooks,
  activeCharacterId,
  onSelectCharacter,
  onToggleWorldBookEntry,
  onDeleteCharacter,
  onLoadDemo,
  onGoImport,
}) => {
  const [inspectCharId, setInspectCharId] = useState<string | null>(null);
  const inspectedChar = characters.find((c) => c.id === inspectCharId) ?? null;
  const boundBooks = inspectedChar
    ? worldBooks.filter((wb) => wb.boundCharacterIds.includes(inspectedChar.id))
    : [];

  return (
    <div className="scroll-page">
      <div className="row">
        <div>
          <div style={{ fontSize: 18, fontWeight: 800 }}>角色库</div>
          <div className="muted">点击任意角色开聊；内嵌世界书默认隔离绑定</div>
        </div>
        <button className="btn primary sm" onClick={onGoImport}>+ 导入卡</button>
      </div>

      {characters.length === 0 ? (
        <div className="card" style={{ alignItems: 'center', textAlign: 'center', padding: 26 }}>
          <div style={{ fontSize: 34 }}>🃏</div>
          <div style={{ fontWeight: 700, fontSize: 15 }}>还没有导入角色卡</div>
          <div className="muted">
            直接导入 Discord 下载的 PNG 角色卡原图，或先加载内置示例卡体验 30 秒开聊
          </div>
          <div className="row" style={{ marginTop: 8, width: '100%' }}>
            <button className="btn primary" style={{ flex: 1 }} onClick={onGoImport}>
              导入 PNG 角色卡
            </button>
            <button className="btn" style={{ flex: 1 }} onClick={onLoadDemo}>
              加载内置示例卡
            </button>
          </div>
        </div>
      ) : (
        <div className="char-grid">
          {characters.map((c) => {
            const wbCount = worldBooks
              .filter((wb) => wb.boundCharacterIds.includes(c.id))
              .reduce((acc, wb) => acc + wb.entries.length, 0);
            const greetingsCount = 1 + c.alternateGreetings.length;
            return (
              <div
                key={c.id}
                className="char-tile"
                style={{
                  borderColor: activeCharacterId === c.id ? 'var(--primary)' : undefined,
                }}
                onClick={() => onSelectCharacter(c.id)}
              >
                <div className="char-cover">
                  {c.avatarDataUrl ? (
                    <img src={c.avatarDataUrl} alt={c.name} />
                  ) : (
                    <span>{c.name.slice(0, 1)}</span>
                  )}
                </div>
                <div className="char-meta">
                  <div className="char-name">{c.name}</div>
                  <div className="row" style={{ flexWrap: 'wrap', gap: 4 }}>
                    <span className="badge info">{greetingsCount} 开场</span>
                    {wbCount > 0 && <span className="badge ok">世界书 {wbCount}</span>}
                  </div>
                  <div className="row" style={{ marginTop: 4 }}>
                    <button
                      className="btn sm"
                      style={{ flex: 1 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setInspectCharId(c.id);
                      }}
                    >
                      世界书 / 详情
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {inspectedChar && (
        <div className="sheet-backdrop" onClick={() => setInspectCharId(null)}>
          <div className="sheet-panel" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <div style={{ fontWeight: 800, fontSize: 16 }}>{inspectedChar.name}</div>
              <button className="btn sm" onClick={() => setInspectCharId(null)}>关闭</button>
            </div>
            {inspectedChar.creatorNotes && (
              <div className="banner info" style={{ whiteSpace: 'pre-wrap' }}>
                {inspectedChar.creatorNotes.slice(0, 400)}
              </div>
            )}

            {boundBooks.length > 0 ? (
              <div className="col" style={{ gap: 8 }}>
                <div className="row">
                  <span className="label">专属绑定世界书（绝不污染全局）</span>
                  <span className="badge ok">已隔离</span>
                </div>
                {boundBooks.map((wb) => (
                  <div key={wb.id} className="card" style={{ gap: 8 }}>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{wb.name}</div>
                    {wb.entries.map((entry, idx) => (
                      <div key={`${entry.uid}_${idx}`} className="row">
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                            {entry.constant ? '🔵 ' : '🟢 '}
                            {entry.comment}
                          </div>
                          <div className="muted" style={{ fontSize: 11 }}>
                            {entry.constant
                              ? '蓝灯常驻'
                              : `关键词: ${entry.keys.slice(0, 3).join(', ') || '无'}`}
                          </div>
                        </div>
                        <div
                          className={`switch ${entry.enabled ? 'on' : ''}`}
                          onClick={() => onToggleWorldBookEntry(wb.id, idx)}
                        />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ) : (
              <div className="muted">这张角色卡没有内嵌世界书。</div>
            )}

            <div className="row">
              <button
                className="btn primary"
                style={{ flex: 1 }}
                onClick={() => {
                  const id = inspectedChar.id;
                  setInspectCharId(null);
                  onSelectCharacter(id);
                }}
              >
                进入聊天
              </button>
              <button
                className="btn danger"
                onClick={() => {
                  const id = inspectedChar.id;
                  setInspectCharId(null);
                  onDeleteCharacter(id);
                }}
              >
                删除角色
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
