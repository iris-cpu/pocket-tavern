import React, { useEffect, useState } from 'react';
import type {
  CharacterCard,
  ChatMessage,
  ChatSession,
  Persona,
  Preset,
  ProviderConfig,
  WorldBook,
} from '@pocket-tavern/core';
import {
  createDemoCharacter,
  createInitialState,
  loadAppState,
  saveAppState,
  type AppState,
  type WebDavConfig,
} from './db';
import { OnboardingSheet } from './components/OnboardingSheet';
import { CharactersView } from './components/CharactersView';
import { ImportView } from './components/ImportView';
import { ChatView } from './components/ChatView';
import { SettingsSyncView } from './components/SettingsSyncView';
import { AutoSync, useAutoSync, nativeAndroid } from './components/AutoSync';

type Tab = 'chat' | 'characters' | 'import' | 'settings';

function createSessionForCharacter(char: CharacterCard): ChatSession {
  const now = Date.now();
  const greetings = [char.firstMes, ...char.alternateGreetings].filter((g) => g.trim().length > 0);
  const messages: ChatMessage[] =
    greetings.length > 0
      ? [
          {
            id: `msg_${now}_opening`,
            role: 'assistant',
            swipes: greetings.map((g, i) => ({ content: g, createdAt: now + i })),
            activeSwipe: 0,
            createdAt: now,
          },
        ]
      : [];

  return {
    id: `chat_${now}_${Math.random().toString(36).slice(2, 6)}`,
    characterId: char.id,
    title: char.name,
    messages,
    variables: {},
    updatedAt: now,
  };
}

export const App: React.FC = () => {
  const [state, setState] = useState<AppState>(() => createInitialState());
  const [hydrated, setHydrated] = useState(false);
  const [tab, setTab] = useState<Tab>('characters');
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [generating,setGenerating]=useState(0);
  const [storageError,setStorageError]=useState(false);
  const sync=useAutoSync(state,setState,hydrated,generating>0 || showOnboarding || storageError);

  useEffect(() => {
    loadAppState().then((loaded) => {
      setState(loaded);
      setHydrated(true);
      if (!loaded.onboardingDone) {
        setShowOnboarding(true);
      } else if (loaded.activeChatId) {
        setTab('chat');
      }
    });
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', state.theme);
  }, [state.theme]);

  useEffect(() => {
    if (!hydrated) return;
    saveAppState(state).then(()=>setStorageError(false)).catch(()=>setStorageError(true));
  }, [state, hydrated]);

  const activeProvider =
    state.providers.find((p) => p.id === state.activeProviderId) ?? state.providers[0];
  const activePreset =
    state.presets.find((p) => p.id === state.activePresetId) ?? state.presets[0];
  const activePersona = state.personas.find((p) => p.isDefault) ?? state.personas[0];
  const activeCharacter =
    state.characters.find((c) => c.id === state.activeCharacterId) ?? null;
  const activeSession =
    state.chats.find((c) => c.id === state.activeChatId) ?? null;

  const openCharacterChat = (char: CharacterCard, currentState: AppState): AppState => {
    const existing = currentState.chats.find((s) => s.characterId === char.id);
    if (existing) {
      return {
        ...currentState,
        activeCharacterId: char.id,
        activeChatId: existing.id,
      };
    }
    const created = createSessionForCharacter(char);
    return {
      ...currentState,
      activeCharacterId: char.id,
      activeChatId: created.id,
      chats: [created, ...currentState.chats],
    };
  };

  const handleSelectCharacter = (charId: string) => {
    setState((prev) => {
      const char = prev.characters.find((c) => c.id === charId);
      if (!char) return prev;
      return openCharacterChat(char, prev);
    });
    setTab('chat');
  };

  const handleLoadDemo = () => {
    const demo = createDemoCharacter();
    setState((prev) => {
      const exists = prev.characters.find((c) => c.id === demo.id);
      const characters = exists ? prev.characters : [demo, ...prev.characters];
      return openCharacterChat(exists ?? demo, { ...prev, characters });
    });
    setTab('chat');
  };

  const handleImportCharacter = (char: CharacterCard, wb?: WorldBook) => {
    setState((prev) => {
      const nextState: AppState = {
        ...prev,
        characters: [char, ...prev.characters],
        worldBooks: wb ? [wb, ...prev.worldBooks] : prev.worldBooks,
      };
      return openCharacterChat(char, nextState);
    });
  };

  const handleImportPreset = (preset: Preset) => {
    setState((prev) => ({
      ...prev,
      presets: [preset, ...prev.presets],
      activePresetId: preset.id,
    }));
  };

  const handleImportWorldBook = (wb: WorldBook) => {
    setState((prev) => ({
      ...prev,
      worldBooks: [wb, ...prev.worldBooks],
    }));
  };

  const handleImportChatMessages = (messages: ChatMessage[]) => {
    setState((prev) => {
      if (!prev.activeChatId) return prev;
      return {
        ...prev,
        chats: prev.chats.map((c) =>
          c.id === prev.activeChatId ? { ...c, messages, updatedAt: Date.now() } : c,
        ),
      };
    });
    setTab('chat');
  };

  const handleToggleWorldBookEntry = (wbId: string, entryIndex: number) => {
    setState((prev) => ({
      ...prev,
      worldBooks: prev.worldBooks.map((wb) =>
        wb.id === wbId
          ? {
              ...wb,
              entries: wb.entries.map((e, idx) =>
                idx === entryIndex ? { ...e, enabled: !e.enabled } : e,
              ),
              updatedAt: Date.now(),
            }
          : wb,
      ),
    }));
  };

  const handleDeleteCharacter = (charId: string) => {
    setState((prev) => ({
      ...prev,
      characters: prev.characters.filter((c) => c.id !== charId),
      worldBooks: prev.worldBooks.filter(
        (wb) => !(wb.boundCharacterIds.length === 1 && wb.boundCharacterIds[0] === charId),
      ),
      chats: prev.chats.filter((s) => s.characterId !== charId),
      activeCharacterId: prev.activeCharacterId === charId ? null : prev.activeCharacterId,
      activeChatId:
        prev.chats.find((s) => s.id === prev.activeChatId)?.characterId === charId
          ? null
          : prev.activeChatId,
    }));
  };

  const handleUpdateProvider = (updated: ProviderConfig) => {
    setState((prev) => ({
      ...prev,
      providers: prev.providers.map((p) => (p.id === updated.id ? updated : p)),
    }));
  };

  const handleUpdatePersona = (updated: Persona) => {
    setState((prev) => ({
      ...prev,
      personas: prev.personas.map((p) => (p.id === updated.id ? updated : p)),
    }));
  };

  const handleUpdateWebDav = (cfg: WebDavConfig) => {
    setState((prev) => ({ ...prev, webdav: cfg }));
  };

  return (
    <div className="app-shell">
      {storageError && <div role="alert" className="banner err">本机保存失败，已暂停同步。请导出备份并检查剩余空间。</div>}
      <main className="main-area">
        {tab === 'chat' && (
          <ChatView
            character={activeCharacter}
            session={activeSession}
            sessions={state.chats.filter(c=>c.characterId===activeCharacter?.id)}
            onSession={id=>setState(prev=>({...prev,activeChatId:id}))}
            onGenerating={running=>setGenerating(n=>Math.max(0,n+(running?1:-1)))}
            provider={activeProvider}
            preset={activePreset}
            presets={state.presets}
            persona={activePersona}
            worldBooks={state.worldBooks}
            onUpdateSession={(updated) =>
              setState((prev) => ({
                ...prev,
                chats: prev.chats.map((s) => (s.id === updated.id ? updated : s)),
              }))
            }
            onNewSession={() => {
              if (!activeCharacter) return;
              const fresh = createSessionForCharacter(activeCharacter);
              setState((prev) => ({
                ...prev,
                chats: [fresh, ...prev.chats],
                activeChatId: fresh.id,
              }));
            }}
            onSwitchModel={(model) =>
              handleUpdateProvider({ ...activeProvider, selectedModel: model, updatedAt: Date.now() })
            }
            onSwitchPreset={(id) => setState((prev) => ({ ...prev, activePresetId: id }))}
            onGoCharacters={() => setTab('characters')}
            onOpenOnboarding={() => setShowOnboarding(true)}
          />
        )}

        {tab === 'characters' && (
          <CharactersView
            characters={state.characters}
            worldBooks={state.worldBooks}
            activeCharacterId={state.activeCharacterId}
            onSelectCharacter={handleSelectCharacter}
            onToggleWorldBookEntry={handleToggleWorldBookEntry}
            onDeleteCharacter={handleDeleteCharacter}
            onLoadDemo={handleLoadDemo}
            onGoImport={() => setTab('import')}
          />
        )}

        {tab === 'import' && (
          <ImportView
            activeCharacterId={state.activeCharacterId}
            onImportCharacter={handleImportCharacter}
            onImportPreset={handleImportPreset}
            onImportWorldBook={handleImportWorldBook}
            onImportChatMessages={handleImportChatMessages}
            onLoadDemo={handleLoadDemo}
          />
        )}

        {tab === 'settings' && (
          <SettingsSyncView
            autoSync={<AutoSync sync={sync} warnings={state.lan?.warnings} clear={()=>setState(s=>({...s,lan:s.lan?{...s.lan,warnings:[]}:undefined}))}/>}
            state={state}
            onUpdateProvider={handleUpdateProvider}
            onSelectProvider={(id) => setState((prev) => ({ ...prev, activeProviderId: id }))}
            onUpdatePersona={handleUpdatePersona}
            onSelectPreset={(id) => setState((prev) => ({ ...prev, activePresetId: id }))}
            onToggleTheme={() =>
              setState((prev) => ({ ...prev, theme: prev.theme === 'dark' ? 'light' : 'dark' }))
            }
            onUpdateWebDav={handleWebDav => handleUpdateWebDav(handleWebDav)}
            onRestoreState={(next) => {sync.disconnect();setState({ ...next, onboardingDone: true });}}
          />
        )}
      </main>

      <nav className="bottom-nav">
        <button className={`nav-btn ${tab === 'chat' ? 'active' : ''}`} onClick={() => setTab('chat')}>
          <span className="ico">💬</span>
          <span>对话</span>
        </button>
        <button className={`nav-btn ${tab === 'characters' ? 'active' : ''}`} onClick={() => setTab('characters')}>
          <span className="ico">🃏</span>
          <span>角色</span>
        </button>
        <button className={`nav-btn ${tab === 'import' ? 'active' : ''}`} onClick={() => setTab('import')}>
          <span className="ico">📥</span>
          <span>导入</span>
        </button>
        <button className={`nav-btn ${tab === 'settings' ? 'active' : ''}`} onClick={() => setTab('settings')}>
          <span className="ico">⚙️</span>
          <span>设置/同步</span>
        </button>
      </nav>

      {showOnboarding && (
        <OnboardingSheet
          providers={state.providers}
          activeProviderId={state.activeProviderId}
          persona={activePersona}
          onPair={nativeAndroid?()=>{
            setState(prev=>({...prev,onboardingDone:true}));
            setShowOnboarding(false);
            setTab('settings');
          }:undefined}
          onComplete={(updatedProvider, updatedPersona) => {
            setState((prev) => ({
              ...prev,
              onboardingDone: true,
              activeProviderId: updatedProvider.id,
              providers: prev.providers.map((p) =>
                p.id === updatedProvider.id ? updatedProvider : p,
              ),
              personas: prev.personas.map((p) =>
                p.id === updatedPersona.id ? updatedPersona : p,
              ),
            }));
            setShowOnboarding(false);
          }}
          onSkip={() => {
            setState((prev) => ({ ...prev, onboardingDone: true }));
            setShowOnboarding(false);
          }}
        />
      )}
    </div>
  );
};
