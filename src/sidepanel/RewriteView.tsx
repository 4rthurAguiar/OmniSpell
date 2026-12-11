import { useEffect, useRef, useState } from 'react';
import { APPLY_REWRITE_MSG, REWRITE_CONFIG_KEY, REWRITE_MODES } from '../shared/constants';
import { streamRewrite } from '../shared/rewrite-client';
import { getRewriteConfig } from '../shared/storage';
import type { ApplyRewriteMessage, PanelRequest, RewriteMode } from '../shared/types';
import { REWRITE_PRESETS, originPattern, resolveRewriteConfig, rewriteConfigProblem } from '../providers/rewrite/presets';

type Status = 'idle' | 'streaming' | 'done' | 'error' | 'cancelled';

interface Readiness {
  /** What prevents rewriting (missing key, missing host permission...), or null when ready. */
  problem: string | null;
  /** Provider and model that will be used, e.g. "Google Gemini API (Free Tier) · gemini-3.5-flash-lite". */
  provider: string;
}

async function readiness(): Promise<Readiness> {
  const config = await getRewriteConfig();
  const resolved = resolveRewriteConfig(config);
  const provider = `${REWRITE_PRESETS[resolved.preset].label} · ${resolved.model}`;
  const problem = rewriteConfigProblem(config);
  if (problem) return { problem, provider };
  const pattern = originPattern(resolved.url);
  const granted = await chrome.permissions.contains({ origins: [pattern] });
  return { provider, problem: granted ? null : `Permissão de acesso a ${pattern.replace('/*', '')} ainda não concedida: abra as Configurações e clique em “Salvar”.` };
}

/** Readiness kept live: re-evaluated when the user saves the rewrite settings. */
function useReadiness(): Readiness | undefined {
  const [state, setState] = useState<Readiness | undefined>(undefined);
  useEffect(() => {
    const update = () => void readiness().then(setState);
    update();
    const onStorage = (changes: Record<string, unknown>, area: string) => area === 'local' && REWRITE_CONFIG_KEY in changes && update();
    chrome.storage.onChanged.addListener(onStorage);
    chrome.permissions.onAdded.addListener(update);
    return () => {
      chrome.storage.onChanged.removeListener(onStorage);
      chrome.permissions.onAdded.removeListener(update);
    };
  }, []);
  return state;
}

export function RewriteView({ request, hold }: { request: PanelRequest | null; hold: <T>(work: Promise<T>) => Promise<T> }) {
  const ready = useReadiness();
  const problem = ready === undefined ? undefined : ready.problem;
  const [input, setInput] = useState(request?.text ?? '');
  const [mode, setMode] = useState<RewriteMode>('fluent');
  const [output, setOutput] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [message, setMessage] = useState('');
  const cancelRef = useRef<(() => void) | null>(null);
  const autoStarted = useRef(false);

  const run = (text: string, m: RewriteMode) => {
    if (!text.trim()) return;
    cancelRef.current?.();
    setOutput('');
    setMessage('');
    setStatus('streaming');
    cancelRef.current = streamRewrite(text, m, {
      onChunk: (delta) => setOutput((o) => o + delta),
      onDone: () => setStatus('done'),
      onError: (error) => {
        setMessage(error);
        setStatus('error');
      },
    });
  };

  // A "Reformular com IA" request starts streaming as soon as the provider is ready.
  useEffect(() => {
    if (problem === null && request?.mode === 'rewrite' && !autoStarted.current) {
      autoStarted.current = true;
      run(request.text, mode);
    }
  }, [problem]);

  useEffect(() => () => cancelRef.current?.(), []);

  const cancel = () => {
    cancelRef.current?.();
    cancelRef.current = null;
    setStatus('cancelled');
  };

  const copy = async () => {
    await navigator.clipboard.writeText(output);
    setMessage('Texto copiado.');
  };

  const source = request?.source;
  const canApply = !!source?.editable && status === 'done' && !!output.trim();
  const apply = async () => {
    if (!source || !request) return;
    const msg: ApplyRewriteMessage = { type: APPLY_REWRITE_MSG, original: request.text, text: output.trim(), editorId: source.editorId, offset: source.offset };
    try {
      // Applying focuses the page's field: keep the panel open meanwhile.
      const res: { ok: boolean; error?: string } | undefined = await hold(chrome.tabs.sendMessage(source.tabId, msg, { frameId: source.frameId }));
      setMessage(res?.ok ? 'Texto aplicado no campo.' : (res?.error ?? 'Não foi possível aplicar no campo.'));
    } catch {
      setMessage('A aba de origem não está mais disponível.');
    }
  };

  return (
    <div className="rw">
      {problem && (
        <div className="rw-warning" role="alert">
          <p>{problem}</p>
          <button onClick={() => chrome.runtime.openOptionsPage()}>Abrir configurações</button>
        </div>
      )}
      <div className="rw-modes" role="radiogroup" aria-label="Modo de reescrita">
        {REWRITE_MODES.map((m) => (
          <button key={m.value} role="radio" aria-checked={mode === m.value} className={mode === m.value ? 'on' : ''} onClick={() => setMode(m.value)}>
            {m.label}
          </button>
        ))}
      </div>
      <label className="rw-label" htmlFor="rw-input">Texto original</label>
      <textarea id="rw-input" rows={5} value={input} onChange={(e) => setInput(e.target.value)} placeholder="Cole ou selecione um texto…" />
      <div className="rw-actions">
        {status === 'streaming' ? (
          <button onClick={cancel}>Cancelar</button>
        ) : (
          <button className="primary" disabled={!!problem || !input.trim()} onClick={() => run(input, mode)}>Reescrever</button>
        )}
      </div>
      {ready && <p className="rw-provider muted">{ready.provider}</p>}
      <label className="rw-label" htmlFor="rw-output">Resultado {status === 'streaming' && <span className="rw-live">• gerando…</span>}</label>
      <output id="rw-output" className="rw-output" aria-live="polite">{output || (status === 'idle' ? 'O texto reescrito aparece aqui.' : '')}</output>
      {status === 'error' && <p className="rw-error" role="alert">{message}</p>}
      {status !== 'error' && message && <p className="muted" role="status">{message}</p>}
      {status === 'cancelled' && <p className="muted">Reescrita cancelada.</p>}
      <div className="rw-actions">
        <button disabled={!output.trim() || status === 'streaming'} onClick={copy}>Copiar</button>
        {source?.editable && <button disabled={!canApply} onClick={apply}>Aplicar no campo</button>}
      </div>
    </div>
  );
}
