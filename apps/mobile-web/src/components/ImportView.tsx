import React, { useRef, useState } from 'react';
import {
  importChatFromStJsonl,
  normalizeWorldBookEntries,
  parseCharacterJson,
  parseCharacterPng,
  parsePresetJson,
  type CharacterCard,
  type ChatMessage,
  type Preset,
  type WorldBook,
} from '@pocket-tavern/core';

interface Props {
  activeCharacterId: string | null;
  onImportCharacter: (char: CharacterCard, worldBook?: WorldBook) => void;
  onImportPreset: (preset: Preset) => void;
  onImportWorldBook: (wb: WorldBook) => void;
  onImportChatMessages: (messages: ChatMessage[]) => void;
  onLoadDemo: () => void;
}

interface ImportReport {
  kind: 'ok' | 'warn' | 'err';
  title: string;
  detail: string;
}

export const ImportView: React.FC<Props> = ({
  activeCharacterId,
  onImportCharacter,
  onImportPreset,
  onImportWorldBook,
  onImportChatMessages,
  onLoadDemo,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [reports, setReports] = useState<ImportReport[]>([]);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const nextReports: ImportReport[] = [];

    for (const file of Array.from(fileList)) {
      const lower = file.name.toLowerCase();
      try {
        if (lower.endsWith('.png') || lower.endsWith('.webp') || file.type.startsWith('image/')) {
          const buf = await file.arrayBuffer();
          const bundle = parseCharacterPng(buf);
          onImportCharacter(bundle.character, bundle.embeddedWorldBook);
          const wbInfo = bundle.embeddedWorldBook
            ? `已自动提取 ${bundle.embeddedWorldBook.entries.length} 条世界书并隔离绑定到该角色（不污染全局）`
            : '无内嵌世界书';
          nextReports.push({
            kind: 'ok',
            title: `角色卡导入成功：${bundle.character.name}`,
            detail: `${1 + bundle.character.alternateGreetings.length} 个开场白 · ${wbInfo}`,
          });
        } else if (lower.endsWith('.jsonl')) {
          const text = await file.text();
          const msgs = importChatFromStJsonl(text);
          if (msgs.length === 0) {
            throw new Error('JSONL 文件中没有解析到有效聊天记录');
          }
          onImportChatMessages(msgs);
          nextReports.push({
            kind: 'ok',
            title: `聊天记录导入成功（${file.name}）`,
            detail: `共导入 ${msgs.length} 条消息（保留 Swipe 备选分支）`,
          });
        } else if (lower.endsWith('.json')) {
          const text = await file.text();
          const obj = JSON.parse(text) as Record<string, unknown>;

          if (Array.isArray(obj.prompts)) {
            const preset = parsePresetJson(obj, file.name);
            onImportPreset(preset);
            nextReports.push({
              kind: preset.compat.hasTavernHelper ? 'warn' : 'ok',
              title: `预设已导入并激活：${preset.name}（${preset.compat.level}）`,
              detail: preset.compat.summary,
            });
          } else if (obj.entries && typeof obj.entries === 'object') {
            const entries = normalizeWorldBookEntries(obj.entries);
            const wb: WorldBook = {
              id: `wb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: file.name.replace(/\.json$/i, ''),
              entries,
              boundCharacterIds: activeCharacterId ? [activeCharacterId] : [],
              updatedAt: Date.now(),
            };
            onImportWorldBook(wb);
            nextReports.push({
              kind: 'ok',
              title: `世界书导入成功：${wb.name}`,
              detail: `${entries.length} 个词条 · ${
                activeCharacterId ? '已自动绑定到当前角色' : '当前为独立世界书'
              }`,
            });
          } else if (obj.data || obj.first_mes || obj.description) {
            const bundle = parseCharacterJson(obj);
            onImportCharacter(bundle.character, bundle.embeddedWorldBook);
            nextReports.push({
              kind: 'ok',
              title: `JSON 角色卡导入成功：${bundle.character.name}`,
              detail: `${1 + bundle.character.alternateGreetings.length} 个开场白`,
            });
          } else {
            throw new Error('未识别的 JSON 格式（支持 ST 预设、角色卡、世界书）');
          }
        } else {
          throw new Error(`暂不支持的文件类型：${file.name}`);
        }
      } catch (err) {
        nextReports.push({
          kind: 'err',
          title: `导入失败：${file.name}`,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }

    setReports((prev) => [...nextReports, ...prev]);
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <div className="scroll-page">
      <div>
        <div style={{ fontSize: 18, fontWeight: 800 }}>傻瓜式一键导入</div>
        <div className="muted">无需区分入口——角色卡、预设、世界书、聊天记录全自动识别</div>
      </div>

      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".png,.webp,.json,.jsonl,image/png"
        style={{ display: 'none' }}
        onChange={(e) => handleFiles(e.target.files)}
      />

      <div
        className="drop-box"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleFiles(e.dataTransfer.files);
        }}
      >
        <div style={{ fontSize: 32 }}>📥</div>
        <div style={{ fontWeight: 700, fontSize: 15 }}>点这里选择文件（支持多选）</div>
        <div className="muted">
          支持 SillyTavern 角色卡 (.png / .json) · 预设 (.json) · 世界书 (.json) · 聊天记录 (.jsonl)
        </div>
        <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center', marginTop: 4 }}>
          <span className="badge ok">自动隔离内嵌世界书</span>
          <span className="badge info">自动检测 Discord 缩略图坑</span>
          <span className="badge pri">预设正则自动挂载</span>
        </div>
      </div>

      <div className="card">
        <div className="row">
          <div>
            <div style={{ fontWeight: 700, fontSize: 13.5 }}>手头暂时没卡？先试玩内置示例</div>
            <div className="muted">包含 3 个可切换开场白，30 秒测试全流程</div>
          </div>
          <button className="btn sm" onClick={onLoadDemo}>一键加载</button>
        </div>
      </div>

      {reports.length > 0 && (
        <div className="col" style={{ gap: 8 }}>
          <span className="label">最近导入记录</span>
          {reports.map((r, idx) => (
            <div key={idx} className={`banner ${r.kind}`}>
              <div style={{ fontWeight: 700 }}>{r.title}</div>
              <div style={{ marginTop: 2, opacity: 0.92 }}>{r.detail}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
