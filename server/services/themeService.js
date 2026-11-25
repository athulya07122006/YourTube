/**
 * Theme Service: calculates and manages time-based theme preferences
 * explicitly in the Asia/Kolkata (IST) timezone.
 */

export const IST_TIMEZONE = "Asia/Kolkata";

/**
 * Parses a date to hours and minutes in Asia/Kolkata timezone.
 */
export const getISTTimeComponents = (date = new Date()) => {
  const d = date instanceof Date ? date : new Date(date);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: IST_TIMEZONE,
    hour12: false,
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });

  const parts = formatter.formatToParts(d);
  const hour = parseInt(parts.find((p) => p.type === "hour")?.value || "0", 10);
  const minute = parseInt(parts.find((p) => p.type === "minute")?.value || "0", 10);
  const second = parseInt(parts.find((p) => p.type === "second")?.value || "0", 10);

  return { hour, minute, second };
};

/**
 * Between 10:00 AM (inclusive) and 12:00 PM (exclusive) IST, automatically apply Light Mode.
 * At all other times, automatically apply Dark Mode.
 * 
 * Boundary conditions:
 * - 09:59 IST -> dark
 * - 10:00 IST -> light
 * - 11:00 IST -> light
 * - 11:59 IST -> light
 * - 12:00 IST -> dark
 */
export const calculateISTTheme = (date = new Date()) => {
  const { hour } = getISTTimeComponents(date);
  if (hour >= 10 && hour < 12) {
    return "light";
  }
  return "dark";
};

/**
 * Resolves theme based on user preference and date.
 * - 'light' -> always 'light'
 * - 'dark'  -> always 'dark'
 * - 'auto'  -> time-based IST evaluation
 */
export const resolveTheme = (preference = "auto", date = new Date()) => {
  const pref = (preference || "auto").toLowerCase();
  if (pref === "light") return "light";
  if (pref === "dark") return "dark";
  return calculateISTTheme(date);
};

/**
 * Returns complete IST diagnostics and theme state for a given user.
 */
export const getThemeStateForUser = (user, date = new Date()) => {
  const pref = user?.themePreference || "auto";
  const resolved = resolveTheme(pref, date);
  const { hour, minute, second } = getISTTimeComponents(date);
  const isLightWindow = hour >= 10 && hour < 12;

  return {
    themePreference: pref,
    resolvedTheme: resolved,
    activeTheme: resolved,
    serverTimeIST: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}`,
    isLightWindow,
    timezone: IST_TIMEZONE,
  };
};
