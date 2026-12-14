import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { CheckView } from '../../shared/CheckView';
import { CATEGORY_LABELS } from '../../shared/constants';
import type { Match } from '../../shared/types';
import { placePanel } from './placement';
import type { CardState, Rect, Status, Store, UIActions, UIState } from './store';

const BADGE = 22;
const CARD_WIDTH = 320;

type Props = { store: Store<UIState>; actions: UIActions; remoteActions: (ownerFrameId: number) => UIActions };

/** The badge's box: the summary opens from it. */
const badgeRect = (anchor: Rect): Rect => ({ left: anchor.right - BADGE - 4, top: anchor.bottom - BADGE - 4, right: anchor.right - 4, bottom: anchor.bottom - 4 });

/** Measures the panel before paint and places it inside the viewport (see placePanel). */
function usePlacement(anchor: Rect, align: 'start' | 'end') {
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ left: 0, top: 0, visibility: 'hidden' });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const p = placePanel(anchor, { width: el.offsetWidth, height: el.offsetHeight }, { width: innerWidth, height: innerHeight }, { align });
    // Runs after every render (content changes the height); only a real move re-renders.
    setStyle((s) => (s.left === p.left && s.top === p.top && s.visibility === undefined ? s : { left: p.left, top: p.top }));
  });
  return [ref, style] as const;
}

export function App({ store, actions, remoteActions }: Props) {
  const state = useSyncExternalStore(store.subscribe, store.get);
  const remote = state.remote;
  const owner = remote?.ownerFrameId;
  const forOwner = useMemo(() => (owner === undefined ? null : remoteActions(owner)), [owner, remoteActions]);
  // preventDefault on mousedown keeps focus (and the caret) in the page's editor while using the UI.
  return (
    <div onMouseDown={(e) => e.preventDefault()}>
      {state.anchor && state.status !== 'idle' && <Badge state={state} anchor={state.anchor} actions={actions} />}
      {!state.portal && state.anchor && state.summaryOpen && <Summary view={state} anchor={state.anchor} actions={actions} />}
      {remote?.summary && forOwner && <Summary view={remote.summary} anchor={remote.summary.anchor} actions={forOwner} />}
      {!state.portal && state.card && <Card card={state.card} actions={actions} />}
      {remote?.card && forOwner && <Card card={remote.card} actions={forOwner} />}
      {state.selection !== null && <SelectionModal text={state.selection} actions={actions} />}
    </div>
  );
}

function Badge({ state, anchor, actions }: { state: UIState; anchor: Rect; actions: UIActions }) {
  const count = state.matches.length;
  const style = { left: anchor.right - BADGE - 4, top: anchor.bottom - BADGE - 4 };
  let cls = 'badge';
  let label: string;
  let content: ReactNode;
  if (state.status === 'checking') {
    cls += ' badge-busy';
    label = 'Verificando…';
    content = <span className="spinner" />;
  } else if (state.status === 'error') {
    cls += ' badge-error';
    label = state.error || 'Erro ao verificar';
    content = '!';
  } else if (count === 0) {
    cls += ' badge-ok';
    label = 'Nenhum problema encontrado';
    content = '✓';
  } else {
    cls += ' badge-count';
    label = `${count} problema(s) encontrado(s)`;
    content = count > 99 ? '99+' : count;
  }
  return (
    <button className={cls} style={style} title={label} aria-label={label} onClick={actions.toggleSummary}>
      {content}
    </button>
  );
}

type SummaryView = { matches: Match[]; text: string; status: Status; error: string };

function Summary({ view: state, anchor, actions }: { view: SummaryView; anchor: Rect; actions: UIActions }) {
  const fixable = state.matches.filter((m) => m.replacements.length).length;
  const [ref, position] = usePlacement(badgeRect(anchor), 'end');
  const word = (m: Match) => state.text.slice(m.offset, m.offset + m.length);
  return (
    <div ref={ref} className="panel summary" style={position} role="dialog" aria-label="Resumo da verificação">
      <div className="panel-head">
        <strong>{state.matches.length ? `${state.matches.length} problema(s)` : 'Tudo certo!'}</strong>
        <button className="icon" onClick={actions.toggleSummary} aria-label="Fechar">×</button>
      </div>
      {state.status === 'error' && <p className="error">{state.error}</p>}
      {state.matches.length === 0 ? (
        <p className="muted">Nenhum problema encontrado neste campo.</p>
      ) : (
        <ul className="list">
          {state.matches.map((m) => (
            <li key={m.id}>
              <button className="row" onClick={() => actions.openCard(m)}>
                <span className={`dot dot-${m.category}`} />
                <span className="strike">{word(m)}</span>
                {m.replacements[0] !== undefined && <span className="arrow">→ {m.replacements[0] || '(remover)'}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button className="primary" disabled={!fixable} onClick={actions.fixAll}>
        Corrigir tudo{fixable ? ` (${fixable})` : ''}
      </button>
      <button className="secondary" disabled={!state.text.trim()} onClick={() => actions.rewriteWithAI()}>
        Reformular com IA
      </button>
    </div>
  );
}

/** In-page fallback for the side panel: checks the selected text in a modal. */
function SelectionModal({ text, actions }: { text: string; actions: UIActions }) {
  return (
    <div className="backdrop" onClick={(e) => e.target === e.currentTarget && actions.closeSelection()}>
      <div className="panel modal" role="dialog" aria-modal="true" aria-label="OmniSpell — texto selecionado">
        <div className="panel-head">
          <strong>OmniSpell — texto selecionado</strong>
          <button className="icon" onClick={actions.closeSelection} aria-label="Fechar">×</button>
        </div>
        <CheckView text={text} />
      </div>
    </div>
  );
}

function Card({ card, actions }: { card: CardState; actions: UIActions }) {
  const { match, rect, word } = card;
  const [ref, position] = usePlacement(rect, 'start');
  return (
    <div
      ref={ref}
      className="panel card"
      style={{ ...position, width: CARD_WIDTH }}
      role="dialog"
      aria-label="Sugestão de correção"
      onMouseEnter={() => actions.cardHover(true)}
      onMouseLeave={() => actions.cardHover(false)}
    >
      <div className="panel-head">
        <span className={`tag tag-${match.category}`}>{CATEGORY_LABELS[match.category]}</span>
        <button className="icon" onClick={actions.closeCard} aria-label="Fechar">×</button>
      </div>
      {match.shortMessage && <strong className="title">{match.shortMessage}</strong>}
      <p className="message">{match.message}</p>
      <div className="suggestions">
        {match.replacements.length ? (
          match.replacements.map((r, i) => (
            <button key={i} className="suggestion" onClick={() => actions.apply(match, r)}>
              {r || '(remover)'}
            </button>
          ))
        ) : (
          <span className="muted">Nenhuma sugestão disponível.</span>
        )}
      </div>
      <div className="footer">
        <button className="link" onClick={() => actions.ignoreRule(match)}>Ignorar regra</button>
        <button className="link" onClick={() => actions.rewriteWithAI(match)}>Reformular com IA</button>
        {match.category === 'spelling' && (
          <button className="link" onClick={() => actions.addToDictionary(word)}>Adicionar ao dicionário</button>
        )}
      </div>
    </div>
  );
}
