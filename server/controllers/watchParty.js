import crypto from "crypto";
import mongoose from "mongoose";
import WatchParty from "../Modals/WatchParty.js";
import WatchPartyMessage from "../Modals/WatchPartyMessage.js";
import video from "../Modals/video.js";

/**
 * Generate a clean 6-character alphanumeric uppercase invitation code
 */
const generateInviteCode = () => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
};

/**
 * Generate a unique party ID (12-char hex)
 */
const generatePartyId = () => {
  return "wp_" + crypto.randomBytes(6).toString("hex");
};

/**
 * POST /watch-party/create
 * Creates a new Watch Party for a given video
 */
export const createParty = async (req, res) => {
  try {
    const user = req.user;
    if (!user || !user._id) {
      return res.status(401).json({ message: "Authentication required to create a watch party." });
    }

    const { videoId, title } = req.body || {};
    if (!videoId || !mongoose.Types.ObjectId.isValid(videoId)) {
      return res.status(400).json({ message: "A valid video ID is required." });
    }

    const targetVideo = await video.findOne({ _id: videoId, status: { $ne: "deleting" } });
    if (!targetVideo) {
      return res.status(404).json({ message: "Video not found." });
    }

    // Generate unique code and partyId
    let inviteCode = generateInviteCode();
    let isCodeUnique = false;
    while (!isCodeUnique) {
      const existing = await WatchParty.findOne({ inviteCode, status: "active" });
      if (!existing) {
        isCodeUnique = true;
      } else {
        inviteCode = generateInviteCode();
      }
    }

    const partyId = generatePartyId();

    const newParty = new WatchParty({
      partyId,
      inviteCode,
      title: title?.trim() || `${targetVideo.videotitle} Watch Party`,
      host: user._id,
      video: targetVideo._id,
      status: "active",
      participants: [
        {
          user: user._id,
          name: user.name || user.channelname || "Host",
          image: user.image || "https://github.com/shadcn.png",
          role: "host",
          isOnline: true,
          audioEnabled: true,
          videoEnabled: true,
        },
      ],
      playbackState: {
        isPlaying: false,
        currentTime: 0,
        lastUpdated: new Date(),
        playbackRate: 1,
      },
    });

    await newParty.save();

    // Create initial system message
    await WatchPartyMessage.create({
      party: newParty._id,
      partyId: newParty.partyId,
      sender: user._id,
      senderName: "System",
      message: `${user.name || "Host"} created the Watch Party.`,
      type: "system",
    });

    const populated = await WatchParty.findById(newParty._id)
      .populate("host", "name channelname image email")
      .populate("video", "videotitle filepath filetype filesize videochanel isPremium");

    return res.status(201).json({
      success: true,
      party: populated,
    });
  } catch (err) {
    console.error("[WatchParty] Error creating party:", err);
    return res.status(500).json({ message: "Failed to create watch party." });
  }
};

/**
 * POST /watch-party/join
 * Join an existing party by partyId or inviteCode
 */
export const joinParty = async (req, res) => {
  try {
    const user = req.user;
    if (!user || !user._id) {
      return res.status(401).json({ message: "Authentication required to join a watch party." });
    }

    const { inviteCode, partyId } = req.body || {};
    if (!inviteCode && !partyId) {
      return res.status(400).json({ message: "Invite code or party ID is required." });
    }

    // Build conditions supporting either partyId, inviteCode, or both (via $or)
    const conditions = [];
    if (partyId && typeof partyId === "string" && partyId.trim()) {
      const trimmedPartyId = partyId.trim();
      conditions.push({ partyId: trimmedPartyId });
      // If partyId was passed as a 6-char invite code, also check inviteCode
      conditions.push({ inviteCode: trimmedPartyId.toUpperCase() });
    }
    if (inviteCode && typeof inviteCode === "string" && inviteCode.trim()) {
      const trimmedInviteCode = inviteCode.trim().toUpperCase();
      conditions.push({ inviteCode: trimmedInviteCode });
      // In case inviteCode was passed as a partyId
      conditions.push({ partyId: trimmedInviteCode });
    }

    const party = await WatchParty.findOne({
      status: "active",
      $or: conditions,
    })
      .populate("host", "name channelname image email")
      .populate("video", "videotitle filepath filetype filesize videochanel isPremium");

    if (!party) {
      return res.status(404).json({
        message: "Watch party not found or the session has already ended.",
      });
    }

    // Check if participant already exists in party
    const participantIdx = party.participants.findIndex(
      (p) => p.user.toString() === user._id.toString()
    );

    if (participantIdx >= 0) {
      party.participants[participantIdx].isOnline = true;
      party.participants[participantIdx].leftAt = null;
    } else {
      party.participants.push({
        user: user._id,
        name: user.name || user.channelname || "Participant",
        image: user.image || "https://github.com/shadcn.png",
        role: "participant",
        isOnline: true,
        audioEnabled: true,
        videoEnabled: true,
      });

      // System notification message
      await WatchPartyMessage.create({
        party: party._id,
        partyId: party.partyId,
        sender: user._id,
        senderName: "System",
        message: `${user.name || "A participant"} joined the party.`,
        type: "system",
      });
    }

    await party.save();

    return res.status(200).json({
      success: true,
      party,
    });
  } catch (err) {
    console.error("[WatchParty] Error joining party:", err);
    return res.status(500).json({ message: "Failed to join watch party." });
  }
};

/**
 * GET /watch-party/:partyId
 * Retrieve party state and details
 */
export const getParty = async (req, res) => {
  try {
    const { partyId } = req.params;
    if (!partyId) {
      return res.status(400).json({ message: "Party ID is required." });
    }

    const trimmed = partyId.trim();
    const party = await WatchParty.findOne({
      $or: [
        { partyId: trimmed },
        { inviteCode: trimmed.toUpperCase() },
      ],
    })
      .populate("host", "name channelname image email")
      .populate("video", "videotitle filepath filetype filesize videochanel isPremium");

    if (!party) {
      return res.status(404).json({ message: "Watch party not found." });
    }

    return res.status(200).json({
      success: true,
      party,
    });
  } catch (err) {
    console.error("[WatchParty] Error fetching party:", err);
    return res.status(500).json({ message: "Failed to fetch watch party." });
  }
};

/**
 * POST /watch-party/:partyId/leave
 * Participant voluntarily leaves the party
 */
export const leaveParty = async (req, res) => {
  try {
    const user = req.user;
    const { partyId } = req.params;

    const party = await WatchParty.findOne({ partyId });
    if (!party) {
      return res.status(404).json({ message: "Watch party not found." });
    }

    const participant = party.participants.find(
      (p) => p.user.toString() === user._id.toString()
    );

    if (participant) {
      participant.isOnline = false;
      participant.leftAt = new Date();
      await party.save();

      await WatchPartyMessage.create({
        party: party._id,
        partyId: party.partyId,
        sender: user._id,
        senderName: "System",
        message: `${user.name || "A participant"} left the party.`,
        type: "system",
      });
    }

    return res.status(200).json({ success: true, message: "Left watch party." });
  } catch (err) {
    console.error("[WatchParty] Error leaving party:", err);
    return res.status(500).json({ message: "Failed to leave watch party." });
  }
};

/**
 * POST /watch-party/:partyId/end
 * HOST ONLY: Terminates the watch party session
 */
export const endParty = async (req, res) => {
  try {
    const user = req.user;
    const { partyId } = req.params;

    const party = await WatchParty.findOne({ partyId });
    if (!party) {
      return res.status(404).json({ message: "Watch party not found." });
    }

    // Host authorization check
    if (party.host.toString() !== user._id.toString()) {
      return res.status(403).json({
        message: "Forbidden: Only the watch party host can end the session.",
      });
    }

    party.status = "ended";
    party.endedAt = new Date();
    party.playbackState.isPlaying = false;
    await party.save();

    await WatchPartyMessage.create({
      party: party._id,
      partyId: party.partyId,
      sender: user._id,
      senderName: "System",
      message: `The host has ended the Watch Party.`,
      type: "system",
    });

    return res.status(200).json({
      success: true,
      message: "Watch party ended successfully.",
      party,
    });
  } catch (err) {
    console.error("[WatchParty] Error ending party:", err);
    return res.status(500).json({ message: "Failed to end watch party." });
  }
};

/**
 * POST /watch-party/:partyId/remove-participant
 * HOST ONLY: Remove/kick a participant from the session
 */
export const removeParticipant = async (req, res) => {
  try {
    const user = req.user;
    const { partyId } = req.params;
    const { targetUserId } = req.body || {};

    if (!targetUserId) {
      return res.status(400).json({ message: "Target user ID is required." });
    }

    const party = await WatchParty.findOne({ partyId });
    if (!party) {
      return res.status(404).json({ message: "Watch party not found." });
    }

    if (party.host.toString() !== user._id.toString()) {
      return res.status(403).json({
        message: "Forbidden: Only the host can remove participants.",
      });
    }

    if (targetUserId.toString() === party.host.toString()) {
      return res.status(400).json({ message: "The host cannot be removed." });
    }

    party.participants = party.participants.filter(
      (p) => p.user.toString() !== targetUserId.toString()
    );

    await party.save();

    return res.status(200).json({
      success: true,
      message: "Participant removed successfully.",
      party,
    });
  } catch (err) {
    console.error("[WatchParty] Error removing participant:", err);
    return res.status(500).json({ message: "Failed to remove participant." });
  }
};

/**
 * GET /watch-party/:partyId/messages
 * Fetches recent chat messages for the party
 */
export const getPartyMessages = async (req, res) => {
  try {
    const { partyId } = req.params;
    const messages = await WatchPartyMessage.find({ partyId })
      .sort({ createdAt: 1 })
      .limit(100);

    return res.status(200).json({
      success: true,
      messages,
    });
  } catch (err) {
    console.error("[WatchParty] Error fetching messages:", err);
    return res.status(500).json({ message: "Failed to fetch party messages." });
  }
};

/**
 * GET /watch-party/ice-servers
 * Configurable STUN / TURN servers without hardcoding credentials
 */
export const getIceServers = async (req, res) => {
  const stunUrl = process.env.STUN_SERVER || "stun:stun.l.google.com:19302";
  const stunUrl2 = "stun:stun1.l.google.com:19302";
  const turnUrl = process.env.TURN_SERVER;
  const turnSecret = process.env.TURN_SECRET;
  const turnUsername = process.env.TURN_USERNAME;
  const turnCredential = process.env.TURN_CREDENTIAL;

  const iceServers = [
    { urls: stunUrl },
    { urls: stunUrl2 },
  ];

  if (turnUrl) {
    if (turnSecret) {
      // Ephemeral / time-limited TURN credentials (RFC 5766 / TURN REST API specification)
      const expiry = Math.floor(Date.now() / 1000) + 24 * 3600; // 24 hours
      const username = `${expiry}:${req.user?._id || "user"}`;
      const hmac = crypto.createHmac("sha1", turnSecret);
      hmac.update(username);
      const credential = hmac.digest("base64");

      iceServers.push({
        urls: turnUrl.split(",").map((u) => u.trim()),
        username,
        credential,
      });
    } else if (turnUsername && turnCredential) {
      iceServers.push({
        urls: turnUrl.split(",").map((u) => u.trim()),
        username: turnUsername,
        credential: turnCredential,
      });
    }
  }

  return res.status(200).json({ iceServers });
};
