"use client";

import { createContext, useContext, useEffect, useSyncExternalStore, ReactNode } from "react";

interface ThemeContextType {
  isDark: boolean;
  toggleTheme: () => void;
  setDarkMode: (dark: boolean) => void;
}

const ThemeContext = createContext<ThemeContextType | null>(null);

const themeKey = "committed-dark-mode";
const themeChange = "committed-theme-change";
let unsavedPreference: boolean | undefined;

function readTheme() {
  if (unsavedPreference !== undefined) return unsavedPreference;
  try {
    return localStorage.getItem(themeKey) !== "false";
  } catch {
    return true;
  }
}

function subscribeTheme(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(themeChange, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(themeChange, notify);
  };
}

function setDarkMode(dark: boolean) {
  try {
    localStorage.setItem(themeKey, String(dark));
    unsavedPreference = undefined;
  } catch {
    unsavedPreference = dark;
  }
  window.dispatchEvent(new Event(themeChange));
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const isDark = useSyncExternalStore(subscribeTheme, readTheme, () => true);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  const toggleTheme = () => setDarkMode(!readTheme());

  return (
    <ThemeContext.Provider value={{ isDark, toggleTheme, setDarkMode }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used within ThemeProvider");
  return context;
}
