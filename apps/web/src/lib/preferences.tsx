'use client';

import { usePathname } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

const SOUND_KEY = 'ac_sound';
const LEGACY_THEME_KEY = 'ac_theme';
const THEME_KEYS = {
  workspace: 'ac_workspace_theme',
  console: 'ac_console_theme',
} as const;

interface Preferences {
  sound: boolean;
  setSound: (value: boolean) => void;
  theme: Theme;
  setTheme: (value: Theme) => void;
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the choice lasts for this page view only.
  }
}

function readTheme(key: string): Theme | undefined {
  const stored = read(key);
  return THEMES.find((theme) => theme === stored);
}

function applyTheme(theme: Theme): void {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

const PreferencesContext = createContext<Preferences | undefined>(undefined);

/** Per-browser interface preferences (never sent to the server). */
export function PreferencesProvider({
  children,
}: {
  children: ReactNode;
}): ReactNode {
  const pathname = usePathname();
  const scope =
    pathname === '/console' || pathname?.startsWith('/console/')
      ? 'console'
      : 'workspace';
  const [sound, setSoundState] = useState(true);
  const [themes, setThemes] = useState<Record<keyof typeof THEME_KEYS, Theme>>({
    workspace: 'system',
    console: 'system',
  });
  const theme = themes[scope];

  useEffect(() => {
    // Read after hydration so server and client first render agree.
    setSoundState(read(SOUND_KEY) !== 'off');
    // Both scopes inherit the old setting until they have their own choice.
    const legacy = readTheme(LEGACY_THEME_KEY) ?? 'system';
    setThemes({
      workspace: readTheme(THEME_KEYS.workspace) ?? legacy,
      console: readTheme(THEME_KEYS.console) ?? legacy,
    });
  }, []);

  // Apply the destination theme before painting a client-side panel switch.
  useLayoutEffect(() => applyTheme(theme), [theme]);

  const setSound = useCallback((value: boolean) => {
    setSoundState(value);
    write(SOUND_KEY, value ? 'on' : 'off');
  }, []);
  const setTheme = useCallback(
    (value: Theme) => {
      setThemes((current) => ({ ...current, [scope]: value }));
      write(THEME_KEYS[scope], value);
    },
    [scope],
  );

  const value = useMemo(
    () => ({ sound, setSound, theme, setTheme }),
    [sound, setSound, theme, setTheme],
  );
  return (
    <PreferencesContext.Provider value={value}>
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences(): Preferences {
  const value = useContext(PreferencesContext);
  if (!value)
    throw new Error('usePreferences must be used inside PreferencesProvider');
  return value;
}
