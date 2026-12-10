import { DEFAULT_SETTINGS, REWRITE_CONFIG_KEY } from './constants';
import type { RewriteConfig, Settings } from './types';

// Settings live as flat keys in chrome.storage.local; missing keys fall back to the defaults.
export async function getSettings(): Promise<Settings> {
  return (await chrome.storage.local.get(DEFAULT_SETTINGS)) as Settings;
}

export function saveSettings(patch: Partial<Settings>): Promise<void> {
  return chrome.storage.local.set(patch);
}

export function onSettingsChanged(cb: (s: Settings) => void): () => void {
  const listener = (_: unknown, area: string) => {
    if (area === 'local') getSettings().then(cb);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/** Adds or removes a value of a string-list setting. */
export async function toggleInList(key: 'disabledDomains' | 'dictionary' | 'ignoredRules', value: string, on: boolean) {
  const list = (await getSettings())[key].filter((v) => v !== value);
  await saveSettings({ [key]: on ? [...list, value] : list });
}

export function isHostDisabled(settings: Settings, hosts: string[]): boolean {
  return hosts.some((h) => h && settings.disabledDomains.includes(h));
}

const DEFAULT_REWRITE_CONFIG: RewriteConfig = { preset: 'ollama', url: '', model: '', apiKey: '' };

export async function getRewriteConfig(): Promise<RewriteConfig> {
  const stored = (await chrome.storage.local.get(REWRITE_CONFIG_KEY))[REWRITE_CONFIG_KEY] as Partial<RewriteConfig> | undefined;
  return { ...DEFAULT_REWRITE_CONFIG, ...stored };
}

export function saveRewriteConfig(config: RewriteConfig): Promise<void> {
  return chrome.storage.local.set({ [REWRITE_CONFIG_KEY]: config });
}
