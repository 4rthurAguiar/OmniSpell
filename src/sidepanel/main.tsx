import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CheckView } from '../shared/CheckView';
import { SELECTION_KEY } from '../shared/constants';
import '../shared/page.css';
import '../shared/check-view.css';

type Request = { text: string; at: number };

/** Latest "Verificar texto selecionado" request, written by the service worker to storage.session. */
function useSelectionRequest(): Request | null {
  const [request, setRequest] = useState<Request | null>(null);
  useEffect(() => {
    chrome.storage.session.get(SELECTION_KEY).then((v) => setRequest((v[SELECTION_KEY] as Request) ?? null));
    const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && changes[SELECTION_KEY]) setRequest((changes[SELECTION_KEY].newValue as Request) ?? null);
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, []);
  return request;
}

function SidePanel() {
  const request = useSelectionRequest();
  return (
    <main style={{ padding: '14px 16px' }}>
      <header className="brand" style={{ marginBottom: 12 }}>
        <img src="../icons/icon48.png" alt="" />
        <h1>OmniSpell</h1>
      </header>
      {request ? (
        <CheckView key={request.at} text={request.text} />
      ) : (
        <p className="muted">Selecione um texto em qualquer página, clique com o botão direito e escolha “Verificar texto selecionado”.</p>
      )}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<SidePanel />);
