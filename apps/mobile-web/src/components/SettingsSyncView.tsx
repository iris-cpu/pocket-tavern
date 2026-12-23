import React, { useRef, useState } from 'react';
import {
  decryptSyncPayload,
  encryptSyncPayload,
  fetchProviderModels,
  type EncryptedEnvelope,
  type Persona,
  type Preset,
  type ProviderConfig,
} from '@pocket-tavern/core';
import type { AppState, WebDavConfig } from '../db';

interface Props {
  autoSync: React.ReactNode;
  state: AppState;
  onUpdateProvider: (p: ProviderConfig) => void;
  onSelectProvider: (id: string) => void;
  onUpdatePersona: (p: Persona) => void;
  onSelectPreset: (id: string) => void;
  onToggleTheme: () => void;
  onUpdateWebDav: (cfg: WebDavConfig) => void;
  onRestoreState: (next: AppState) => void;
}

export const SettingsSyncView: React.FC<Props> = ({
  autoSync,
  state,
  onUpdateProvider,
  onSelectProvider,
  onUpdatePersona,
  onSelectPreset,
  onToggleTheme,
  onUpdateWebDav,
  onRestoreState,
}) => {
  const provider =
    state.providers.find((p) => p.id === state.activeProviderId) ?? state.providers[0];
  const persona = state.personas.find((p) => p.isDefault) ?? state.personas[0];

  const [syncPin, setSyncPin] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const restoreRef = useRef<HTMLInputElement>(null);

  const handleRefreshModels = async () => {
    setBusy(true);
    setMsg({ kind: 'info', text: '正在拉取最新模型列表...' });
    try {
      const models = await fetchProviderModels(provider);
      onUpdateProvider({
        ...provider,
        availableModels: models.length > 0 ? models : provider.availableModels,
        selectedModel: models.includes(provider.selectedModel)
          ? provider.selectedModel
          : models[0] ?? provider.selectedModel,
        updatedAt: Date.now(),
      });
      setMsg({ kind: 'ok', text: `连接成功！已更新 ${models.length} 个模型。` });
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : '拉取失败' });
    } finally {
      setBusy(false);
    }
  };

  const handleExportEncrypted = async () => {
    try {
      const env = await encryptSyncPayload(state, syncPin);
      const blob = new Blob([JSON.stringify(env, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pocket-tavern-backup-${new Date().toISOString().slice(0, 10)}.ptsync.json`;
      a.click();
      URL.revokeObjectURL(url);
      setMsg({ kind: 'ok', text: '已生成 AES-256 端到端加密备份（含 API Key、角色卡、预设和聊天记录）！' });
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : '加密备份失败' });
    }
  };

  const handleImportEncrypted = async (file: File | undefined) => {
    if (!file) return;
    try {
      const env = JSON.parse(await file.text()) as EncryptedEnvelope;
      const restored = await decryptSyncPayload<AppState>(env, syncPin);
      if (!restored || restored.version !== 1) throw new Error('备份文件格式无效');
      onRestoreState(restored);
      setMsg({ kind: 'ok', text: '解密恢复成功！密钥、角色卡、预设和聊天记录已全部同步。' });
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : '恢复失败' });
    }
  };

  const handleWebDavPush = async () => {
    const { url, username, password, remotePath } = state.webdav;
    if (!url.trim()) {
      setMsg({ kind: 'err', text: '请先填写 WebDAV 地址' });
      return;
    }
    setBusy(true);
    try {
      const env = await encryptSyncPayload(state, syncPin);
      const target = `${url.replace(/\/+$/, '')}/${remotePath.replace(/^\/+/, '')}`;
      const res = await fetch(target, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(username ? { Authorization: 'Basic ' + btoa(`${username}:${password}`) } : {}),
        },
        body: JSON.stringify(env),
      });
      if (!res.ok) throw new Error(`WebDAV 上传失败 (${res.status})`);
      setMsg({ kind: 'ok', text: '已加密推送到 WebDAV 云端！' });
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : 'WebDAV 上传失败' });
    } finally {
      setBusy(false);
    }
  };

  const handleWebDavPull = async () => {
    const { url, username, password, remotePath } = state.webdav;
    if (!url.trim()) {
      setMsg({ kind: 'err', text: '请先填写 WebDAV 地址' });
      return;
    }
    setBusy(true);
    try {
      const target = `${url.replace(/\/+$/, '')}/${remotePath.replace(/^\/+/, '')}`;
      const res = await fetch(target, {
        method: 'GET',
        headers: username ? { Authorization: 'Basic ' + btoa(`${username}:${password}`) } : {},
      });
      if (!res.ok) throw new Error(`WebDAV 拉取失败 (${res.status})`);
      const env = (await res.json()) as EncryptedEnvelope;
      const restored = await decryptSyncPayload<AppState>(env, syncPin);
      onRestoreState(restored);
      setMsg({ kind: 'ok', text: '已从 WebDAV 拉取并解密同步完成！' });
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : 'WebDAV 拉取失败' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="scroll-page">
      <div className="row">
        <div>
          <div style={{ fontSize: 18, fontWeight: 800 }}>设置与加密同步</div>
          <div className="muted">全量本地 IndexedDB 持久化，零 Termux 零后台断连</div>
        </div>
        <button className="btn sm" onClick={onToggleTheme}>
          {state.theme === 'dark' ? '☀️ 浅色' : '🌙 深色'}
        </button>
      </div>

      {msg && <div className={`banner ${msg.kind}`}>{msg.text}</div>}
      {autoSync}

      {/* Provider Settings */}
      <div className="card">
        <div className="row">
          <span className="label">模型渠道与密钥</span>
          <span className={`badge ${provider.apiKey ? 'ok' : 'warn'}`}>
            {provider.apiKey ? '密钥已保存' : '未填密钥'}
          </span>
        </div>
        <select
          className="select"
          value={provider.id}
          onChange={(e) => onSelectProvider(e.target.value)}
        >
          {state.providers.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>

        {provider.type !== 'gemini' && (
          <input
            className="input mono"
            value={provider.baseUrl}
            onChange={(e) => onUpdateProvider({ ...provider, baseUrl: e.target.value })}
            placeholder="Base URL"
          />
        )}

        <input
          className="input mono"
          type="password"
          value={provider.apiKey}
          onChange={(e) => onUpdateProvider({ ...provider, apiKey: e.target.value })}
          placeholder="API Key"
        />

        <div className="row">
          <input
            className="input mono"
            style={{ flex: 1 }}
            value={provider.selectedModel}
            onChange={(e) => onUpdateProvider({ ...provider, selectedModel: e.target.value })}
            placeholder="模型 ID"
          />
          <button className="btn primary sm" onClick={handleRefreshModels} disabled={busy}>
            刷新列表
          </button>
        </div>

        <div className="model-pills">
          {provider.availableModels.slice(0, 15).map((m) => (
            <button
              key={m}
              className={`model-pill ${provider.selectedModel === m ? 'active' : ''}`}
              onClick={() => onUpdateProvider({ ...provider, selectedModel: m })}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {/* Preset & Persona */}
      <div className="card">
        <span className="label">当前生效预设</span>
        <select
          className="select"
          value={state.activePresetId}
          onChange={(e) => onSelectPreset(e.target.value)}
        >
          {state.presets.map((p: Preset) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.compat.level} · 正则 {p.regexScripts.length})
            </option>
          ))}
        </select>

        <span className="label" style={{ marginTop: 4 }}>我的玩家人设 (Persona)</span>
        <input
          className="input"
          value={persona.name}
          onChange={(e) => onUpdatePersona({ ...persona, name: e.target.value })}
          placeholder="你的名字"
        />
        <textarea
          className="textarea"
          value={persona.description}
          onChange={(e) => onUpdatePersona({ ...persona, description: e.target.value })}
          placeholder="你的性别、性格与身份设定"
        />
      </div>

      {/* E2EE Encrypted Sync */}
      <div className="card">
        <div className="row">
          <span className="label">端到端加密跨端同步（含 API Key）</span>
          <span className="badge ok">AES-256-GCM</span>
        </div>
        <div className="muted">
          用同一个主密码打包/恢复，手机 ↔ 电脑一键全量同步，再也不用折腾 tar 或丢失 secrets.json
        </div>
        <input
          className="input mono"
          type="password"
          value={syncPin}
          onChange={(e) => setSyncPin(e.target.value)}
          placeholder="设置同步主密码（至少 4 位）"
        />

        <input
          ref={restoreRef}
          type="file"
          accept=".json,.ptsync"
          style={{ display: 'none' }}
          onChange={(e) => handleImportEncrypted(e.target.files?.[0])}
        />

        <div className="row">
          <button className="btn primary" style={{ flex: 1 }} onClick={handleExportEncrypted}>
            导出加密同步包
          </button>
          <button className="btn" style={{ flex: 1 }} onClick={() => restoreRef.current?.click()}>
            导入加密同步包
          </button>
        </div>

        <details style={{ marginTop: 4 }}>
          <summary className="label" style={{ cursor: 'pointer' }}>☁️ 高级：WebDAV 云端直连同步</summary>
          <div className="col" style={{ gap: 8, marginTop: 8 }}>
            <input
              className="input mono"
              value={state.webdav.url}
              onChange={(e) => onUpdateWebDav({ ...state.webdav, url: e.target.value })}
              placeholder="WebDAV 目录 URL（如坚果云/Alist）"
            />
            <div className="row">
              <input
                className="input"
                value={state.webdav.username}
                onChange={(e) => onUpdateWebDav({ ...state.webdav, username: e.target.value })}
                placeholder="账号"
              />
              <input
                className="input"
                type="password"
                value={state.webdav.password}
                onChange={(e) => onUpdateWebDav({ ...state.webdav, password: e.target.value })}
                placeholder="应用密码"
              />
            </div>
            <div className="row">
              <button className="btn sm" style={{ flex: 1 }} onClick={handleWebDavPush} disabled={busy}>
                推送到云端
              </button>
              <button className="btn sm" style={{ flex: 1 }} onClick={handleWebDavPull} disabled={busy}>
                从云端拉取
              </button>
            </div>
          </div>
        </details>
      </div>
    </div>
  );
};
