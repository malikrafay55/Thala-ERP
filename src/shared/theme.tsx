import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

/** Light, Dark or Same as Windows (the default, stored as no value). */
export type ThemePref = "light" | "dark" | "system";
export const THEME_KEY = "thalas-theme";

type Ctx = {
  pref: ThemePref;
  resolved: "light" | "dark";
  setPref: (p: ThemePref) => void;
};
const ThemeCtx = createContext<Ctx>({
  pref: "system",
  resolved: "light",
  setPref: () => {},
});
export const useTheme = () => useContext(ThemeCtx);

const media = () => window.matchMedia("(prefers-color-scheme: dark)");

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

/**
 * Follows the Windows light or dark setting by default and updates live when
 * it changes. A choice made in the user menu is kept on this computer.
 * `public/theme-init.js` applies the same rule before React starts.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [pref, setPrefState] = useState<ThemePref>(readPref);
  const [osDark, setOsDark] = useState(() => media().matches);
  useEffect(() => {
    const m = media();
    const on = (e: MediaQueryListEvent) => setOsDark(e.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  const resolved = pref === "system" ? (osDark ? "dark" : "light") : pref;
  useEffect(() => {
    document.documentElement.classList.toggle("dark", resolved === "dark");
  }, [resolved]);
  const setPref = (p: ThemePref) => {
    setPrefState(p);
    try {
      if (p === "system") localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, p);
    } catch {
      // Storage blocked: the choice lasts until Thalas closes.
    }
  };
  return (
    <ThemeCtx.Provider value={{ pref, resolved, setPref }}>
      {children}
    </ThemeCtx.Provider>
  );
}
