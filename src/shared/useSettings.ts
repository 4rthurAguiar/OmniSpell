import { useEffect, useState } from 'react';
import { getSettings, onSettingsChanged } from './storage';
import type { Settings } from './types';

/** Current settings for extension pages (popup/options), kept live via chrome.storage.onChanged. */
export function useSettings(): Settings | null {
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => {
    getSettings().then(setSettings);
    return onSettingsChanged(setSettings);
  }, []);
  return settings;
}
