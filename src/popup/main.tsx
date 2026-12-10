import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LANGUAGES } from '../shared/constants';
import { saveSettings, toggleInList } from '../shared/storage';
import { Switch } from '../shared/Switch';
import type { Language } from '../shared/types';
import { useSettings } from '../shared/useSettings';
import '../shared/page.css';
import './popup.css';

function useCurrentHost(): string {
  const [host, setHost] = useState('');
  useEffect(() => {
    // activeTab grants the tab URL while the popup is open.
    chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
      const url = tab?.url ? new URL(tab.url) : null;
      if (url && /^https?:$/.test(url.protocol)) setHost(url.hostname);
    });
  }, []);
  return host;
}

function Popup() {
  const settings = useSettings();
  const host = useCurrentHost();
  if (!settings) return null;
  const siteDisabled = !!host && settings.disabledDomains.includes(host);

  return (
    <main>
      <header className="brand">
        <img src="../icons/icon48.png" alt="" />
        <h1>Spellcheck</h1>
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

      <footer>
        <a href="#" onClick={(e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); }}>Configurações</a>
      </footer>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Popup />);
