import React, { createContext, useContext, useEffect, useState } from "react";
import axiosInstance from "./axiosinstance";
import { useUser } from "./AuthContext";

export type ThemePreference = "auto" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

interface ThemeContextType {
  themePreference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  isLightWindow: boolean;
  serverTimeIST: string;
  setThemePreference: (pref: ThemePreference) => Promise<void>;
  loading: boolean;
}

const ThemeContext = createContext<ThemeContextType>({
  themePreference: "auto",
  resolvedTheme: "dark",
  isLightWindow: false,
  serverTimeIST: "",
  setThemePreference: async () => {},
  loading: true,
});

export const calculateClientISTTheme = (): {
  resolved: ResolvedTheme;
  isLightWindow: boolean;
  istString: string;
} => {
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      hour12: false,
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    const parts = formatter.formatToParts(new Date());
    const hour = parseInt(parts.find((p) => p.type === "hour")?.value || "0", 10);
    const minute = parseInt(parts.find((p) => p.type === "minute")?.value || "0", 10);
    const second = parseInt(parts.find((p) => p.type === "second")?.value || "0", 10);

    const isLightWindow = hour >= 10 && hour < 12;
    return {
      resolved: isLightWindow ? "light" : "dark",
      isLightWindow,
      istString: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}`,
    };
  } catch (e) {
    const now = new Date();
    const utc = now.getTime() + now.getTimezoneOffset() * 60000;
    const ist = new Date(utc + 3600000 * 5.5);
    const hour = ist.getHours();
    const isLightWindow = hour >= 10 && hour < 12;
    return {
      resolved: isLightWindow ? "light" : "dark",
      isLightWindow,
      istString: ist.toLocaleTimeString(),
    };
  }
};

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useUser();
  const [themePreference, setPreferenceState] = useState<ThemePreference>("auto");
  const [resolvedTheme, setResolvedState] = useState<ResolvedTheme>("dark");
  const [isLightWindow, setIsLightWindow] = useState<boolean>(false);
  const [serverTimeIST, setServerTimeIST] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);

  // Apply theme class directly to document element
  const applyThemeToDOM = (theme: ResolvedTheme) => {
    if (typeof document !== "undefined") {
      const root = document.documentElement;
      if (theme === "dark") {
        root.classList.add("dark");
      } else {
        root.classList.remove("dark");
      }
    }
  };

  // Re-evaluates theme based on current preference & IST clock
  const evaluateCurrentTheme = (pref: ThemePreference) => {
    const { resolved, isLightWindow, istString } = calculateClientISTTheme();
    setIsLightWindow(isLightWindow);
    setServerTimeIST(istString);

    let finalTheme: ResolvedTheme = "dark";
    if (pref === "light") {
      finalTheme = "light";
    } else if (pref === "dark") {
      finalTheme = "dark";
    } else {
      finalTheme = resolved;
    }

    setResolvedState(finalTheme);
    applyThemeToDOM(finalTheme);
    return finalTheme;
  };

  // Initial load: restore from localStorage or user profile
  useEffect(() => {
    let initialPref: ThemePreference = "auto";
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("yourtube_theme_pref") as ThemePreference;
      if (saved && ["auto", "light", "dark"].includes(saved)) {
        initialPref = saved;
      }
    }

    if (user?.themePreference) {
      initialPref = user.themePreference as ThemePreference;
    }

    setPreferenceState(initialPref);
    evaluateCurrentTheme(initialPref);
    setLoading(false);
  }, [user?._id, user?.themePreference]);

  // Periodic IST timer check (every 30 seconds) so Auto mode immediately updates if crossing 10:00 or 12:00 IST
  useEffect(() => {
    const timer = setInterval(() => {
      evaluateCurrentTheme(themePreference);
    }, 30000);
    return () => clearInterval(timer);
  }, [themePreference]);

  const setThemePreference = async (newPref: ThemePreference) => {
    setPreferenceState(newPref);
    if (typeof window !== "undefined") {
      localStorage.setItem("yourtube_theme_pref", newPref);
    }

    // Apply immediately without refreshing
    evaluateCurrentTheme(newPref);

    // Persist to MongoDB if user is signed in
    if (user?._id) {
      try {
        await axiosInstance.patch("/user/theme", { themePreference: newPref });
      } catch (err) {
        console.error("Failed to persist theme preference:", err);
      }
    }
  };

  return (
    <ThemeContext.Provider
      value={{
        themePreference,
        resolvedTheme,
        isLightWindow,
        serverTimeIST,
        setThemePreference,
        loading,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);
