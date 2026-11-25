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

    const targetVideo = await video.findById(videoId);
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

    const query = { status: "active" };
    if (partyId) {
      query.partyId = partyId.trim();
    } else if (inviteCode) {
      query.inviteCode = inviteCode.trim().toUpperCase();
    }

    const party = await WatchParty.findOne(query)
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

    const party = await WatchParty.findOne({ partyId })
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
