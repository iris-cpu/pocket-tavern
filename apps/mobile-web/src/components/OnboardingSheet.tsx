import React, { useState } from 'react';
import { fetchProviderModels, type Persona, type ProviderConfig } from '@pocket-tavern/core';

interface Props {
  onPair?: () => void;
  providers: ProviderConfig[];
  activeProviderId: string;
  persona: Persona;
  onComplete: (provider: ProviderConfig, persona: Persona) => void;
  onSkip: () => void;
}

export const OnboardingSheet: React.FC<Props> = ({
  onPair,
  providers,
  activeProviderId,
  persona,
  onComplete,
  onSkip,
}) => {
  const initial = providers.find((p) => p.id === activeProviderId) ?? providers[0];
  const [selectedId, setSelectedId] = useState(initial.id);
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl);
  const [apiKey, setApiKey] = useState(initial.apiKey);
  const [models, setModels] = useState<string[]>(initial.availableModels);
  const [selectedModel, setSelectedModel] = useState(initial.selectedModel);
  const [personaName, setPersonaName] = useState(persona.name);
  const [personaDesc, setPersonaDesc] = useState(persona.description);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);

  const currentTemplate = providers.find((p) => p.id === selectedId) ?? providers[0];

  const handleSelectProvider = (p: ProviderConfig) => {
    setSelectedId(p.id);
    setBaseUrl(p.baseUrl);
    setApiKey(p.apiKey);
    setModels(p.availableModels);
    setSelectedModel(p.selectedModel);
    setStatus(null);
  };

  const handleFetchModels = async () => {
    setLoading(true);
    setStatus({ kind: 'info', text: '正在直连测试并拉取最新模型列表...' });
    try {
      const candidate: ProviderConfig = {
        ...currentTemplate,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        selectedModel,
        availableModels: models,
        updatedAt: Date.now(),
      };
      const list = await fetchProviderModels(candidate);
      if (list.length > 0) {
        setModels(list);
        if (!list.includes(selectedModel)) {
          setSelectedModel(list[0]);
        }
        setStatus({ kind: 'ok', text: `连接成功！已自动拉取 ${list.length} 个可用模型。` });
      } else {
        setStatus({ kind: 'ok', text: '连接成功，请手动确认下方模型名称。' });
      }
    } catch (err) {
      setStatus({
        kind: 'err',
        text: err instanceof Error ? err.message : '连接失败，请检查 Key 或网络代理。',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleFinish = () => {
    const updatedProvider: ProviderConfig = {
      ...currentTemplate,
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim(),
      selectedModel: selectedModel.trim() || models[0] || 'gemini-4-neon',
      availableModels: models,
      updatedAt: Date.now(),
    };
    const updatedPersona: Persona = {
      ...persona,
      name: personaName.trim() || '旅人',
      description: personaDesc.trim(),
    };
    onComplete(updatedProvider, updatedPersona);
  };

  return (
    <div className="sheet-backdrop">
      <div className="sheet-panel">
        <div className="row">
          <div>
            <div style={{ fontSize: 18, fontWeight: 800 }}>⚡ 30 秒开箱上手</div>
            <div className="muted">无需 Termux、无需本地端口，直接连上模型就能玩</div>
          </div>
          <button className="btn sm" onClick={onSkip}>稍后配置</button>
        </div>
        {onPair && <button className="btn primary block" onClick={onPair}>从电脑同步 · 扫码配对</button>}

        <div className="col">
          <span className="label">第 1 步 · 选择模型渠道</span>
          <div className="chip-grid">
            {providers.map((p) => (
              <button
                key={p.id}
                className={`provider-chip ${p.id === selectedId ? 'active' : ''}`}
                onClick={() => handleSelectProvider(p)}
              >
                <div>{p.name}</div>
                <div className="muted" style={{ fontSize: 11, fontWeight: 400 }}>
                  {p.type === 'gemini' ? '原生直连 · 支持 CORS' : 'OpenAI 兼容接口'}
                </div>
              </button>
            ))}
          </div>
        </div>

        {currentTemplate.type !== 'gemini' && (
          <div className="col">
            <span className="label">接口地址 (Base URL)</span>
            <input
              className="input mono"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.openai.com/v1"
            />
          </div>
        )}

        <div className="col">
          <span className="label">第 2 步 · 粘贴 API Key（仅存本机）</span>
          <input
            className="input mono"
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="粘贴你的 Google AI Studio / OpenAI Key"
          />
          <button className="btn primary block" onClick={handleFetchModels} disabled={loading}>
            {loading ? '正在连接...' : '测试连接并自动拉取最新模型'}
          </button>
          {status && <div className={`banner ${status.kind}`}>{status.text}</div>}
        </div>

        <div className="col">
          <span className="label">选择模型（可直接点击或手动填写）</span>
          <div className="model-pills">
            {models.slice(0, 18).map((m) => (
              <button
                key={m}
                className={`model-pill ${selectedModel === m ? 'active' : ''}`}
                onClick={() => setSelectedModel(m)}
              >
                {m}
              </button>
            ))}
          </div>
          <input
            className="input mono"
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            placeholder="模型 ID，如 gemini-4-neon"
          />
        </div>

        <div className="col">
          <span className="label">第 3 步 · 角色怎么称呼你？（告别 User）</span>
          <div className="row">
            <input
              className="input"
              style={{ flex: 1 }}
              value={personaName}
              onChange={(e) => setPersonaName(e.target.value)}
              placeholder="你的名字，如 林屿"
            />
          </div>
          <input
            className="input"
            value={personaDesc}
            onChange={(e) => setPersonaDesc(e.target.value)}
            placeholder="一句话设定（如：男，性格温和，高三毕业生）"
          />
        </div>

        <button className="btn primary block" onClick={handleFinish}>
          保存并开始体验 →
        </button>
      </div>
    </div>
  );
};
