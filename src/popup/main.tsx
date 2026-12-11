import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { GDOCS_CHECK_MSG, LANGUAGES } from '../shared/constants';
import { saveSettings, toggleInList } from '../shared/storage';
import { Switch } from '../shared/Switch';
import type { Language } from '../shared/types';
import { useSettings } from '../shared/useSettings';
import '../shared/page.css';
import './popup.css';

function useCurrentTab(): { host: string; tab: chrome.tabs.Tab | null; isGoogleDoc: boolean } {
  const [state, setState] = useState<{ host: string; tab: chrome.tabs.Tab | null; isGoogleDoc: boolean }>({ host: '', tab: null, isGoogleDoc: false });
  useEffect(() => {
    // activeTab grants the tab URL while the popup is open.
    chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
      const url = tab?.url ? new URL(tab.url) : null;
      if (!url || !/^https?:$/.test(url.protocol)) return;
      setState({ host: url.hostname, tab, isGoogleDoc: url.origin === 'https://docs.google.com' && url.pathname.startsWith('/document/') });
    });
  }, []);
  return state;
}

/** Opens the side panel first (needs this click's user gesture), then the worker fills it with the doc text. */
function checkGoogleDoc(tab: chrome.tabs.Tab): void {
  if (tab.id === undefined) return;
  void chrome.sidePanel?.open({ windowId: tab.windowId }).catch(() => {});
  void chrome.runtime.sendMessage({ type: GDOCS_CHECK_MSG, tabId: tab.id });
  window.close();
}

function Popup() {
  const settings = useSettings();
  const { host, tab, isGoogleDoc } = useCurrentTab();
  if (!settings) return null;
  const siteDisabled = !!host && settings.disabledDomains.includes(host);

  return (
    <main>
      <header className="brand">
        <img src="../icons/icon48.png" alt="" />
        <h1>OmniSpell</h1>
      </header>

      <div className="row">
        <div>
          <strong>{settings.enabled ? 'Correção ativa' : 'Correção pausada'}</strong>
          <p className="muted">Liga ou pausa em todos os sites</p>
        </div>
        <Switch label="Correção ativa" checked={settings.enabled} onChange={(enabled) => saveSettings({ enabled })} />
      </div>

      <div className="row">
        <div>
          <strong>Desabilitar neste site</strong>
          <p className="muted">{host || 'Indisponível nesta página'}</p>
        </div>
        <Switch
          label="Desabilitar neste site"
          checked={siteDisabled}
          onChange={(on) => host && toggleInList('disabledDomains', host, on)}
        />
      </div>

      <div className="row">
        <label htmlFor="lang"><strong>Idioma</strong></label>
        <select id="lang" value={settings.language} onChange={(e) => saveSettings({ language: e.target.value as Language })}>
          {LANGUAGES.map((l) => (
            <option key={l.value} value={l.value}>{l.label}</option>
          ))}
        </select>
      </div>

      {isGoogleDoc && tab && (
        <div className="row">
          <div>
            <strong>Google Docs (experimental)</strong>
            <p className="muted">Lê o texto do documento e verifica no painel lateral</p>
          </div>
          <button className="primary" onClick={() => checkGoogleDoc(tab)}>Verificar</button>
        </div>
      )}

      <footer>
        <a href="#" onClick={(e) => { e.preventDefault(); void chrome.runtime.openOptionsPage(); window.close(); }}>Configurações</a>
      </footer>
    </main>
  );
}

// Close as soon as the user clicks outside the popup (Chrome/Brave).
window.addEventListener('blur', () => window.close());

createRoot(document.getElementById('root')!).render(<Popup />);
