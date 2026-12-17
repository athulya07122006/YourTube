import { Server } from "socket.io";
import mongoose from "mongoose";
import { getFirebaseAuth } from "../config/firebaseAdmin.js";
import User from "../Modals/Auth.js";
import WatchParty from "../Modals/WatchParty.js";
import WatchPartyMessage from "../Modals/WatchPartyMessage.js";
import { verifyDeviceAndLocationTrust } from "../middleware/auth.js";
import { isPrivateOrLoopbackIp, normalizeIp } from "./securityService.js";

let io = null;

export const getIO = () => io;

/**
 * Resolves a Socket.IO user from verified Firebase ID token claims.
 * Prioritizes verified email before Firebase UID to avoid stale/colliding UID matches
 * across Firebase project migrations.
 */
export const resolveSocketUserFromFirebaseClaims = async (decodedToken) => {
  const email = decodedToken?.email?.trim().toLowerCase();
  const uid = decodedToken?.uid;

  if (!email) {
    throw new Error("Token does not contain email.");
  }

  let user = await User.findOne({ email });
  if (!user && uid) {
    user = await User.findOne({ firebaseUid: uid });
  }

  if (!user) {
    user = await User.create({
      email,
      name: decodedToken.name || email.split("@")[0],
      channelname: decodedToken.name || email.split("@")[0],
      image: decodedToken.picture || "https://github.com/shadcn.png",
      firebaseUid: uid,
    });
  } else if (uid && user.firebaseUid !== uid) {
    const uidInUse = await User.exists({
      firebaseUid: uid,
      _id: { $ne: user._id },
    });
    if (!uidInUse) {
      user.firebaseUid = uid;
      await user.save();
    }
  }

  return user;
};

export const initSocketServer = (httpServer) => {
  io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        const configured = (
          process.env.CORS_ALLOWED_ORIGINS ||
          process.env.CLIENT_URL ||
          process.env.FRONTEND_URL ||
          ""
        )
          .split(",")
          .map((o) => o.trim())
          .filter(Boolean);

        if (configured.includes(origin)) return callback(null, true);
        if (
          origin === "http://localhost:3000" ||
          origin === "http://localhost:3001" ||
          origin === "http://127.0.0.1:3000" ||
          origin === "http://127.0.0.1:3001" ||
          origin.endsWith(".vercel.app") ||
          /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/.test(
            origin
          )
        ) {
          return callback(null, true);
        }
        if (process.env.NODE_ENV === "production") {
          return callback(new Error(`Socket CORS blocked for origin: ${origin}`));
        }
        return callback(null, true);
      },
      credentials: true,
      methods: ["GET", "POST"],
    },
    pingTimeout: 30000,
    pingInterval: 15000,
    transports: ["websocket", "polling"],
  });

  // Socket Authentication Middleware
  io.use(async (socket, next) => {
    try {
      const token =
        socket.handshake.auth?.token ||
        socket.handshake.headers?.authorization?.replace("Bearer ", "");

      if (!token) {
        return next(new Error("Authentication required. No token provided."));
      }

      // Test hook strictly restricted to NODE_ENV === "test"
      let user = null;
      if (process.env.NODE_ENV === "test" && token.startsWith("test-token-")) {
        const email = token.replace("test-token-", "").toLowerCase();
        user = await User.findOne({ email });
        if (!user) {
          user = await User.create({
            email,
            name: email.split("@")[0],
            channelname: email.split("@")[0],
          });
        }
      } else {
        const firebaseAuth = getFirebaseAuth();
        if (!firebaseAuth) {
          return next(new Error("Firebase Admin not configured."));
        }

        const decodedToken = await firebaseAuth.verifyIdToken(token);
        if (!decodedToken?.email) {
          return next(new Error("Token does not contain email."));
        }

        user = await resolveSocketUserFromFirebaseClaims(decodedToken);
      }

      // Enforce TrustedDevice, OTP verification, and location trust before allowing Socket.IO connection
      const rawCookieHeader = socket.handshake.headers?.cookie || "";
      const parsedCookies = {};
      if (rawCookieHeader) {
        rawCookieHeader.split(";").forEach((part) => {
          const idx = part.indexOf("=");
          if (idx > 0) {
            const k = part.slice(0, idx).trim();
            const v = part.slice(idx + 1).trim();
            try {
              parsedCookies[k] = decodeURIComponent(v);
            } catch {
              parsedCookies[k] = v;
            }
          }
        });
      }

      const handshakeDeviceId =
        socket.handshake.auth?.deviceId ||
        socket.handshake.headers?.["x-device-id"] ||
        parsedCookies.yourtube_device_id;

      const rawAddr = normalizeIp(socket.handshake.address || "");
      const hasForwarded = Boolean(socket.handshake.headers?.["x-forwarded-for"]);

      const socketReq = {
        headers: {
          ...socket.handshake.headers,
          ...(handshakeDeviceId ? { "x-device-id": handshakeDeviceId } : {}),
        },
        cookies: parsedCookies,
        // Behind a reverse proxy (private/loopback socket address + x-forwarded-for), let getClientIp resolve rightmost XFF;
        // otherwise preserve the direct socket peer IP so clients cannot spoof x-forwarded-for directly.
        ...(rawAddr && !(hasForwarded && isPrivateOrLoopbackIp(rawAddr)) ? { ip: rawAddr } : {}),
        socket: { remoteAddress: socket.handshake.address },
      };

      const trust = await verifyDeviceAndLocationTrust(socketReq, user);
      if (!trust.allowed) {
        return next(new Error(trust.reason || "Device verification required. Please complete OTP verification."));
      }

      socket.user = user;
      return next();
    } catch (err) {
      console.error("[Socket.IO] Auth error:", err.message);
      return next(new Error("Invalid or expired authentication token."));
    }
  });

  io.on("connection", (socket) => {
    const user = socket.user;
    console.log(`[Socket.IO] Client connected: ${socket.id} (${user?.email})`);

    // 1. Join Watch Party Room
    socket.on("party:join", async ({ partyId }, callback) => {
      try {
        if (!partyId) return;

        const trimmedId = partyId.trim();
        const party = await WatchParty.findOne({
          status: "active",
          $or: [
            { partyId: trimmedId },
            { inviteCode: trimmedId.toUpperCase() },
          ],
        })
          .populate("host", "name channelname image email")
          .populate("video", "videotitle filepath filetype filesize videochanel isPremium");

        if (!party) {
          socket.emit("party:error", { message: "Watch party not found or has ended." });
          if (callback) callback({ error: "Party not found or ended" });
          return;
        }

        const roomName = `party:${party.partyId}`;
        socket.join(roomName);
        socket.partyId = party.partyId;

        // Update socketId and status for this participant
        const participantIdx = party.participants.findIndex(
          (p) => p.user.toString() === user._id.toString()
        );

        if (participantIdx >= 0) {
          party.participants[participantIdx].socketId = socket.id;
          party.participants[participantIdx].isOnline = true;
          party.participants[participantIdx].name = user.name || user.channelname || "Participant";
          party.participants[participantIdx].image = user.image || "https://github.com/shadcn.png";
        } else {
          party.participants.push({
            user: user._id,
            name: user.name || user.channelname || "Participant",
            image: user.image || "https://github.com/shadcn.png",
            role: "participant",
            isOnline: true,
            socketId: socket.id,
            audioEnabled: true,
            videoEnabled: true,
          });
        }

        await party.save();

        // Calculate live playback position if video was actively playing
        let liveCurrentTime = party.playbackState.currentTime || 0;
        if (party.playbackState.isPlaying && party.playbackState.lastUpdated) {
          const elapsedSeconds =
            (Date.now() - new Date(party.playbackState.lastUpdated).getTime()) / 1000;
          liveCurrentTime += elapsedSeconds;
        }

        // Get currently connected peers in this room
        const roomSockets = await io.in(roomName).fetchSockets();
        const activePeers = roomSockets
          .filter((s) => s.id !== socket.id)
          .map((s) => {
            const pInfo = party.participants.find(
              (p) => p.user.toString() === s.user?._id?.toString()
            );
            return {
              socketId: s.id,
              userId: s.user?._id,
              name: s.user?.name || s.user?.channelname || "Participant",
              image: s.user?.image || "https://github.com/shadcn.png",
              handRaised: !!pInfo?.handRaised,
              audioEnabled: pInfo ? pInfo.audioEnabled : true,
              videoEnabled: pInfo ? pInfo.videoEnabled : true,
              role: pInfo ? pInfo.role : "participant",
            };
          });

        const raisedHands = party.participants
          .filter((p) => p.handRaised && p.isOnline)
          .map((p) => p.user.toString());

        // Send initial state to the joiner
        socket.emit("party:init-state", {
          party,
          serverTime: Date.now(),
          liveCurrentTime,
          isPlaying: party.playbackState.isPlaying,
          activePeers,
          raisedHands,
          isHost: party.host._id.toString() === user._id.toString(),
        });

        // Broadcast to other participants that a new peer joined
        socket.to(roomName).emit("party:participant-joined", {
          socketId: socket.id,
          userId: user._id,
          name: user.name || user.channelname || "Participant",
          image: user.image || "https://github.com/shadcn.png",
          role: party.host._id.toString() === user._id.toString() ? "host" : "participant",
          handRaised: false,
          audioEnabled: true,
          videoEnabled: true,
        });

        if (callback) callback({ success: true, party });
      } catch (err) {
        console.error("[Socket.IO] Error in party:join:", err);
        socket.emit("party:error", { message: "Failed to join room." });
        if (callback) callback({ error: err.message });
      }
    });

    // 2. Playback Synchronization: Play (Host Only)
    socket.on("party:play", async ({ partyId, currentTime }) => {
      try {
        if (!partyId) return;
        const time = typeof currentTime === "number" ? Math.max(0, currentTime) : 0;

        const party = await WatchParty.findOne({ partyId, status: "active" });
        if (!party) return;

        const isHost = party.host.toString() === user._id.toString();
        if (!isHost) {
          socket.emit("party:error", { message: "Only the host can control playback synchronization." });
          return;
        }

        await WatchParty.updateOne(
          { partyId, status: "active" },
          {
            $set: {
              "playbackState.isPlaying": true,
              "playbackState.currentTime": time,
              "playbackState.lastUpdated": new Date(),
            },
          }
        );

        socket.to(`party:${partyId}`).emit("party:play", {
          currentTime: time,
          timestamp: Date.now(),
          initiatedBy: user.name || "Host",
        });
      } catch (err) {
        console.error("[Socket.IO] Error in party:play:", err);
      }
    });

    // 3. Playback Synchronization: Pause (Host Only)
    socket.on("party:pause", async ({ partyId, currentTime }) => {
      try {
        if (!partyId) return;
        const time = typeof currentTime === "number" ? Math.max(0, currentTime) : 0;

        const party = await WatchParty.findOne({ partyId, status: "active" });
        if (!party) return;

        const isHost = party.host.toString() === user._id.toString();
        if (!isHost) {
          socket.emit("party:error", { message: "Only the host can control playback synchronization." });
          return;
        }

        await WatchParty.updateOne(
          { partyId, status: "active" },
          {
            $set: {
              "playbackState.isPlaying": false,
              "playbackState.currentTime": time,
              "playbackState.lastUpdated": new Date(),
            },
          }
        );

        socket.to(`party:${partyId}`).emit("party:pause", {
          currentTime: time,
          initiatedBy: user.name || "Host",
        });
      } catch (err) {
        console.error("[Socket.IO] Error in party:pause:", err);
      }
    });

    // 4. Playback Synchronization: Seek (Host Only)
    socket.on("party:seek", async ({ partyId, currentTime }) => {
      try {
        if (!partyId) return;
        const time = typeof currentTime === "number" ? Math.max(0, currentTime) : 0;

        const party = await WatchParty.findOne({ partyId, status: "active" });
        if (!party) return;

        const isHost = party.host.toString() === user._id.toString();
        if (!isHost) {
          socket.emit("party:error", { message: "Only the host can control playback synchronization." });
          return;
        }

        await WatchParty.updateOne(
          { partyId, status: "active" },
          {
            $set: {
              "playbackState.currentTime": time,
              "playbackState.lastUpdated": new Date(),
            },
          }
        );

        socket.to(`party:${partyId}`).emit("party:seek", {
          currentTime: time,
          initiatedBy: user.name || "Host",
        });
      } catch (err) {
        console.error("[Socket.IO] Error in party:seek:", err);
      }
    });

    // 5. Playback Synchronization: Live State Request
    socket.on("party:sync-request", async ({ partyId }, callback) => {
      try {
        const party = await WatchParty.findOne({ partyId, status: "active" });
        if (!party) return;

        let liveCurrentTime = party.playbackState.currentTime || 0;
        if (party.playbackState.isPlaying && party.playbackState.lastUpdated) {
          const elapsed =
            (Date.now() - new Date(party.playbackState.lastUpdated).getTime()) / 1000;
          liveCurrentTime += elapsed;
        }

        const syncData = {
          currentTime: liveCurrentTime,
          isPlaying: party.playbackState.isPlaying,
          serverTime: Date.now(),
        };

        socket.emit("party:sync-response", syncData);
        if (callback) callback(syncData);
      } catch (err) {
        console.error("[Socket.IO] Error in party:sync-request:", err);
      }
    });

    // 6. Real-time Chat
    socket.on("party:chat", async ({ partyId, message }, callback) => {
      try {
        if (!partyId || !message || !message.trim()) return;

        const trimmed = message.trim().slice(0, 1000);
        const party = await WatchParty.findOne({ partyId, status: "active" });
        if (!party) return;

        // Verify sender is a valid participant of this watch party
        const isMember = party.participants.some(
          (p) => p.user.toString() === user._id.toString()
        );
        if (!isMember) {
          socket.emit("party:error", { message: "Only room participants can send chat messages." });
          if (callback) callback({ error: "Not a room participant" });
          return;
        }

        // Sanitize chat message to prevent stored/reflected XSS
        const sanitizeChat = (str) =>
          str
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");

        const cleanMessage = sanitizeChat(trimmed);

        const newMessage = await WatchPartyMessage.create({
          party: party._id,
          partyId,
          sender: user._id,
          senderName: user.name || user.channelname || "User",
          senderImage: user.image || "https://github.com/shadcn.png",
          message: cleanMessage,
          type: "user",
        });

        const chatPayload = {
          _id: newMessage._id,
          partyId,
          sender: user._id,
          senderName: newMessage.senderName,
          senderImage: newMessage.senderImage,
          message: newMessage.message,
          type: "user",
          createdAt: newMessage.createdAt,
        };

        io.in(`party:${partyId}`).emit("party:chat", chatPayload);
        if (callback) callback({ success: true, message: chatPayload });
      } catch (err) {
        console.error("[Socket.IO] Error in party:chat:", err);
        if (callback) callback({ error: "Failed to send message" });
      }
    });

    // 7. Media State Broadcast (Mic / Camera toggle)
    socket.on("party:media-state", ({ partyId, audioEnabled, videoEnabled }) => {
      if (!partyId) return;
      socket.to(`party:${partyId}`).emit("party:media-state", {
        socketId: socket.id,
        userId: user._id,
        audioEnabled: !!audioEnabled,
        videoEnabled: !!videoEnabled,
      });
    });

    // 7b. Raise Hand
    socket.on("party:raise-hand", async ({ partyId }) => {
      try {
        if (!partyId) return;
        const trimmed = partyId.trim();
        const party = await WatchParty.findOne({
          status: "active",
          $or: [{ partyId: trimmed }, { inviteCode: trimmed.toUpperCase() }],
        });
        if (!party) return;

        const isMember = party.participants.some(
          (p) => p.user.toString() === user._id.toString()
        );
        if (!isMember) return;

        await WatchParty.updateOne(
          { _id: party._id, "participants.user": user._id },
          {
            $set: {
              "participants.$.handRaised": true,
              "participants.$.handRaisedAt": new Date(),
            },
          }
        );

        io.in(`party:${party.partyId}`).emit("party:hand-raised", {
          userId: user._id.toString(),
          name: user.name || user.channelname || "Participant",
          socketId: socket.id,
        });
      } catch (err) {
        console.error("[Socket.IO] Error in party:raise-hand:", err);
      }
    });

    // 7c. Lower Hand
    socket.on("party:lower-hand", async ({ partyId, targetUserId }) => {
      try {
        if (!partyId) return;
        const trimmed = partyId.trim();
        const party = await WatchParty.findOne({
          status: "active",
          $or: [{ partyId: trimmed }, { inviteCode: trimmed.toUpperCase() }],
        });
        if (!party) return;

        const isHost = party.host.toString() === user._id.toString();
        const targetId = isHost && targetUserId ? targetUserId : user._id;

        await WatchParty.updateOne(
          { _id: party._id, "participants.user": targetId },
          {
            $set: {
              "participants.$.handRaised": false,
              "participants.$.handRaisedAt": null,
            },
          }
        );

        io.in(`party:${party.partyId}`).emit("party:hand-lowered", {
          userId: targetId.toString(),
        });
      } catch (err) {
        console.error("[Socket.IO] Error in party:lower-hand:", err);
      }
    });

    // 8. WebRTC Signaling: Offer
    socket.on("webrtc:offer", async ({ targetSocketId, offer, isScreenShare, screenTrackId, screenStreamId }) => {
      if (!targetSocketId || !offer) return;
      if (socket.partyId) {
        const roomSockets = await io.in(`party:${socket.partyId}`).fetchSockets();
        const isInSameRoom = roomSockets.some((s) => s.id === targetSocketId);
        if (!isInSameRoom) return;
      }
      io.to(targetSocketId).emit("webrtc:offer", {
        senderSocketId: socket.id,
        senderUser: {
          _id: user._id,
          name: user.name || user.channelname || "Participant",
          image: user.image || "https://github.com/shadcn.png",
        },
        offer,
        isScreenShare,
        screenTrackId,
        screenStreamId,
      });
    });

    // 9. WebRTC Signaling: Answer
    socket.on("webrtc:answer", async ({ targetSocketId, answer }) => {
      if (!targetSocketId || !answer) return;
      if (socket.partyId) {
        const roomSockets = await io.in(`party:${socket.partyId}`).fetchSockets();
        const isInSameRoom = roomSockets.some((s) => s.id === targetSocketId);
        if (!isInSameRoom) return;
      }
      io.to(targetSocketId).emit("webrtc:answer", {
        senderSocketId: socket.id,
        answer,
      });
    });

    // 10. WebRTC Signaling: ICE Candidate
    socket.on("webrtc:ice-candidate", async ({ targetSocketId, candidate }) => {
      if (!targetSocketId || !candidate) return;
      if (socket.partyId) {
        const roomSockets = await io.in(`party:${socket.partyId}`).fetchSockets();
        const isInSameRoom = roomSockets.some((s) => s.id === targetSocketId);
        if (!isInSameRoom) return;
      }
      io.to(targetSocketId).emit("webrtc:ice-candidate", {
        senderSocketId: socket.id,
        candidate,
      });
    });

    // 11. Screen Sharing
    socket.on("party:screen-share-start", async ({ partyId, streamId, trackId }) => {
      try {
        if (!partyId) return;
        const trimmed = partyId.trim();
        const party = await WatchParty.findOne({
          status: "active",
          $or: [{ partyId: trimmed }, { inviteCode: trimmed.toUpperCase() }],
        });
        if (!party) return;

        await WatchParty.updateOne(
          { _id: party._id },
          { $set: { activeScreenSharer: user._id } }
        );

        io.in(`party:${party.partyId}`).emit("party:screen-share-started", {
          socketId: socket.id,
          userId: user._id,
          userName: user.name || user.channelname || "A participant",
          streamId,
          trackId,
        });
      } catch (err) {
        console.error("[Socket.IO] Error in screen-share-start:", err);
      }
    });

    socket.on("party:screen-share-stop", async ({ partyId }) => {
      try {
        if (!partyId) return;
        const trimmed = partyId.trim();
        const party = await WatchParty.findOne({
          status: "active",
          $or: [{ partyId: trimmed }, { inviteCode: trimmed.toUpperCase() }],
        });
        if (!party) return;

        await WatchParty.updateOne(
          { _id: party._id },
          { $set: { activeScreenSharer: null } }
        );

        io.in(`party:${party.partyId}`).emit("party:screen-share-stopped", {
          socketId: socket.id,
          userId: user._id,
        });
      } catch (err) {
        console.error("[Socket.IO] Error in screen-share-stop:", err);
      }
    });

    // 12. Recording (Host only)
    socket.on("party:recording-start", async ({ partyId }) => {
      try {
        if (!partyId) return;
        const party = await WatchParty.findOne({ partyId, status: "active" });
        if (!party) return;
        if (party.host.toString() !== user._id.toString()) {
          socket.emit("party:error", { message: "Only the host can start watch party recording." });
          return;
        }

        party.isRecording = true;
        party.recordedBy = user._id;
        await party.save();

        io.in(`party:${partyId}`).emit("party:recording-started", {
          hostName: user.name || "Host",
        });
      } catch (err) {
        console.error("[Socket.IO] Error in recording-start:", err);
      }
    });

    socket.on("party:recording-stop", async ({ partyId }) => {
      try {
        if (!partyId) return;
        const party = await WatchParty.findOne({ partyId, status: "active" });
        if (!party) return;
        if (party.host.toString() !== user._id.toString()) {
          socket.emit("party:error", { message: "Only the host can stop watch party recording." });
          return;
        }

        party.isRecording = false;
        await party.save();

        io.in(`party:${partyId}`).emit("party:recording-stopped", {});
      } catch (err) {
        console.error("[Socket.IO] Error in recording-stop:", err);
      }
    });

    // 13. Host Moderation: Kick Participant
    socket.on("party:kick-participant", async ({ partyId, targetSocketId, targetUserId }) => {
      try {
        if (!partyId || !targetUserId) return;
        const party = await WatchParty.findOne({ partyId, status: "active" });
        if (!party || party.host.toString() !== user._id.toString()) return;

        party.participants = party.participants.filter(
          (p) => p.user.toString() !== targetUserId.toString()
        );
        await party.save();

        if (targetSocketId) {
          io.to(targetSocketId).emit("party:kicked", {
            message: "You have been removed from the Watch Party by the host.",
          });
          const targetSocket = io.sockets.sockets.get(targetSocketId);
          if (targetSocket) {
            targetSocket.leave(`party:${partyId}`);
          }
        }

        io.in(`party:${partyId}`).emit("party:participant-left", {
          socketId: targetSocketId,
          userId: targetUserId,
          reason: "kicked",
        });
      } catch (err) {
        console.error("[Socket.IO] Error in kick-participant:", err);
      }
    });

    // 14. Host Moderation: End Party
    socket.on("party:end", async ({ partyId }) => {
      try {
        if (!partyId) return;
        const party = await WatchParty.findOne({ partyId, status: "active" });
        if (!party || party.host.toString() !== user._id.toString()) return;

        party.status = "ended";
        party.endedAt = new Date();
        party.playbackState.isPlaying = false;
        await party.save();

        io.in(`party:${partyId}`).emit("party:ended", {
          message: "The host has ended this Watch Party session.",
        });
      } catch (err) {
        console.error("[Socket.IO] Error in party:end:", err);
      }
    });

    // 15. Disconnection Handler
    socket.on("disconnect", async () => {
      console.log(`[Socket.IO] Client disconnected: ${socket.id} (${user?.email})`);
      if (socket.partyId) {
        const roomName = `party:${socket.partyId}`;
        socket.to(roomName).emit("party:participant-left", {
          socketId: socket.id,
          userId: user?._id,
          name: user?.name,
        });

        socket.to(roomName).emit("party:hand-lowered", {
          userId: user?._id?.toString(),
        });

        try {
          if (mongoose.connection?.readyState === 1) {
            await WatchParty.updateOne(
              { partyId: socket.partyId, "participants.socketId": socket.id },
              {
                $set: {
                  "participants.$.isOnline": false,
                  "participants.$.leftAt": new Date(),
                  "participants.$.handRaised": false,
                  "participants.$.handRaisedAt": null,
                },
              }
            );
          }
        } catch (dbErr) {
          console.error("[Socket.IO] DB update on disconnect error:", dbErr);
        }
      }
    });
  });

  return io;
};
