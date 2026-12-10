import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CATEGORY_LABELS } from './constants';
import { applyReplacements, rebase } from './text';
import type { CheckRequest, CheckResponse, Match } from './types';

type Result = { status: 'checking' | 'done' | 'error'; matches: Match[]; error: string };

/** Checks a standalone text (e.g. a page selection): marks issues, applies suggestions, copies the result. */
export function CheckView({ text: source }: { text: string }) {
  const [text, setText] = useState(source);
  const [result, setResult] = useState<Result>({ status: 'checking', matches: [], error: '' });
  const [copied, setCopied] = useState(false);
  const editorId = useMemo(() => crypto.randomUUID(), []);
  const revision = useRef(0);

  useEffect(() => setText(source), [source]);

  useEffect(() => {
    const rev = ++revision.current;
    setResult((r) => ({ ...r, status: 'checking' }));
    chrome.runtime
      .sendMessage<CheckRequest, CheckResponse>({ type: 'check', editorId, revision: rev, text })
      .then((res) => {
        if (rev !== revision.current || !res || (!res.ok && res.aborted)) return; // superseded
        setResult(res.ok ? { status: 'done', matches: res.matches, error: '' } : { status: 'error', matches: [], error: res.error });
      })
      .catch((e: unknown) => rev === revision.current && setResult({ status: 'error', matches: [], error: String(e) }));
  }, [text, editorId]);

  const update = (next: string, matches: Match[]) => {
    setResult((r) => ({ ...r, matches }));
    setText(next);
  };
  const apply = (m: Match, replacement: string) => {
    const next = applyReplacements(text, [{ ...m, replacement }]);
    update(next, rebase(result.matches, text, next));
  };
  const fixable = result.matches.filter((m) => m.replacements.length);
  const fixAll = () => update(applyReplacements(text, fixable.map((m) => ({ ...m, replacement: m.replacements[0] }))), []);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  // Text with non-overlapping matches underlined.
  const parts: ReactNode[] = [];
  let pos = 0;
  for (const m of [...result.matches].sort((a, b) => a.offset - b.offset)) {
    if (m.offset < pos) continue;
    parts.push(text.slice(pos, m.offset));
    parts.push(<span key={m.id} className={`cv-mark ${m.category}`} title={m.message}>{text.slice(m.offset, m.offset + m.length)}</span>);
    pos = m.offset + m.length;
  }
  parts.push(text.slice(pos));

  const status =
    result.status === 'checking' ? 'Verificando…'
    : result.status === 'error' ? result.error
    : result.matches.length ? `${result.matches.length} problema(s) encontrado(s)`
    : 'Nenhum problema encontrado.';

  return (
    <div className="cv">
      <p className={`cv-status${result.status === 'error' ? ' error' : ''}`} role="status">{status}</p>
      <pre className="cv-text">{parts}</pre>
      {result.matches.length > 0 && (
        <ul className="cv-list">
          {result.matches.map((m) => (
            <li key={m.id} className="cv-item">
              <span className={`cv-tag ${m.category}`}>{CATEGORY_LABELS[m.category]}</span>
              <span className="cv-word">{text.slice(m.offset, m.offset + m.length)}</span>
              <p className="cv-msg">{m.message}</p>
              <div className="cv-sugs">
                {m.replacements.map((r, i) => (
                  <button key={i} className="cv-sug" onClick={() => apply(m, r)}>{r || '(remover)'}</button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="cv-actions">
        <button className="cv-primary" disabled={!fixable.length} onClick={fixAll}>Corrigir tudo</button>
        <button onClick={copy}>{copied ? 'Copiado!' : 'Copiar texto corrigido'}</button>
      </div>
    </div>
  );
}
