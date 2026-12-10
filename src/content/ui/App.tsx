import { useSyncExternalStore, type ReactNode } from 'react';
import { CheckView } from '../../shared/CheckView';
import { CATEGORY_LABELS } from '../../shared/constants';
import type { Match } from '../../shared/types';
import type { CardState, Store, UIActions, UIState } from './store';

const BADGE = 22;
const CARD_WIDTH = 320;

type Props = { store: Store<UIState>; actions: UIActions };

export function App({ store, actions }: Props) {
  const state = useSyncExternalStore(store.subscribe, store.get);
  // preventDefault on mousedown keeps focus (and the caret) in the page's editor while using the UI.
  return (
    <div onMouseDown={(e) => e.preventDefault()}>
      {state.anchor && state.status !== 'idle' && <Badge state={state} anchor={state.anchor} actions={actions} />}
      {state.anchor && state.summaryOpen && <Summary state={state} anchor={state.anchor} actions={actions} />}
      {state.card && <Card card={state.card} actions={actions} />}
      {state.selection !== null && <SelectionModal text={state.selection} actions={actions} />}
    </div>
  );
}

function Badge({ state, anchor, actions }: { state: UIState; anchor: DOMRect; actions: UIActions }) {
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

function Summary({ state, anchor, actions }: { state: UIState; anchor: DOMRect; actions: UIActions }) {
  const fixable = state.matches.filter((m) => m.replacements.length).length;
  const right = Math.max(8, innerWidth - anchor.right);
  const position = anchor.bottom > 320 ? { right, bottom: innerHeight - anchor.bottom + BADGE + 8 } : { right, top: anchor.bottom + 4 };
  const word = (m: Match) => state.text.slice(m.offset, m.offset + m.length);
  return (
    <div className="panel summary" style={position} role="dialog" aria-label="Resumo da verificação">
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
  const left = Math.max(8, Math.min(rect.left, innerWidth - CARD_WIDTH - 8));
  const position = rect.bottom + 220 > innerHeight && rect.top > 220 ? { left, bottom: innerHeight - rect.top + 6 } : { left, top: rect.bottom + 6 };
  return (
    <div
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
