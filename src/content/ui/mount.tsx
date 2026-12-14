import { createRoot } from 'react-dom/client';
import { WIDGET_ATTR } from '../text-map';
import { App } from './App';
import { createStore, type Store, type UIActions, type UIState } from './store';
import css from './styles.css?inline';
import checkViewCss from '../../shared/check-view.css?inline';

export interface UI {
  host: HTMLElement;
  /** Container (inside the shadow root) for textarea mirror overlays. */
  layer: HTMLElement;
  store: Store<UIState>;
  ensureAttached(): void;
  /** Unmounts React and removes the host element. */
  destroy(): void;
}

/** Mounts all in-page UI inside <spellcheck-ext-root>'s shadow root so page CSS and ours never mix. */
export function mountUI(actions: UIActions, remoteActions: (ownerFrameId: number) => UIActions): UI {
  const host = document.createElement('spellcheck-ext-root');
  host.setAttribute(WIDGET_ATTR, '');
  host.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = css + checkViewCss;
  const layer = document.createElement('div');
  const app = document.createElement('div');
  shadow.append(style, layer, app);
  const ensureAttached = () => {
    if (!host.isConnected) document.documentElement.append(host);
  };
  ensureAttached();

  const store = createStore<UIState>({ anchor: null, status: 'idle', error: '', matches: [], text: '', summaryOpen: false, card: null, selection: null, portal: false, remote: null });
  const root = createRoot(app);
  root.render(<App store={store} actions={actions} remoteActions={remoteActions} />);
  const destroy = () => {
    root.unmount();
    host.remove();
  };
  return { host, layer, store, ensureAttached, destroy };
}
