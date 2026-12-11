import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CheckView } from '../shared/CheckView';
import { SELECTION_KEY } from '../shared/constants';
import type { PanelRequest } from '../shared/types';
import { installAutoClose } from './autoclose';
import { RewriteView } from './RewriteView';
import '../shared/page.css';
import '../shared/check-view.css';
import './sidepanel.css';

/** Latest request written by the service worker to storage.session (selection, card, Google Docs). */
function usePanelRequest(): PanelRequest | null {
  const [request, setRequest] = useState<PanelRequest | null>(null);
  useEffect(() => {
    chrome.storage.session.get(SELECTION_KEY).then((v) => setRequest((v[SELECTION_KEY] as PanelRequest) ?? null));
    const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && changes[SELECTION_KEY]) setRequest((changes[SELECTION_KEY].newValue as PanelRequest) ?? null);
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, []);
  return request;
}

const autoClose = installAutoClose(window, chrome.runtime.onMessage);
autoClose.opened();
void chrome.windows?.getCurrent().then((w) => autoClose.setWindowId(w.id)).catch(() => {});

type Tab = 'check' | 'rewrite';

function SidePanel() {
  const request = usePanelRequest();
  const [tab, setTab] = useState<Tab>('check');
  useEffect(() => {
    if (request) autoClose.opened(); // a new request (re)opened the panel
    if (request && !request.loading) setTab(request.mode === 'rewrite' ? 'rewrite' : 'check');
  }, [request]);

  const tabButton = (id: Tab, label: string) => (
    <button role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls={`panel-${id}`} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
      {label}
    </button>
  );

  return (
    <main className="sp">
      <header className="brand">
        <img src="../icons/icon48.png" alt="" />
        <h1>OmniSpell</h1>
        <button className="sp-close" aria-label="Fechar" title="Fechar (Esc)" onClick={() => window.close()}>×</button>
      </header>
      <nav className="sp-tabs" role="tablist" aria-label="Modo">
        {tabButton('check', 'Verificação')}
        {tabButton('rewrite', 'Reescrever (IA)')}
      </nav>
      <section role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {request?.loading ? (
          <p className="muted">Lendo o texto…</p>
        ) : request?.error ? (
          <p className="rw-error" role="alert">{request.error}</p>
        ) : tab === 'check' ? (
          request?.text ? (
            <CheckView key={request.at} text={request.text} />
          ) : (
            <p className="muted">Selecione um texto em qualquer página, clique com o botão direito e escolha “Verificar texto selecionado”. No Google Docs, use o botão do popup do OmniSpell.</p>
          )
        ) : (
          <RewriteView key={request?.at ?? 0} request={request} hold={autoClose.hold} />
        )}
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<SidePanel />);
