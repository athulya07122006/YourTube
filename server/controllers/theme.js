import User from "../Modals/Auth.js";
import { getThemeStateForUser, resolveTheme } from "../services/themeService.js";

/**
 * GET /user/theme (verifyAuth)
 * Returns current theme preference, calculated resolvedTheme based on Asia/Kolkata IST,
 * and server IST time status.
 */
export const getTheme = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const themeState = getThemeStateForUser(req.user);

    // If resolved theme changed due to time window shift, update user model in background
    if (req.user.themePreference === "auto" && req.user.resolvedTheme !== themeState.resolvedTheme) {
      req.user.resolvedTheme = themeState.resolvedTheme;
      await req.user.save();
    }

    return res.status(200).json({
      success: true,
      ...themeState,
    });
  } catch (error) {
    console.error("getTheme error:", error);
    return res.status(500).json({ message: "Failed to fetch theme preferences." });
  }
};

/**
 * PATCH /user/theme (verifyAuth)
 * Updates user's theme preference: 'auto' | 'light' | 'dark'.
 * Recalculates resolvedTheme immediately and persists in MongoDB.
 */
export const updateTheme = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const { themePreference } = req.body;
    if (!["auto", "light", "dark"].includes(themePreference)) {
      return res.status(400).json({
        message: "Invalid theme preference. Must be 'auto', 'light', or 'dark'.",
      });
    }

    const resolved = resolveTheme(themePreference);

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }

    user.themePreference = themePreference;
    user.resolvedTheme = resolved;
    await user.save();

    const themeState = getThemeStateForUser(user);

    return res.status(200).json({
      success: true,
      message: `Theme updated to ${themePreference} mode.`,
      ...themeState,
    });
  } catch (error) {
    console.error("updateTheme error:", error);
    return res.status(500).json({ message: "Failed to update theme preference." });
  }
};
