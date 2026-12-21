"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/router";
import Link from "next/link";
import { io, Socket } from "socket.io-client";
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Mic,
  MicOff,
  Video as VideoIcon,
  VideoOff,
  Monitor,
  MonitorOff,
  CircleDot,
  PhoneOff,
  Copy,
  Check,
  Users,
  MessageSquare,
  Send,
  Trash2,
  AlertCircle,
  Shield,
  Loader2,
  Sparkles,
  Crown,
  Hand,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useUser } from "@/lib/AuthContext";
import * as firebaseLib from "@/lib/firebase";
import axiosInstance from "@/lib/axiosinstance";
import { getVideoUrl } from "@/lib/videoUrl";
import { formatVideoTime } from "@/components/Videopplayer";
import { toast } from "sonner";

const DEFAULT_ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: process.env.NEXT_PUBLIC_STUN_SERVER || "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

interface Participant {
  user: string;
  name: string;
  image?: string;
  role: "host" | "participant";
  socketId?: string;
  isOnline: boolean;
  audioEnabled?: boolean;
  videoEnabled?: boolean;
}

interface ChatMessage {
  _id?: string;
  sender: string;
  senderName: string;
  senderImage?: string;
  message: string;
  type: "user" | "system";
  createdAt: string;
}

export default function WatchPartyRoomPage() {
  const router = useRouter();
  const { id: partyId } = router.query;
  const { user, handlegooglesignin } = useUser();

  // Party and Video State
  const [party, setParty] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"chat" | "participants">("chat");
  const [mobileTab, setMobileTab] = useState<"video" | "chat" | "participants">("video");
  const [hasUnreadChat, setHasUnreadChat] = useState(false);

  // Video Playback Synchronizer State
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const isRemoteActionRef = useRef(false);

  // Real-time Chat
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const chatBottomRef = useRef<HTMLDivElement>(null);

  // WebRTC & Media Tracks
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [remoteScreenStream, setRemoteScreenStream] = useState<MediaStream | null>(null);
  const [screenSharerName, setScreenSharerName] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingConsentBanner, setRecordingConsentBanner] = useState<string | null>(null);

  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);

  // WebRTC Mesh Peers & Screen Sharing Senders
  const iceServersRef = useRef<RTCConfiguration>(DEFAULT_ICE_SERVERS);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const screenSendersRef = useRef<Map<string, RTCRtpSender>>(new Map());
  const screenShareInfoRef = useRef<{
    socketId?: string;
    userId?: string;
    userName?: string;
    streamId?: string;
    trackId?: string;
  } | null>(null);

  const [remotePeers, setRemotePeers] = useState<
    Array<{
      socketId: string;
      userId: string;
      name: string;
      image?: string;
      stream?: MediaStream;
      audioEnabled?: boolean;
      videoEnabled?: boolean;
      handRaised?: boolean;
    }>
  >([]);

  // Raise Hand state
  const [isHandRaised, setIsHandRaised] = useState(false);
  const [raisedHands, setRaisedHands] = useState<Set<string>>(new Set());

  // Socket instance
  const socketRef = useRef<Socket | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const isHost =
    party && user?._id && party.host?._id?.toString() === user._id.toString();

  // Deduplicated active participants list (Host + all Guests)
  const activeParticipants = React.useMemo(() => {
    if (!party?.participants) return [];
    const onlineList = party.participants.filter(
      (p: any) => p.isOnline !== false
    );
    const seen = new Set<string>();
    const deduped: any[] = [];
    for (const p of onlineList) {
      const uid = p.user?.toString() || p._id?.toString();
      if (uid && !seen.has(uid)) {
        seen.add(uid);
        deduped.push(p);
      }
    }
    if (user?._id && !seen.has(user._id.toString())) {
      deduped.push({
        user: user._id,
        name: user.name || user.channelname || "You",
        image: user.image,
        role: isHost ? "host" : "participant",
        isOnline: true,
        handRaised: isHandRaised,
        audioEnabled: audioEnabled,
        videoEnabled: videoEnabled,
      });
    }
    return deduped;
  }, [party?.participants, user?._id, user?.name, user?.channelname, user?.image, isHost, isHandRaised, audioEnabled, videoEnabled]);

  // Scroll chat down
  const scrollToBottom = () => {
    chatBottomRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  // 1. Fetch initial party details from REST API
  const fetchPartyDetails = useCallback(async () => {
    if (!partyId || typeof partyId !== "string") return;
    try {
      setLoading(true);
      setError(null);

      const res = await axiosInstance.get(`/watch-party/${partyId}`);
      if (res.data?.success) {
        setParty(res.data.party);
        // Pre-fill playback state if active
        if (res.data.party.playbackState) {
          setIsPlaying(res.data.party.playbackState.isPlaying);
          setCurrentTime(res.data.party.playbackState.currentTime || 0);
        }
      }
    } catch (err: any) {
      console.error("[WatchParty] Fetch error:", err);
      setError(
        err.response?.data?.message || "Failed to load Watch Party. It may have ended."
      );
    } finally {
      setLoading(false);
    }
  }, [partyId]);

  // 2. Fetch existing messages
  const fetchMessages = useCallback(async () => {
    if (!partyId || typeof partyId !== "string") return;
    try {
      const res = await axiosInstance.get(`/watch-party/${partyId}/messages`);
      if (res.data?.success && Array.isArray(res.data.messages)) {
        setMessages(res.data.messages);
      }
    } catch (err) {
      console.warn("[WatchParty] Messages fetch failed:", err);
    }
  }, [partyId]);

  useEffect(() => {
    if (partyId) {
      fetchPartyDetails();
      fetchMessages();
    }
  }, [partyId, fetchPartyDetails, fetchMessages]);

  // 3. Initialize Local Camera / Microphone Media
  useEffect(() => {
    let active = true;

    async function initLocalMedia() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        });

        if (active) {
          localStreamRef.current = stream;
          if (localVideoRef.current) {
            localVideoRef.current.srcObject = stream;
          }
        }
      } catch (err) {
        console.warn("[WatchParty] Camera/Mic access denied or unavailable:", err);
        // Fallback: audio only or proceed with tracks disabled
        try {
          const audioStream = await navigator.mediaDevices.getUserMedia({
            audio: true,
          });
          if (active) {
            localStreamRef.current = audioStream;
            setVideoEnabled(false);
          }
        } catch {
          setAudioEnabled(false);
          setVideoEnabled(false);
        }
      }
    }

    initLocalMedia();

    return () => {
      active = false;
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => track.stop());
      }
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  // Dynamic ICE server resolution (STUN + backend-generated temporary TURN credentials)
  useEffect(() => {
    let mounted = true;
    axiosInstance
      .get("/watch-party/ice-servers")
      .then((res) => {
        if (mounted && res.data?.iceServers && Array.isArray(res.data.iceServers)) {
          iceServersRef.current = { iceServers: res.data.iceServers };
        }
      })
      .catch((err) => {
        console.warn("[WebRTC] Using default STUN servers:", err.message);
      });
    return () => {
      mounted = false;
    };
  }, []);

  // WebRTC Helper: Create Peer Connection for a remote socket
  const createPeerConnection = useCallback(
    (remoteSocketId: string, remoteUser: any) => {
      const pc = new RTCPeerConnection(iceServersRef.current);
      peerConnectionsRef.current.set(remoteSocketId, pc);

      // Add local tracks to peer connection
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localStreamRef.current!);
        });
      }

      // If we are currently sharing screen, attach the screen track as well
      if (screenStreamRef.current && isScreenSharing) {
        const screenTrack = screenStreamRef.current.getVideoTracks()[0];
        if (screenTrack) {
          try {
            const sender = pc.addTrack(screenTrack, screenStreamRef.current);
            screenSendersRef.current.set(remoteSocketId, sender);
          } catch (e) {
            console.warn("[WebRTC] Error adding screen track to new peer:", e);
          }
        }
      }

      // Handle ICE Candidates
      pc.onicecandidate = (event) => {
        if (event.candidate && socketRef.current) {
          socketRef.current.emit("webrtc:ice-candidate", {
            targetSocketId: remoteSocketId,
            candidate: event.candidate,
          });
        }
      };

      // Handle Incoming Remote Tracks / Streams
      pc.ontrack = (event) => {
        const incomingStream = event.streams[0];
        const incomingTrack = event.track;

        // Detect if this incoming track is a screen sharing track
        const isScreen =
          (screenShareInfoRef.current &&
            (incomingTrack.id === screenShareInfoRef.current.trackId ||
              incomingStream.id === screenShareInfoRef.current.streamId)) ||
          incomingTrack.label?.toLowerCase().includes("screen") ||
          incomingTrack.label?.toLowerCase().includes("display") ||
          incomingTrack.label?.toLowerCase().includes("window");

        if (isScreen) {
          setRemoteScreenStream(incomingStream);
          return;
        }

        setRemotePeers((prev) => {
          const exists = prev.find((p) => p.socketId === remoteSocketId);
          if (exists) {
            return prev.map((p) =>
              p.socketId === remoteSocketId ? { ...p, stream: incomingStream } : p
            );
          } else {
            return [
              ...prev,
              {
                socketId: remoteSocketId,
                userId: remoteUser?._id,
                name: remoteUser?.name || "Participant",
                image: remoteUser?.image,
                stream: incomingStream,
                audioEnabled: true,
                videoEnabled: incomingStream.getVideoTracks().length > 0,
              },
            ];
          }
        });
      };

      pc.onconnectionstatechange = () => {
        if (
          pc.connectionState === "disconnected" ||
          pc.connectionState === "failed" ||
          pc.connectionState === "closed"
        ) {
          setRemotePeers((prev) => prev.filter((p) => p.socketId !== remoteSocketId));
          screenSendersRef.current.delete(remoteSocketId);
          peerConnectionsRef.current.delete(remoteSocketId);
        }
      };

      return pc;
    },
    [isScreenSharing]
  );

  // 4. Initialize Socket.IO connection & signaling
  useEffect(() => {
    if (!partyId || !user?._id) return;

    let isCancelled = false;
    let activeSocket: Socket | null = null;

    let backendUrl =
      process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";

    // Dynamic LAN host resolution only when running on a local private network
    if (typeof window !== "undefined") {
      const host = window.location.hostname;
      const isPrivateLan = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
      if (isPrivateLan && (!backendUrl || backendUrl.includes("localhost"))) {
        backendUrl = `http://${host}:5000`;
      }
    }

    const cachedToken =
      typeof window !== "undefined" ? localStorage.getItem("yourtube_token") : null;

    const firebaseAuth = firebaseLib.auth as {
      currentUser?: { getIdToken: () => Promise<string> };
    } | null;

    if (!cachedToken && !firebaseAuth?.currentUser) {
      console.warn("[Socket.IO] Missing authentication token for watch party connection.");
      return;
    }

    const setupSocket = async () => {
      let token = cachedToken;
      if (firebaseAuth?.currentUser) {
        try {
          const fresh = await firebaseAuth.currentUser.getIdToken();
          if (fresh) {
            token = fresh;
            if (typeof window !== "undefined") {
              localStorage.setItem("yourtube_token", fresh);
            }
          }
        } catch (tokenErr) {
          console.warn("[Socket.IO] Failed to refresh Firebase token:", tokenErr);
        }
      }

      if (isCancelled || !token) {
        if (!token) {
          console.warn("[Socket.IO] Missing authentication token for watch party connection.");
        }
        return;
      }

      const deviceId =
        typeof window !== "undefined" ? localStorage.getItem("yourtube_device_id") : null;

      const socket = io(backendUrl, {
        auth: { token, ...(deviceId ? { deviceId } : {}) },
        withCredentials: true,
        transports: ["websocket", "polling"],
      });

      activeSocket = socket;
      socketRef.current = socket;

      socket.on("connect", () => {
        console.log("[Socket.IO] Connected to watch party server:", socket.id);
        socket.emit("party:join", { partyId });
      });

      socket.on("connect_error", (err: Error) => {
        console.error("[Socket.IO] Watch party connection rejected:", err.message);
        if (err.message) {
          toast.error(err.message);
        }
      });

    // Initial state sent from server when joining
    socket.on("party:init-state", async (data) => {
      if (data?.party) setParty(data.party);

      if (Array.isArray(data.raisedHands)) {
        setRaisedHands(new Set(data.raisedHands));
      }

      if (Array.isArray(data.activePeers)) {
        setRemotePeers(
          data.activePeers.map((p: any) => ({
            socketId: p.socketId,
            userId: p.userId,
            name: p.name,
            image: p.image,
            stream: undefined,
            audioEnabled: p.audioEnabled ?? true,
            videoEnabled: p.videoEnabled ?? true,
            handRaised: !!p.handRaised,
          }))
        );
      }

      // Catch up video immediately
      if (videoRef.current && typeof data.liveCurrentTime === "number") {
        isRemoteActionRef.current = true;
        videoRef.current.currentTime = data.liveCurrentTime;
        setCurrentTime(data.liveCurrentTime);

        if (data.isPlaying) {
          videoRef.current.play().catch(() => {});
          setIsPlaying(true);
        } else {
          videoRef.current.pause();
          setIsPlaying(false);
        }

        setTimeout(() => {
          isRemoteActionRef.current = false;
        }, 300);
      }

      // Initiate WebRTC offers to existing peers in room
      if (Array.isArray(data.activePeers)) {
        for (const peer of data.activePeers) {
          const pc = createPeerConnection(peer.socketId, {
            _id: peer.userId,
            name: peer.name,
            image: peer.image,
          });

          try {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socket.emit("webrtc:offer", {
              targetSocketId: peer.socketId,
              offer,
            });
          } catch (offerErr) {
            console.error("[WebRTC] Error creating offer to peer:", offerErr);
          }
        }
      }
    });

    // A new participant joined the room
    socket.on("party:participant-joined", (data) => {
      toast.info(`${data.name || "A participant"} joined the Watch Party!`);
      // Update party participants
      setParty((prev: any) => {
        if (!prev) return prev;
        const exists = prev.participants.some(
          (p: any) => p.user?.toString() === data.userId?.toString()
        );
        if (exists) {
          return {
            ...prev,
            participants: prev.participants.map((p: any) =>
              p.user?.toString() === data.userId?.toString()
                ? { ...p, isOnline: true, socketId: data.socketId }
                : p
            ),
          };
        }
        return {
          ...prev,
          participants: [
            ...prev.participants,
            {
              user: data.userId,
              name: data.name,
              image: data.image,
              role: data.role || "participant",
              isOnline: true,
              socketId: data.socketId,
              audioEnabled: true,
              videoEnabled: true,
              handRaised: false,
            },
          ],
        };
      });

      // Also ensure added to remotePeers immediately
      setRemotePeers((prev) => {
        const exists = prev.find(
          (p) =>
            p.userId?.toString() === data.userId?.toString() ||
            p.socketId === data.socketId
        );
        if (exists) {
          return prev.map((p) =>
            p.userId?.toString() === data.userId?.toString() ||
            p.socketId === data.socketId
              ? { ...p, socketId: data.socketId, name: data.name || p.name }
              : p
          );
        }
        return [
          ...prev,
          {
            socketId: data.socketId,
            userId: data.userId,
            name: data.name,
            image: data.image,
            stream: undefined,
            audioEnabled: true,
            videoEnabled: true,
            handRaised: false,
          },
        ];
      });
    });

    // Participant left the room
    socket.on("party:participant-left", ({ socketId, userId: leftUserId, name, reason }) => {
      if (reason === "kicked") {
        toast.info(`${name || "A participant"} was removed by the host.`);
      } else {
        toast.info(`${name || "A participant"} left the party.`);
      }

      // Clean up WebRTC peer
      if (socketId) {
        const pc = peerConnectionsRef.current.get(socketId);
        if (pc) {
          pc.close();
          peerConnectionsRef.current.delete(socketId);
        }
      }

      setRemotePeers((prev) =>
        prev.filter(
          (p) =>
            (socketId ? p.socketId !== socketId : true) &&
            (leftUserId ? p.userId?.toString() !== leftUserId.toString() : true)
        )
      );

      if (leftUserId) {
        setRaisedHands((prev) => {
          const next = new Set(prev);
          next.delete(leftUserId.toString());
          return next;
        });
      }

      setParty((prev: any) => {
        if (!prev) return prev;
        return {
          ...prev,
          participants: prev.participants.map((p: any) =>
            (socketId && p.socketId === socketId) ||
            (leftUserId && p.user?.toString() === leftUserId.toString())
              ? { ...p, isOnline: false, handRaised: false }
              : p
          ),
        };
      });
    });

    // Real-Time Raise Hand Events
    socket.on("party:hand-raised", ({ userId: raisedUid, name: raisedName }) => {
      if (raisedUid) {
        setRaisedHands((prev) => new Set(prev).add(raisedUid.toString()));
        setParty((prev: any) => {
          if (!prev) return prev;
          return {
            ...prev,
            participants: prev.participants.map((p: any) =>
              p.user?.toString() === raisedUid.toString()
                ? { ...p, handRaised: true }
                : p
            ),
          };
        });
        setRemotePeers((prev) =>
          prev.map((p) =>
            p.userId?.toString() === raisedUid.toString()
              ? { ...p, handRaised: true }
              : p
          )
        );
        toast.info(`✋ ${raisedName || "A participant"} raised their hand!`);
      }
    });

    socket.on("party:hand-lowered", ({ userId: loweredUid }) => {
      if (loweredUid) {
        setRaisedHands((prev) => {
          const next = new Set(prev);
          next.delete(loweredUid.toString());
          return next;
        });
        setParty((prev: any) => {
          if (!prev) return prev;
          return {
            ...prev,
            participants: prev.participants.map((p: any) =>
              p.user?.toString() === loweredUid.toString()
                ? { ...p, handRaised: false }
                : p
            ),
          };
        });
        setRemotePeers((prev) =>
          prev.map((p) =>
            p.userId?.toString() === loweredUid.toString()
              ? { ...p, handRaised: false }
              : p
          )
        );
      }
    });

    // WebRTC: Receive Offer
    socket.on("webrtc:offer", async ({ senderSocketId, senderUser, offer, isScreenShare, screenTrackId, screenStreamId }) => {
      try {
        if (isScreenShare) {
          screenShareInfoRef.current = {
            socketId: senderSocketId,
            userId: senderUser?._id,
            userName: senderUser?.name,
            trackId: screenTrackId,
            streamId: screenStreamId,
          };
          if (senderUser?.name) setScreenSharerName(senderUser.name);
        }

        let pc = peerConnectionsRef.current.get(senderSocketId);
        if (!pc) {
          pc = createPeerConnection(senderSocketId, senderUser);
        }
        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        socket.emit("webrtc:answer", {
          targetSocketId: senderSocketId,
          answer,
        });
      } catch (err) {
        console.error("[WebRTC] Error handling offer:", err);
      }
    });

    // WebRTC: Receive Answer
    socket.on("webrtc:answer", async ({ senderSocketId, answer }) => {
      try {
        const pc = peerConnectionsRef.current.get(senderSocketId);
        if (pc) {
          await pc.setRemoteDescription(new RTCSessionDescription(answer));
        }
      } catch (err) {
        console.error("[WebRTC] Error handling answer:", err);
      }
    });

    // WebRTC: Receive ICE Candidate
    socket.on("webrtc:ice-candidate", async ({ senderSocketId, candidate }) => {
      try {
        const pc = peerConnectionsRef.current.get(senderSocketId);
        if (pc && candidate) {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        }
      } catch (err) {
        console.error("[WebRTC] Error handling ICE candidate:", err);
      }
    });

    // Synchronized Video: Play
    socket.on("party:play", ({ currentTime: remoteTime, initiatedBy }) => {
      if (!videoRef.current) return;
      isRemoteActionRef.current = true;
      videoRef.current.currentTime = remoteTime;
      setCurrentTime(remoteTime);
      videoRef.current.play().catch(() => {});
      setIsPlaying(true);
      setTimeout(() => {
        isRemoteActionRef.current = false;
      }, 300);
    });

    // Synchronized Video: Pause
    socket.on("party:pause", ({ currentTime: remoteTime, initiatedBy }) => {
      if (!videoRef.current) return;
      isRemoteActionRef.current = true;
      videoRef.current.currentTime = remoteTime;
      setCurrentTime(remoteTime);
      videoRef.current.pause();
      setIsPlaying(false);
      setTimeout(() => {
        isRemoteActionRef.current = false;
      }, 300);
    });

    // Synchronized Video: Seek
    socket.on("party:seek", ({ currentTime: remoteTime }) => {
      if (!videoRef.current) return;
      isRemoteActionRef.current = true;
      videoRef.current.currentTime = remoteTime;
      setCurrentTime(remoteTime);
      setTimeout(() => {
        isRemoteActionRef.current = false;
      }, 300);
    });

    // Real-Time Chat Message
    socket.on("party:chat", (msg: ChatMessage) => {
      setMessages((prev) => [...prev, msg]);
      setHasUnreadChat(true);
    });

    // Remote Media State (mic/camera toggle of others)
    socket.on("party:media-state", ({ socketId, audioEnabled, videoEnabled }) => {
      setRemotePeers((prev) =>
        prev.map((p) =>
          p.socketId === socketId ? { ...p, audioEnabled, videoEnabled } : p
        )
      );
    });

    // Screen Sharing Events
    socket.on("party:screen-share-started", ({ socketId, userName, streamId, trackId }) => {
      toast.info(`${userName || "A participant"} started sharing their screen.`);
      setScreenSharerName(userName || "A participant");
      screenShareInfoRef.current = {
        socketId,
        userName,
        streamId,
        trackId,
      };
    });

    socket.on("party:screen-share-stopped", () => {
      toast.info("Screen sharing ended.");
      setRemoteScreenStream(null);
      setScreenSharerName(null);
      screenShareInfoRef.current = null;
    });

    // Recording Events
    socket.on("party:recording-started", ({ hostName }) => {
      setIsRecording(true);
      setRecordingConsentBanner(
        `🔴 ${hostName || "Host"} has started recording this session.`
      );
      toast.info("Host started recording this session.");
    });

    socket.on("party:recording-stopped", () => {
      setIsRecording(false);
      setRecordingConsentBanner(null);
      toast.info("Session recording has stopped.");
    });

    // Kicked / Removed by Host
    socket.on("party:kicked", ({ message }) => {
      toast.error(message || "You have been removed from the session.");
      router.push("/");
    });

    // Party Ended by Host
    socket.on("party:ended", ({ message }) => {
      toast.info(message || "The host has ended this Watch Party.");
      router.push("/");
    });
    };

    void setupSocket();

    return () => {
      isCancelled = true;
      if (activeSocket) {
        activeSocket.disconnect();
      }
      if (socketRef.current && socketRef.current !== activeSocket) {
        socketRef.current.disconnect();
      }
      peerConnectionsRef.current.forEach((pc) => pc.close());
      peerConnectionsRef.current.clear();
    };
  }, [partyId, user, createPeerConnection, router]);

  // Video Event Handlers (Synchronized actions emitted to Socket.IO)
  const handleLocalPlay = () => {
    if (isRemoteActionRef.current) return;
    const time = videoRef.current?.currentTime || 0;
    setIsPlaying(true);
    socketRef.current?.emit("party:play", { partyId, currentTime: time });
  };

  const handleLocalPause = () => {
    if (isRemoteActionRef.current) return;
    const time = videoRef.current?.currentTime || 0;
    setIsPlaying(false);
    socketRef.current?.emit("party:pause", { partyId, currentTime: time });
  };

  const handleLocalSeek = (targetTime: number) => {
    if (isRemoteActionRef.current || !videoRef.current) return;
    videoRef.current.currentTime = targetTime;
    setCurrentTime(targetTime);
    socketRef.current?.emit("party:seek", { partyId, currentTime: targetTime });
  };

  const handleTimeUpdate = () => {
    if (videoRef.current && !isRemoteActionRef.current) {
      setCurrentTime(videoRef.current.currentTime);
    }
  };

  const handleLoadedMetadata = () => {
    if (videoRef.current) {
      setDuration(videoRef.current.duration);
    }
  };

  // Toggle Play / Pause locally
  const togglePlay = () => {
    if (!videoRef.current) return;
    if (videoRef.current.paused || videoRef.current.ended) {
      videoRef.current.play().catch(() => {});
      handleLocalPlay();
    } else {
      videoRef.current.pause();
      handleLocalPause();
    }
  };

  // Toggle Microphone
  const toggleAudio = () => {
    if (!localStreamRef.current) return;
    const next = !audioEnabled;
    localStreamRef.current.getAudioTracks().forEach((t) => (t.enabled = next));
    setAudioEnabled(next);
    socketRef.current?.emit("party:media-state", {
      partyId,
      audioEnabled: next,
      videoEnabled,
    });
  };

  // Toggle Camera
  const toggleVideo = () => {
    if (!localStreamRef.current) return;
    const next = !videoEnabled;
    localStreamRef.current.getVideoTracks().forEach((t) => (t.enabled = next));
    setVideoEnabled(next);
    socketRef.current?.emit("party:media-state", {
      partyId,
      audioEnabled,
      videoEnabled: next,
    });
  };

  // Toggle Screen Sharing
  const toggleScreenShare = async () => {
    const currentPartyId = party?.partyId || partyId;
    if (isScreenSharing) {
      // Stop screen share
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
      }

      // Remove screen tracks from all peers
      peerConnectionsRef.current.forEach((pc, remoteSocketId) => {
        const sender = screenSendersRef.current.get(remoteSocketId);
        if (sender) {
          try {
            pc.removeTrack(sender);
          } catch {}
          screenSendersRef.current.delete(remoteSocketId);
        }
      });

      // Renegotiate with all peers to signal track removal
      peerConnectionsRef.current.forEach(async (pc, remoteSocketId) => {
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socketRef.current?.emit("webrtc:offer", {
            targetSocketId: remoteSocketId,
            offer,
            isScreenShare: false,
          });
        } catch (err) {
          console.error("[WebRTC] Renegotiation error on stop:", err);
        }
      });

      setIsScreenSharing(false);
      socketRef.current?.emit("party:screen-share-stop", { partyId: currentPartyId });
    } else {
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });

        screenStreamRef.current = stream;
        const screenTrack = stream.getVideoTracks()[0];

        // Add track to all connected peers
        peerConnectionsRef.current.forEach((pc, remoteSocketId) => {
          try {
            const sender = pc.addTrack(screenTrack, stream);
            screenSendersRef.current.set(remoteSocketId, sender);
          } catch (err) {
            console.error("[WebRTC] Error adding screen track to peer:", err);
          }
        });

        // Renegotiate with all peers
        peerConnectionsRef.current.forEach(async (pc, remoteSocketId) => {
          try {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socketRef.current?.emit("webrtc:offer", {
              targetSocketId: remoteSocketId,
              offer,
              isScreenShare: true,
              screenTrackId: screenTrack.id,
              screenStreamId: stream.id,
            });
          } catch (err) {
            console.error("[WebRTC] Error creating renegotiation offer:", err);
          }
        });

        setIsScreenSharing(true);
        socketRef.current?.emit("party:screen-share-start", {
          partyId: currentPartyId,
          streamId: stream.id,
          trackId: screenTrack.id,
        });

        // Handle native browser "Stop Sharing" button
        screenTrack.onended = () => {
          if (screenStreamRef.current) {
            screenStreamRef.current.getTracks().forEach((t) => t.stop());
            screenStreamRef.current = null;
          }
          peerConnectionsRef.current.forEach((pc, remoteSocketId) => {
            const sender = screenSendersRef.current.get(remoteSocketId);
            if (sender) {
              try {
                pc.removeTrack(sender);
              } catch {}
              screenSendersRef.current.delete(remoteSocketId);
            }
          });
          peerConnectionsRef.current.forEach(async (pc, remoteSocketId) => {
            try {
              const offer = await pc.createOffer();
              await pc.setLocalDescription(offer);
              socketRef.current?.emit("webrtc:offer", {
                targetSocketId: remoteSocketId,
                offer,
                isScreenShare: false,
              });
            } catch {}
          });
          setIsScreenSharing(false);
          socketRef.current?.emit("party:screen-share-stop", { partyId: currentPartyId });
        };
      } catch (err) {
        console.warn("[WatchParty] Screen share canceled or failed:", err);
      }
    }
  };

  // Toggle Raise Hand
  const toggleRaiseHand = () => {
    if (!partyId || !socketRef.current) return;
    const currentPartyId = party?.partyId || partyId;
    if (isHandRaised) {
      socketRef.current.emit("party:lower-hand", { partyId: currentPartyId });
      setIsHandRaised(false);
      setRaisedHands((prev) => {
        const next = new Set(prev);
        if (user?._id) next.delete(user._id.toString());
        return next;
      });
      toast.info("Hand lowered.");
    } else {
      socketRef.current.emit("party:raise-hand", { partyId: currentPartyId });
      setIsHandRaised(true);
      setRaisedHands((prev) => {
        const next = new Set(prev);
        if (user?._id) next.add(user._id.toString());
        return next;
      });
      toast.success("Hand raised! Other participants can see your indicator.");
    }
  };

  // Client-Side Session Recording (Host Only)
  const toggleRecording = async () => {
    if (!isHost) return;
    const currentPartyId = party?.partyId || partyId;

    if (isRecording) {
      // Stop recording
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
      if (recordingStreamRef.current) {
        recordingStreamRef.current.getTracks().forEach((t) => t.stop());
        recordingStreamRef.current = null;
      }
      if (audioContextRef.current) {
        audioContextRef.current.close().catch(() => {});
        audioContextRef.current = null;
      }
      setIsRecording(false);
      socketRef.current?.emit("party:recording-stop", { partyId: currentPartyId });
      toast.success("Recording saved and download initiated!");
    } else {
      try {
        toast.info("Select 'Chrome Tab' -> 'This Tab' to capture the complete Watch Party session.");

        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            displaySurface: "browser",
          },
          audio: true,
          // @ts-ignore - Chrome standard hints
          preferCurrentTab: true,
          selfBrowserSurface: "include",
          systemAudio: "include",
        });

        recordingStreamRef.current = displayStream;

        // Audio mixing: Combine Tab audio with Host microphone
        let mixedStream = displayStream;
        try {
          const AudioContextClass =
            window.AudioContext || (window as any).webkitAudioContext;
          if (AudioContextClass) {
            const ctx = new AudioContextClass();
            audioContextRef.current = ctx;
            const dest = ctx.createMediaStreamDestination();

            // 1. Tab audio
            const tabAudioTracks = displayStream.getAudioTracks();
            if (tabAudioTracks.length > 0) {
              const tabSrc = ctx.createMediaStreamSource(
                new MediaStream(tabAudioTracks)
              );
              tabSrc.connect(dest);
            }

            // 2. Local microphone
            if (
              localStreamRef.current &&
              localStreamRef.current.getAudioTracks().length > 0
            ) {
              const micSrc = ctx.createMediaStreamSource(
                new MediaStream(localStreamRef.current.getAudioTracks())
              );
              micSrc.connect(dest);
            }

            const combinedTracks = [
              ...displayStream.getVideoTracks(),
              ...dest.stream.getAudioTracks(),
            ];
            mixedStream = new MediaStream(
              combinedTracks.length > 0
                ? combinedTracks
                : displayStream.getTracks()
            );
          }
        } catch (audioMixErr) {
          console.warn("[WatchParty] Audio mixing fallback:", audioMixErr);
        }

        recordedChunksRef.current = [];
        const recorder = new MediaRecorder(mixedStream, {
          mimeType: MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
            ? "video/webm;codecs=vp9"
            : MediaRecorder.isTypeSupported("video/webm;codecs=vp8")
            ? "video/webm;codecs=vp8"
            : "video/webm",
        });

        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) {
            recordedChunksRef.current.push(e.data);
          }
        };

        recorder.onstop = () => {
          const blob = new Blob(recordedChunksRef.current, {
            type: "video/webm",
          });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `YourTube_WatchParty_Conference_${partyId}_${Date.now()}.webm`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          toast.success("Recording downloaded successfully!");
        };

        // If the user clicks Chrome's floating "Stop Sharing" pill
        displayStream.getVideoTracks()[0].onended = () => {
          if (
            mediaRecorderRef.current &&
            mediaRecorderRef.current.state !== "inactive"
          ) {
            mediaRecorderRef.current.stop();
          }
          if (audioContextRef.current) {
            audioContextRef.current.close().catch(() => {});
            audioContextRef.current = null;
          }
          setIsRecording(false);
          socketRef.current?.emit("party:recording-stop", {
            partyId: currentPartyId,
          });
        };

        recorder.start(1000); // 1-second chunks
        mediaRecorderRef.current = recorder;
        setIsRecording(true);
        socketRef.current?.emit("party:recording-start", {
          partyId: currentPartyId,
        });
        toast.success("Session recording started!");
      } catch (err: any) {
        console.warn("Recording initiation canceled or failed:", err);
        toast.error("Recording canceled or permission denied.");
      }
    }
  };

  // Host Action: Kick Participant
  const handleKickParticipant = (targetUserId: string, targetSocketId?: string) => {
    if (!isHost) return;
    socketRef.current?.emit("party:kick-participant", {
      partyId,
      targetUserId,
      targetSocketId,
    });
  };

  // Host Action: End Party
  const handleEndParty = async () => {
    if (!isHost) return;
    if (!confirm("Are you sure you want to end this Watch Party for all participants?")) {
      return;
    }

    try {
      await axiosInstance.post(`/watch-party/${partyId}/end`);
      socketRef.current?.emit("party:end", { partyId });
      toast.success("Watch Party ended.");
      router.push("/");
    } catch (err) {
      console.error("Error ending party:", err);
      toast.error("Failed to end watch party.");
    }
  };

  // Participant Action: Leave Party
  const handleLeaveParty = async () => {
    try {
      await axiosInstance.post(`/watch-party/${partyId}/leave`);
      socketRef.current?.disconnect();
      toast.info("You left the Watch Party.");
      router.push("/");
    } catch {
      router.push("/");
    }
  };

  // Send Chat Message
  const handleSendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;

    socketRef.current?.emit("party:chat", {
      partyId,
      message: chatInput.trim(),
    });

    setChatInput("");
  };

  // Copy Helpers
  const copyInviteCode = () => {
    if (!party?.inviteCode) return;
    navigator.clipboard?.writeText(party.inviteCode);
    setCopiedCode(true);
    toast.success(`Invite code copied: ${party.inviteCode}`);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const copyInviteLink = () => {
    if (typeof window === "undefined") return;
    navigator.clipboard?.writeText(window.location.href);
    setCopiedLink(true);
    toast.success("Watch Party link copied to clipboard!");
    setTimeout(() => setCopiedLink(false), 2000);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background text-foreground flex items-center justify-center">
        <div className="text-center space-y-3">
          <Loader2 className="w-10 h-10 animate-spin text-red-600 mx-auto" />
          <p className="text-muted-foreground text-sm font-medium">
            Connecting to Watch Party...
          </p>
        </div>
      </div>
    );
  }

  const isPartyEndedOrMissingVideo = Boolean(
    party && (party.status === "ended" || !party.video)
  );

  if (error || !party || isPartyEndedOrMissingVideo) {
    const unavailableMessage =
      error ||
      (party?.status === "ended"
        ? "This Watch Party session has ended."
        : party && !party.video
        ? "This Watch Party is unavailable because its video was removed."
        : "This party has ended or does not exist.");

    return (
      <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-4">
        <div className="max-w-md w-full text-center space-y-4 bg-card border border-border p-8 rounded-2xl shadow-xl">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto" />
          <h2 className="text-xl font-bold">Watch Party Unavailable</h2>
          <p className="text-sm text-muted-foreground">
            {unavailableMessage}
          </p>
          <Button asChild className="bg-red-600 hover:bg-red-700 text-white rounded-xl">
            <Link href="/">Back to Home</Link>
          </Button>
        </div>
      </div>
    );
  }

  const targetVideo = party.video;
  const videoSrc = getVideoUrl(targetVideo?.filepath);

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      {/* Top Session Header Banner */}
      <header className="border-b border-border bg-card/60 backdrop-blur-md px-3 sm:px-4 py-2 sm:py-2.5 flex items-center justify-between sticky top-0 z-40">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-gradient-to-tr from-red-600 to-rose-600 text-white flex items-center justify-center shadow-md shadow-red-600/20 font-bold flex-shrink-0">
            <Users className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <h1 className="font-bold text-xs sm:text-base truncate">
                {party.title || targetVideo?.videotitle || "Watch Party"}
              </h1>
              {isHost && (
                <span className="px-1.5 sm:px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] font-bold bg-amber-500/20 text-amber-500 border border-amber-500/30 flex items-center gap-1 flex-shrink-0">
                  <Crown className="w-3 h-3" /> Host
                </span>
              )}
            </div>
            <p className="text-[10px] sm:text-xs text-muted-foreground truncate hidden sm:block">
              Hosted by{" "}
              <strong className="text-foreground">
                {party.host?.name || party.host?.channelname || "Host"}
              </strong>{" "}
              • Video: {targetVideo?.videotitle}
            </p>
          </div>
        </div>

        {/* Action Controls & Invite Sharing */}
        <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          {/* Participants Count Pill */}
          <div className="hidden sm:flex items-center gap-1.5 px-3 py-1 bg-muted rounded-full border border-border text-xs font-semibold">
            <Users className="w-3.5 h-3.5 text-red-600" />
            <span>Participants ({activeParticipants.length})</span>
          </div>

          {/* Invite Code Pill */}
          <div className="hidden md:flex items-center gap-1.5 px-3 py-1 bg-muted rounded-full border border-border text-xs font-mono font-semibold">
            <span className="text-muted-foreground text-[10px]">CODE:</span>
            <span>{party.inviteCode}</span>
            <button
              onClick={copyInviteCode}
              aria-label="Copy code"
              className="ml-1 hover:text-red-500 transition-colors"
            >
              {copiedCode ? (
                <Check className="w-3.5 h-3.5 text-green-500" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          <Button
            size="sm"
            variant="outline"
            onClick={copyInviteLink}
            className="text-xs rounded-full gap-1 border-border px-2.5 sm:px-3 h-8 sm:h-9"
          >
            {copiedLink ? (
              <Check className="w-3.5 h-3.5 text-green-500" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">Invite Link</span>
          </Button>

          {isHost ? (
            <Button
              size="sm"
              variant="destructive"
              onClick={handleEndParty}
              className="text-xs rounded-full bg-red-600 hover:bg-red-700 text-white font-medium gap-1 px-2.5 sm:px-3 h-8 sm:h-9"
            >
              <PhoneOff className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">End Party</span>
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={handleLeaveParty}
              className="text-xs rounded-full hover:bg-red-50 hover:text-red-600 hover:border-red-200 gap-1 px-2.5 sm:px-3 h-8 sm:h-9"
            >
              <PhoneOff className="w-3.5 h-3.5" />
              <span>Leave</span>
            </Button>
          )}
        </div>
      </header>

      {/* Recording Consent Notification Banner */}
      {recordingConsentBanner && (
        <div className="bg-red-600 text-white text-xs font-semibold px-4 py-1.5 flex items-center justify-between animate-pulse">
          <span>{recordingConsentBanner}</span>
          <span className="text-[10px] uppercase tracking-wider bg-white/20 px-2 py-0.5 rounded">
            Recording Active
          </span>
        </div>
      )}

      {/* Mobile Accessible Navigation Tabs (Visible only below lg breakpoint) */}
      <div className="flex lg:hidden border-b border-border bg-card/95 backdrop-blur-md px-2 py-1.5 sticky top-[49px] sm:top-[53px] z-30 justify-around">
        <button
          onClick={() => setMobileTab("video")}
          aria-label="View Video Presentation"
          className={`flex-1 py-1.5 px-2 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 rounded-lg transition-all ${
            mobileTab === "video"
              ? "bg-red-600 text-white shadow-sm"
              : "text-muted-foreground hover:text-foreground hover:bg-muted"
          }`}
        >
          <VideoIcon className="w-3.5 h-3.5" />
          <span>Video</span>
        </button>

        <button
          onClick={() => {
            setMobileTab("chat");
            setActiveTab("chat");
            setHasUnreadChat(false);
          }}
          aria-label="View Live Chat"
          className={`flex-1 py-1.5 px-2 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 rounded-lg transition-all relative ${
            mobileTab === "chat"
              ? "bg-red-600 text-white shadow-sm"
              : "text-muted-foreground hover:text-foreground hover:bg-muted"
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>Chat</span>
          {messages.length > 0 && (
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                mobileTab === "chat"
                  ? "bg-white/20 text-white"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              {messages.length}
            </span>
          )}
          {hasUnreadChat && mobileTab !== "chat" && (
            <span className="w-2 h-2 rounded-full bg-red-500 absolute top-1.5 right-3 animate-ping" />
          )}
        </button>

        <button
          onClick={() => {
            setMobileTab("participants");
            setActiveTab("participants");
          }}
          aria-label="View Participants"
          className={`flex-1 py-1.5 px-2 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 rounded-lg transition-all ${
            mobileTab === "participants"
              ? "bg-red-600 text-white shadow-sm"
              : "text-muted-foreground hover:text-foreground hover:bg-muted"
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span>People</span>
          <span
            className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
              mobileTab === "participants"
                ? "bg-white/20 text-white"
                : "bg-muted text-muted-foreground"
            }`}
          >
            {activeParticipants.length}
          </span>
        </button>
      </div>

      {/* Main Party Room: Side-by-side flex layout on desktop (lg+), responsive single-view on mobile */}
      <div className="flex-1 max-w-[1800px] w-full mx-auto p-1.5 sm:p-3 flex flex-col lg:flex-row gap-2.5 sm:gap-3 h-[calc(100vh-7.5rem)] sm:h-[calc(100vh-8rem)] lg:h-[calc(100vh-3rem-3.5rem)] pb-16 sm:pb-20 lg:pb-0 overflow-hidden">
        {/* Left Section: Video / Presentation & Participant Video Call Tiles */}
        <div
          className={`flex-1 min-w-0 flex-col gap-2.5 h-full overflow-y-auto pr-0 sm:pr-1 ${
            mobileTab === "video" || mobileTab === "participants"
              ? "flex"
              : "hidden lg:flex"
          }`}
        >
          {/* Screen Sharing Presentation Area (Visible to both presenter and viewer) */}
          {(isScreenSharing || remoteScreenStream) && (
            <div
              className={`relative aspect-video max-h-[46vh] w-full max-w-4xl mx-auto bg-neutral-950 rounded-xl overflow-hidden border-2 border-red-500 shadow-2xl items-center justify-center flex-shrink-0 ${
                mobileTab === "video" ? "flex" : "hidden lg:flex"
              }`}
            >
              <video
                ref={(el) => {
                  if (el) {
                    const stream = isScreenSharing
                      ? screenStreamRef.current
                      : remoteScreenStream;
                    if (stream && el.srcObject !== stream) {
                      el.srcObject = stream;
                      el.play().catch(() => {});
                    }
                  }
                }}
                autoPlay
                playsInline
                muted={isScreenSharing}
                className="w-full h-full object-contain"
              />
              <div className="absolute top-2.5 left-2.5 bg-red-600/90 backdrop-blur-md text-white text-xs font-bold px-3 py-1 rounded-full flex items-center gap-1.5 shadow-lg z-20">
                <Monitor className="w-3.5 h-3.5 animate-pulse" />
                <span>
                  {isScreenSharing
                    ? "You are sharing your screen"
                    : `${screenSharerName || "Participant"} is sharing screen`}
                </span>
              </div>
            </div>
          )}

          {/* Synchronized HTML5 Video Player Container */}
          <div
            className={`relative aspect-video max-h-[44vh] sm:max-h-[48vh] lg:max-h-[52vh] w-full max-w-4xl mx-auto bg-black rounded-xl overflow-hidden shadow-xl border border-border group select-none flex-shrink-0 ${
              mobileTab === "video" ? "flex flex-col" : "hidden lg:flex lg:flex-col"
            }`}
          >
            <video
              ref={videoRef}
              src={videoSrc}
              playsInline
              preload="auto"
              className="w-full h-full object-contain"
              onTimeUpdate={handleTimeUpdate}
              onLoadedMetadata={handleLoadedMetadata}
              onPlay={handleLocalPlay}
              onPause={handleLocalPause}
            />

            {/* Sync Badge */}
            <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-black/70 backdrop-blur-md text-white text-[11px] font-semibold border border-white/10 pointer-events-none">
              <div className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
              <span className="font-bold tracking-wide">SYNCED PLAYBACK</span>
            </div>

            {/* Custom Control Overlay */}
            <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/95 via-black/70 to-transparent pt-6 pb-2.5 px-3.5 z-20 transition-opacity duration-200">
              {/* Timeline scrubber */}
              <div
                className="relative w-full h-2 flex items-center cursor-pointer group/timeline py-1.5"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pct = Math.max(
                    0,
                    Math.min(1, (e.clientX - rect.left) / rect.width)
                  );
                  if (duration) handleLocalSeek(pct * duration);
                }}
              >
                <div className="w-full h-1 bg-white/30 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-red-600 rounded-full"
                    style={{
                      width: `${duration ? (currentTime / duration) * 100 : 0}%`,
                    }}
                  />
                </div>
              </div>

              {/* Control Buttons */}
              <div className="flex items-center justify-between text-white text-xs mt-0.5">
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={togglePlay}
                    aria-label={isPlaying ? "Pause" : "Play"}
                    className="p-1 rounded-full hover:bg-white/20 transition-colors"
                  >
                    {isPlaying ? (
                      <Pause className="w-4 h-4 fill-white" />
                    ) : (
                      <Play className="w-4 h-4 fill-white ml-0.5" />
                    )}
                  </button>

                  <button
                    onClick={() => handleLocalSeek(Math.max(0, currentTime - 10))}
                    aria-label="Rewind 10s"
                    className="p-1 rounded-full hover:bg-white/20 transition-colors relative"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span className="text-[7px] absolute inset-0 flex items-center justify-center font-bold">
                      10
                    </span>
                  </button>

                  <button
                    onClick={() =>
                      handleLocalSeek(Math.min(duration || 0, currentTime + 10))
                    }
                    aria-label="Forward 10s"
                    className="p-1 rounded-full hover:bg-white/20 transition-colors relative"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span className="text-[7px] absolute inset-0 flex items-center justify-center font-bold">
                      10
                    </span>
                  </button>

                  {/* Volume Button */}
                  <button
                    onClick={() => {
                      if (videoRef.current) {
                        videoRef.current.muted = !isMuted;
                        setIsMuted(!isMuted);
                      }
                    }}
                    aria-label={isMuted ? "Unmute" : "Mute"}
                    className="p-1 rounded-full hover:bg-white/20 transition-colors"
                  >
                    {isMuted ? (
                      <VolumeX className="w-3.5 h-3.5 text-red-500" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                  </button>

                  {/* Time display */}
                  <span className="font-mono text-[10px] text-gray-300 ml-1">
                    {formatVideoTime(currentTime)} / {formatVideoTime(duration)}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-gray-400 hidden sm:inline">
                    {isHost ? "Host controls synced" : "Synced with Host"}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Video Call Conference Grid (Displays ALL Active Participants) */}
          <div
            className={`bg-card border border-border rounded-xl p-2.5 shadow-sm flex-col flex-1 min-h-[140px] ${
              mobileTab === "participants" ? "flex" : "hidden lg:flex"
            }`}
          >
            <div className="flex items-center justify-between mb-2 px-1 flex-shrink-0">
              <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-red-600" />
                <span>Participants ({activeParticipants.length})</span>
              </h2>
              <span className="text-[10px] text-muted-foreground font-mono">
                {activeParticipants.length} active in room
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 flex-1 min-h-0 overflow-y-auto">
              {activeParticipants.map((p) => {
                const isMe = p.user?.toString() === user?._id?.toString();
                const participantIsHost =
                  p.role === "host" ||
                  p.user?.toString() === party.host?._id?.toString() ||
                  (isMe && isHost);
                const participantHandRaised =
                  isMe
                    ? isHandRaised
                    : (raisedHands.has(p.user?.toString()) || !!p.handRaised);

                if (isMe) {
                  return (
                    <div
                      key={`local-${p.user}`}
                      className={`relative aspect-video bg-neutral-900 rounded-lg overflow-hidden border ${
                        participantHandRaised
                          ? "border-amber-500 ring-2 ring-amber-500/50 shadow-md shadow-amber-500/20"
                          : "border-border"
                      } flex items-center justify-center shadow-inner group transition-all`}
                    >
                      <video
                        ref={localVideoRef}
                        autoPlay
                        playsInline
                        muted
                        className={`w-full h-full object-cover transform -scale-x-100 ${
                          !videoEnabled ? "hidden" : ""
                        }`}
                      />

                      {!videoEnabled && (
                        <div className="flex flex-col items-center justify-center space-y-1">
                          <Avatar className="w-10 h-10 border border-border shadow">
                            <AvatarImage src={user?.image} />
                            <AvatarFallback>
                              {user?.name?.[0]?.toUpperCase() || "U"}
                            </AvatarFallback>
                          </Avatar>
                          <span className="text-[10px] font-medium text-gray-300">
                            Camera Off
                          </span>
                        </div>
                      )}

                      {/* Hand Raised Banner */}
                      {participantHandRaised && (
                        <div className="absolute top-1.5 right-1.5 bg-amber-500 text-black text-[9px] font-black px-1.5 py-0.2 rounded-full flex items-center gap-1 shadow-md animate-pulse z-10">
                          <span>✋</span>
                          <span>Hand Raised</span>
                        </div>
                      )}

                      {/* Local user badge */}
                      <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between text-white text-[10px] font-medium bg-black/75 backdrop-blur-md px-2 py-0.5 rounded pointer-events-none z-10">
                        <div className="flex items-center gap-1 truncate">
                          <span className="truncate">{user?.name || "You"} (You)</span>
                          {participantIsHost && (
                            <span className="bg-amber-500/30 text-amber-400 border border-amber-500/40 text-[8px] font-bold px-1 rounded">
                              Host
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          {!audioEnabled ? (
                            <MicOff className="w-3 h-3 text-red-500" />
                          ) : (
                            <Mic className="w-3 h-3 text-emerald-400" />
                          )}
                          {!videoEnabled ? (
                            <VideoOff className="w-3 h-3 text-red-500" />
                          ) : (
                            <VideoIcon className="w-3 h-3 text-emerald-400" />
                          )}
                        </div>
                      </div>
                    </div>
                  );
                }

                // Remote Participant
                const peer = remotePeers.find(
                  (rp) =>
                    rp.userId?.toString() === p.user?.toString() ||
                    (p.socketId && rp.socketId === p.socketId)
                );
                const hasStream = peer?.stream && peer?.videoEnabled !== false;
                const isMicMuted = peer?.audioEnabled === false;
                const isCamOff = !hasStream;

                return (
                  <div
                    key={`remote-${p.user}`}
                    className={`relative aspect-video bg-neutral-900 rounded-lg overflow-hidden border ${
                      participantHandRaised
                        ? "border-amber-500 ring-2 ring-amber-500/50 shadow-md shadow-amber-500/20"
                        : "border-border"
                    } flex items-center justify-center shadow-inner group transition-all`}
                  >
                    {hasStream ? (
                      <video
                        autoPlay
                        playsInline
                        ref={(el) => {
                          if (el && peer?.stream && el.srcObject !== peer.stream) {
                            el.srcObject = peer.stream;
                          }
                        }}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center justify-center space-y-1">
                        <Avatar className="w-10 h-10 border border-border shadow">
                          <AvatarImage src={p.image || peer?.image} />
                          <AvatarFallback>
                            {(p.name || peer?.name || "P")[0]?.toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                        <span className="text-[10px] font-medium text-gray-300">
                          {p.name || peer?.name || "Participant"}
                        </span>
                        <span className="text-[8px] text-muted-foreground">
                          Camera Off
                        </span>
                      </div>
                    )}

                    {/* Hand Raised Banner */}
                    {participantHandRaised && (
                      <div className="absolute top-1.5 right-1.5 bg-amber-500 text-black text-[9px] font-black px-1.5 py-0.2 rounded-full flex items-center gap-1 shadow-md animate-pulse z-10">
                        <span>✋</span>
                        <span>Hand Raised</span>
                      </div>
                    )}

                    {/* Remote user badge */}
                    <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between text-white text-[10px] font-medium bg-black/75 backdrop-blur-md px-2 py-0.5 rounded pointer-events-none z-10">
                      <div className="flex items-center gap-1 truncate">
                        <span className="truncate">{p.name || peer?.name || "Participant"}</span>
                        {participantIsHost && (
                          <span className="bg-amber-500/30 text-amber-400 border border-amber-500/40 text-[8px] font-bold px-1 rounded">
                            Host
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 flex-shrink-0">
                        {isMicMuted ? (
                          <MicOff className="w-3 h-3 text-red-500" />
                        ) : (
                          <Mic className="w-3 h-3 text-emerald-400" />
                        )}
                        {isCamOff ? (
                          <VideoOff className="w-3 h-3 text-red-500" />
                        ) : (
                          <VideoIcon className="w-3 h-3 text-emerald-400" />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Section: Compact Chat Sidebar (Visible on desktop; on mobile visible when mobileTab === 'chat') */}
        <div
          className={`w-full lg:w-80 xl:w-84 flex-shrink-0 h-full flex-col bg-card border border-border rounded-xl shadow-md overflow-hidden ${
            mobileTab === "chat" ? "flex" : "hidden lg:flex"
          }`}
        >
          {/* Tab Selector Header */}
          <div className="flex border-b border-border bg-muted/30 flex-shrink-0 h-9">
            <button
              onClick={() => setActiveTab("chat")}
              className={`flex-1 text-[11px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors border-b-2 ${
                activeTab === "chat"
                  ? "border-red-600 text-red-600 bg-background"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Chat ({messages.length})</span>
            </button>
            <button
              onClick={() => setActiveTab("participants")}
              className={`flex-1 text-[11px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors border-b-2 ${
                activeTab === "participants"
                  ? "border-red-600 text-red-600 bg-background"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>People ({activeParticipants.length})</span>
            </button>
          </div>

          {/* Chat Tab Panel: Independently scrollable messages, input permanently anchored */}
          {activeTab === "chat" && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {/* Message List */}
              <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2">
                {messages.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground text-xs space-y-1">
                    <MessageSquare className="w-7 h-7 mx-auto stroke-1 opacity-50" />
                    <p>No messages yet.</p>
                    <p className="text-[10px]">Say hello to the party!</p>
                  </div>
                ) : (
                  messages.map((m, idx) => {
                    const isMe = m.sender === user?._id;
                    if (m.type === "system") {
                      return (
                        <div
                          key={m._id || idx}
                          className="text-center my-1"
                        >
                          <span className="text-[9px] font-semibold text-muted-foreground bg-muted/60 px-2 py-0.5 rounded-full border border-border/50">
                            {m.message}
                          </span>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={m._id || idx}
                        className={`flex gap-1.5 ${
                          isMe ? "flex-row-reverse" : "flex-row"
                        }`}
                      >
                        <Avatar className="w-6 h-6 flex-shrink-0 mt-0.5">
                          <AvatarImage src={m.senderImage} />
                          <AvatarFallback>
                            {m.senderName?.[0]?.toUpperCase() || "U"}
                          </AvatarFallback>
                        </Avatar>
                        <div
                          className={`max-w-[82%] rounded-xl p-2 text-xs shadow-sm ${
                            isMe
                              ? "bg-red-600 text-white rounded-tr-none"
                              : "bg-muted text-foreground rounded-tl-none border border-border"
                          }`}
                        >
                          {!isMe && (
                            <p className="font-bold text-[9px] text-muted-foreground mb-0.5">
                              {m.senderName}
                            </p>
                          )}
                          <p className="break-words leading-relaxed text-[11px]">
                            {m.message}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={chatBottomRef} />
              </div>

              {/* Chat Input Bar - permanently pinned at bottom, zero page scrolling required */}
              <form
                onSubmit={handleSendMessage}
                className="p-2 border-t border-border bg-card flex items-center gap-1.5 flex-shrink-0"
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Send a message..."
                  maxLength={1000}
                  className="flex-1 bg-background text-foreground text-xs px-3 py-1.5 rounded-full border border-input focus:outline-none focus:ring-1 focus:ring-red-500"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={!chatInput.trim()}
                  className="rounded-full w-8 h-8 p-0 bg-red-600 hover:bg-red-700 text-white flex-shrink-0 flex items-center justify-center shadow-sm"
                >
                  <Send className="w-3.5 h-3.5 ml-0.5" />
                </Button>
              </form>
            </div>
          )}

          {/* Participants Tab Panel */}
          {activeTab === "participants" && (
            <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5">
              {/* Invite Box */}
              <div className="bg-muted/50 border border-border rounded-lg p-2.5 space-y-1.5">
                <span className="text-[9px] uppercase font-bold text-muted-foreground tracking-wider">
                  Invite Code
                </span>
                <div className="flex items-center justify-between text-xs font-mono font-bold bg-background px-2.5 py-1.5 rounded border border-border">
                  <span>{party.inviteCode}</span>
                  <button
                    onClick={copyInviteCode}
                    className="text-red-500 hover:text-red-600 font-sans text-xs flex items-center gap-1 font-semibold"
                  >
                    {copiedCode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedCode ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>

              {/* Active Participants List */}
              <div className="space-y-1.5">
                <span className="text-[9px] uppercase font-bold text-muted-foreground tracking-wider">
                  In Party ({activeParticipants.length})
                </span>

                {activeParticipants.map((p) => {
                  const isMe = p.user?.toString() === user?._id?.toString();
                  const participantIsHost =
                    p.role === "host" ||
                    p.user?.toString() === party.host?._id?.toString() ||
                    (isMe && isHost);
                  const participantHandRaised =
                    isMe
                      ? isHandRaised
                      : (raisedHands.has(p.user?.toString()) || !!p.handRaised);

                  return (
                    <div
                      key={`list-${p.user}`}
                      className="flex items-center justify-between p-1.5 rounded-lg bg-background border border-border"
                    >
                      <div className="flex items-center gap-2">
                        <Avatar className="w-7 h-7">
                          <AvatarImage src={p.image} />
                          <AvatarFallback>
                            {(p.name || "P")[0]?.toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                        <div>
                          <div className="flex items-center gap-1">
                            <span className="text-xs font-semibold">
                              {p.name} {isMe ? "(You)" : ""}
                            </span>
                            {participantIsHost && (
                              <Crown className="w-3 h-3 text-amber-500" />
                            )}
                            {participantHandRaised && (
                              <span className="text-xs">✋</span>
                            )}
                          </div>
                          <span className="text-[9px] text-muted-foreground">
                            {participantIsHost ? "Party Host" : "Participant"}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {isHost && !isMe && (
                          <button
                            onClick={() => handleKickParticipant(p.user, p.socketId)}
                            aria-label={`Remove ${p.name}`}
                            className="p-1 text-red-500 hover:bg-red-500/10 rounded"
                            title="Remove from party"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                        <span className="text-[9px] font-bold text-green-500 bg-green-500/10 px-1.5 py-0.2 rounded-full">
                          Online
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Floating Bottom Media Bar (Mute, Camera, Raise Hand, Screen Share, Record, Leave) */}
      <footer className="fixed bottom-0 inset-x-0 bg-card/95 backdrop-blur-xl border-t border-border p-1.5 sm:p-2.5 z-50 flex items-center justify-center gap-1.5 sm:gap-3.5 shadow-2xl">
        {/* Mic Toggle */}
        <Button
          onClick={toggleAudio}
          variant={audioEnabled ? "outline" : "destructive"}
          size="sm"
          className="rounded-full w-9 h-9 sm:w-11 sm:h-11 p-0 shadow-md transition-transform hover:scale-105"
          title={audioEnabled ? "Mute Microphone" : "Unmute Microphone"}
        >
          {audioEnabled ? <Mic className="w-4 h-4 sm:w-5 sm:h-5" /> : <MicOff className="w-4 h-4 sm:w-5 sm:h-5" />}
        </Button>

        {/* Camera Toggle */}
        <Button
          onClick={toggleVideo}
          variant={videoEnabled ? "outline" : "destructive"}
          size="sm"
          className="rounded-full w-9 h-9 sm:w-11 sm:h-11 p-0 shadow-md transition-transform hover:scale-105"
          title={videoEnabled ? "Turn Off Camera" : "Turn On Camera"}
        >
          {videoEnabled ? (
            <VideoIcon className="w-4 h-4 sm:w-5 sm:h-5" />
          ) : (
            <VideoOff className="w-4 h-4 sm:w-5 sm:h-5" />
          )}
        </Button>

        {/* Raise Hand Toggle */}
        <Button
          onClick={toggleRaiseHand}
          variant={isHandRaised ? "default" : "outline"}
          size="sm"
          className={`rounded-full px-2.5 sm:px-4 h-9 sm:h-11 gap-1 sm:gap-2 shadow-md transition-transform hover:scale-105 ${
            isHandRaised
              ? "bg-amber-500 hover:bg-amber-600 text-black font-bold ring-2 ring-amber-400 shadow-amber-500/30"
              : "border-border text-foreground hover:bg-muted"
          }`}
          title={isHandRaised ? "Lower Hand" : "Raise Hand"}
        >
          <Hand className={`w-4 h-4 sm:w-5 sm:h-5 ${isHandRaised ? "text-black fill-black" : "text-amber-500"}`} />
          <span className="text-[11px] sm:text-xs font-bold hidden sm:inline">
            {isHandRaised ? "Lower Hand" : "Raise Hand"}
          </span>
        </Button>

        {/* Screen Share Toggle */}
        <Button
          onClick={toggleScreenShare}
          variant={isScreenSharing ? "default" : "outline"}
          size="sm"
          className={`rounded-full w-9 h-9 sm:w-11 sm:h-11 p-0 shadow-md transition-transform hover:scale-105 ${
            isScreenSharing ? "bg-red-600 hover:bg-red-700 text-white" : ""
          }`}
          title={isScreenSharing ? "Stop Sharing Screen" : "Share Screen"}
        >
          {isScreenSharing ? (
            <MonitorOff className="w-4 h-4 sm:w-5 sm:h-5" />
          ) : (
            <Monitor className="w-4 h-4 sm:w-5 sm:h-5" />
          )}
        </Button>

        {/* Host Recording Toggle */}
        {isHost && (
          <Button
            onClick={toggleRecording}
            variant={isRecording ? "destructive" : "outline"}
            size="sm"
            className={`rounded-full px-2.5 sm:px-4 h-9 sm:h-11 gap-1 sm:gap-2 shadow-md transition-transform hover:scale-105 ${
              isRecording ? "animate-pulse" : ""
            }`}
            title={
              isRecording
                ? "Stop Recording and Download"
                : "Record Session (Host Only)"
            }
          >
            <CircleDot className={`w-4 h-4 sm:w-5 sm:h-5 ${isRecording ? "text-white" : "text-red-500"}`} />
            <span className="text-[11px] sm:text-xs font-bold hidden sm:inline">
              {isRecording ? "Recording..." : "Record"}
            </span>
          </Button>
        )}

        {/* Leave Session */}
        <Button
          onClick={isHost ? handleEndParty : handleLeaveParty}
          variant="destructive"
          size="sm"
          className="rounded-full px-3 sm:px-5 h-9 sm:h-11 gap-1.5 sm:gap-2 bg-red-600 hover:bg-red-700 shadow-md transition-transform hover:scale-105 font-semibold text-xs"
        >
          <PhoneOff className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          <span>{isHost ? "End Party" : "Leave"}</span>
        </Button>
      </footer>
    </div>
  );
}
