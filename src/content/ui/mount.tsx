import { createRoot } from 'react-dom/client';
import { WIDGET_ATTR } from '../text-map';
import { App } from './App';
import { createStore, type Store, type UIActions, type UIState } from './store';
import { demoteTopLayer, isPopoverOpen, promoteTopLayer, resolveHostContainer } from './top-layer';
import css from './styles.css?inline';
import checkViewCss from '../../shared/check-view.css?inline';

const HOST_STYLE =
  'all:initial !important;position:fixed !important;top:0 !important;left:0 !important;width:0 !important;height:0 !important;' +
  'z-index:2147483647 !important;overflow:visible !important;pointer-events:auto !important;display:block !important;visibility:visible !important;opacity:1 !important;';

export interface UI {
  host: HTMLElement;
  /** Container (inside the shadow root) for textarea mirror overlays. */
  layer: HTMLElement;
  store: Store<UIState>;
  ensureAttached(target?: Element | null, bringToFront?: boolean): void;
  /** Unmounts React and removes the host element. */
  destroy(): void;
}

/** Mounts all in-page UI inside <spellcheck-ext-root>'s shadow root so page CSS and ours never mix. */
export function mountUI(actions: UIActions, remoteActions: (ownerFrameId: number) => UIActions): UI {
  const host = document.createElement('spellcheck-ext-root');
  host.setAttribute(WIDGET_ATTR, '');
  host.style.cssText = HOST_STYLE;
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = css + checkViewCss;
  const layer = document.createElement('div');
  const app = document.createElement('div');
  app.className = 'top-layer';
  shadow.append(style, layer, app);

  const ensureAttached = (target?: Element | null, bringToFront = false) => {
    const container = resolveHostContainer(document, target);
    const shouldMove = !host.isConnected || host.parentNode !== container || (bringToFront && container.lastElementChild !== host);
    if (!shouldMove) return;
    const wasOpen = isPopoverOpen(app);
    container.append(host);
    if (wasOpen) promoteTopLayer(app, true);
  };
  ensureAttached();

  const syncTopLayer = (visible: boolean, bringToFront: boolean) => {
    if (!visible) return demoteTopLayer(app);
    ensureAttached(undefined, bringToFront);
    promoteTopLayer(app, bringToFront);
  };

  const store = createStore<UIState>({ anchor: null, status: 'idle', error: '', matches: [], text: '', summaryOpen: false, card: null, selection: null, portal: false, remote: null });
  const root = createRoot(app);
  root.render(<App store={store} actions={actions} remoteActions={remoteActions} syncTopLayer={syncTopLayer} />);
  const destroy = () => {
    demoteTopLayer(app);
    root.unmount();
    host.remove();
  };
  return { host, layer, store, ensureAttached, destroy };
}
