import mongoose from "mongoose";
import User from "../Modals/Auth.js";
import { getFirebaseAuth } from "../config/firebaseAdmin.js";
import { resolveTheme } from "../services/themeService.js";

/**
 * Login / Register user with Firebase Google Auth verification
 */
export const login = async (req, res) => {
  try {
    // If request already passed through verifyAuth middleware
    if (req.user) {
      return res.status(200).json({ result: req.user });
    }

    // Check for Bearer token in headers
    const authHeader = req.headers.authorization;
    let email, name, image, firebaseUid;

    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.split(" ")[1];

      // Handle test environment token
      if (process.env.NODE_ENV === "test" && token.startsWith("test-token-")) {
        email = token.replace("test-token-", "").toLowerCase();
        name = email.split("@")[0];
      } else {
        const firebaseAuth = getFirebaseAuth();
        if (!firebaseAuth) {
          return res.status(500).json({ message: "Firebase Admin is not initialized." });
        }
        let decodedToken;
        try {
          decodedToken = await firebaseAuth.verifyIdToken(token);
        } catch (tokenError) {
          console.error("Login Firebase token verification failed:", tokenError.message);
          return res.status(401).json({ message: "Invalid or expired authentication token." });
        }
        email = decodedToken.email?.toLowerCase();
        name = decodedToken.name || decodedToken.email?.split("@")[0];
        image = decodedToken.picture;
        firebaseUid = decodedToken.uid;
      }
    } else if (process.env.NODE_ENV === "development" && req.body.email) {
      // In development fallback if client hasn't obtained token yet
      email = req.body.email.toLowerCase();
      name = req.body.name;
      image = req.body.image;
    } else {
      return res.status(401).json({ message: "Authentication required. Bearer token missing." });
    }

    if (!email) {
      return res.status(400).json({ message: "Valid email is required." });
    }

    let existingUser = await User.findOne({
      $or: [{ email }, ...(firebaseUid ? [{ firebaseUid }] : [])],
    });

    if (!existingUser) {
      const initialResolvedTheme = resolveTheme("auto");
      const newUser = await User.create({
        email,
        name: name || email.split("@")[0],
        channelname: name || email.split("@")[0],
        image: image || "https://github.com/shadcn.png",
        firebaseUid,
        themePreference: "auto",
        resolvedTheme: initialResolvedTheme,
      });
      return res.status(201).json({ result: newUser });
    } else {
      let updated = false;
      if (firebaseUid && !existingUser.firebaseUid) {
        existingUser.firebaseUid = firebaseUid;
        updated = true;
      }
      if (image && !existingUser.image) {
        existingUser.image = image;
        updated = true;
      }
      if (!existingUser.themePreference) {
        existingUser.themePreference = "auto";
        existingUser.resolvedTheme = resolveTheme("auto");
        updated = true;
      } else if (existingUser.themePreference === "auto") {
        const currentTheme = resolveTheme("auto");
        if (existingUser.resolvedTheme !== currentTheme) {
          existingUser.resolvedTheme = currentTheme;
          updated = true;
        }
      }
      if (updated) {
        await existingUser.save();
      }
      return res.status(200).json({ result: existingUser });
    }
  } catch (error) {
    console.error("Login error:", error);
    return res.status(500).json({ message: "Something went wrong during login." });
  }
};

/**
 * Get user/channel profile by ID
 */
export const getuserbyid = async (req, res) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid user ID format." });
  }

  try {
    const user = await User.findById(id).select("-__v");
    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }
    return res.status(200).json(user);
  } catch (error) {
    console.error("Error fetching user:", error);
    return res.status(500).json({ message: "Something went wrong." });
  }
};

/**
 * Update user channel profile
 * Enforces ownership: only the authenticated user can update their own profile.
 */
export const updateprofile = async (req, res) => {
  const { id: _id } = req.params;
  const { channelname, description } = req.body;

  if (!mongoose.Types.ObjectId.isValid(_id)) {
    return res.status(400).json({ message: "Invalid user ID format." });
  }

  // Enforce ownership if authenticated
  if (req.user && req.user._id.toString() !== _id) {
    return res.status(403).json({ message: "Forbidden: You cannot modify another user's profile." });
  }

  try {
    const updateData = {};
    if (channelname !== undefined) updateData.channelname = channelname.trim();
    if (description !== undefined) updateData.description = description.trim();

    const updatedUser = await User.findByIdAndUpdate(
      _id,
      { $set: updateData },
      { new: true, runValidators: true }
    );

    if (!updatedUser) {
      return res.status(404).json({ message: "User not found." });
    }

    return res.status(200).json(updatedUser);
  } catch (error) {
    console.error("Profile update error:", error);
    return res.status(500).json({ message: "Something went wrong updating profile." });
  }
};
