import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DEFAULT_API_URL } from '../shared/constants';
import { saveSettings, toggleInList } from '../shared/storage';
import type { Settings } from '../shared/types';
import { Switch } from '../shared/Switch';
import { useSettings } from '../shared/useSettings';
import '../shared/page.css';
import './options.css';
import { RewriteSettings } from './RewriteSettings';

type ListKey = 'disabledDomains' | 'dictionary' | 'ignoredRules';

function ListEditor({ settings, field, title, hint, placeholder }: {
  settings: Settings; field: ListKey; title: string; hint: string; placeholder?: string;
}) {
  const [draft, setDraft] = useState('');
  const items = settings[field];
  const add = () => {
    const value = draft.trim();
    if (value) void toggleInList(field, value, true);
    setDraft('');
  };
  return (
    <section>
      <h2>{title}</h2>
      <p className="muted">{hint}</p>
      {placeholder && (
        <form className="add" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input type="text" value={draft} placeholder={placeholder} aria-label={placeholder} onChange={(e) => setDraft(e.target.value)} />
          <button type="submit">Adicionar</button>
        </form>
      )}
      {items.length === 0 ? (
        <p className="empty">Nenhum item.</p>
      ) : (
        <ul className="items">
          {items.map((item) => (
            <li key={item}>
              <code>{item}</code>
              <button onClick={() => toggleInList(field, item, false)} aria-label={`Remover ${item}`}>Remover</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ApiUrlEditor({ settings }: { settings: Settings }) {
  const [url, setUrl] = useState(settings.apiUrl);
  const [status, setStatus] = useState('');
  useEffect(() => setUrl(settings.apiUrl), [settings.apiUrl]);

  const save = async () => {
    const value = url.trim();
    if (value) {
      let parsed: URL;
      try {
        parsed = new URL(value);
      } catch {
        return setStatus('URL inválida.');
      }
      if (!/^https?:$/.test(parsed.protocol)) return setStatus('Use uma URL http:// ou https://.');
      // Only api.languagetool.org is granted at install time; ask for the custom server's origin.
      const granted = await chrome.permissions.request({ origins: [`${parsed.origin}/*`] });
      if (!granted) return setStatus('Permissão negada para acessar esse servidor.');
    }
    await saveSettings({ apiUrl: value });
    setStatus('Salvo.');
  };

  return (
    <section>
      <h2>Servidor LanguageTool</h2>
      <p className="muted">
        Deixe vazio para usar a API pública ({DEFAULT_API_URL}, ~20 req/min). Para self-hosted, ex.: <code>http://localhost:8010/v2/check</code>
      </p>
      <form className="add" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <input type="url" value={url} placeholder={DEFAULT_API_URL} aria-label="URL da API" onChange={(e) => { setUrl(e.target.value); setStatus(''); }} />
        <button type="submit" className="primary">Salvar</button>
      </form>
      {status && <p className="muted" role="status">{status}</p>}
    </section>
  );
}

function LanguageDetection({ settings }: { settings: Settings }) {
  return (
    <section>
      <div className="toggle-row">
        <div>
          <h2>Detecção de idioma local</h2>
          <p className="muted">
            Com o idioma em “Detectar automaticamente”, identifica português, inglês, espanhol, francês, alemão, italiano e holandês no
            próprio navegador (sem enviar nada extra) e manda o idioma certo ao LanguageTool. Textos curtos ou ambíguos usam a detecção do servidor.
          </p>
        </div>
        <Switch label="Detecção de idioma local" checked={settings.localLanguageDetection} onChange={(on) => saveSettings({ localLanguageDetection: on })} />
      </div>
    </section>
  );
}

function Options() {
  const settings = useSettings();
  if (!settings) return null;
  return (
    <main>
      <header className="brand">
        <img src="../icons/icon48.png" alt="" />
        <h1>OmniSpell — Configurações</h1>
      </header>
      <LanguageDetection settings={settings} />
      <ListEditor settings={settings} field="disabledDomains" title="Sites desabilitados" hint="A correção não roda nesses domínios (ex.: bancos)." placeholder="exemplo.com.br" />
      <ListEditor settings={settings} field="dictionary" title="Dicionário pessoal" hint="Palavras que nunca são marcadas como erro de ortografia." placeholder="Nova palavra" />
      <ListEditor settings={settings} field="ignoredRules" title="Regras ignoradas" hint="Regras desativadas pelo botão “Ignorar regra” do card." />
      <ApiUrlEditor settings={settings} />
      <RewriteSettings />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Options />);
