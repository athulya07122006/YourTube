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
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useUser } from "@/lib/AuthContext";
import axiosInstance from "@/lib/axiosinstance";
import { getVideoUrl } from "@/lib/videoUrl";
import { formatVideoTime } from "@/components/Videopplayer";
import { toast } from "sonner";

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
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

  // WebRTC Mesh Peers
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const [remotePeers, setRemotePeers] = useState<
    Array<{
      socketId: string;
      userId: string;
      name: string;
      image?: string;
      stream?: MediaStream;
      audioEnabled?: boolean;
      videoEnabled?: boolean;
    }>
  >([]);

  // Socket instance
  const socketRef = useRef<Socket | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const isHost =
    party && user?._id && party.host?._id?.toString() === user._id.toString();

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

  // WebRTC Helper: Create Peer Connection for a remote socket
  const createPeerConnection = useCallback(
    (remoteSocketId: string, remoteUser: any) => {
      const pc = new RTCPeerConnection(ICE_SERVERS);
      peerConnectionsRef.current.set(remoteSocketId, pc);

      // Add local tracks to peer connection
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localStreamRef.current!);
        });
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

      // Handle Incoming Remote Stream
      pc.ontrack = (event) => {
        const remoteStream = event.streams[0];
        setRemotePeers((prev) => {
          const exists = prev.find((p) => p.socketId === remoteSocketId);
          if (exists) {
            return prev.map((p) =>
              p.socketId === remoteSocketId ? { ...p, stream: remoteStream } : p
            );
          } else {
            return [
              ...prev,
              {
                socketId: remoteSocketId,
                userId: remoteUser?._id,
                name: remoteUser?.name || "Participant",
                image: remoteUser?.image,
                stream: remoteStream,
                audioEnabled: true,
                videoEnabled: true,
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
          peerConnectionsRef.current.delete(remoteSocketId);
        }
      };

      return pc;
    },
    []
  );

  // 4. Initialize Socket.IO connection & signaling
  useEffect(() => {
    if (!partyId || !user?._id) return;

    const backendUrl =
      process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";

    const token =
      (typeof window !== "undefined" && localStorage.getItem("yourtube_token")) ||
      "test-token-" + (user.email || "guest@yourtube.com");

    const socket = io(backendUrl, {
      auth: { token },
      transports: ["websocket", "polling"],
    });

    socketRef.current = socket;

    socket.on("connect", () => {
      console.log("[Socket.IO] Connected to watch party server:", socket.id);
      socket.emit("party:join", { partyId });
    });

    // Initial state sent from server when joining
    socket.on("party:init-state", async (data) => {
      if (data?.party) setParty(data.party);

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
        if (exists) return prev;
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
            },
          ],
        };
      });
    });

    // Participant left the room
    socket.on("party:participant-left", ({ socketId, name, reason }) => {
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
        setRemotePeers((prev) => prev.filter((p) => p.socketId !== socketId));
      }
    });

    // WebRTC: Receive Offer
    socket.on("webrtc:offer", async ({ senderSocketId, senderUser, offer }) => {
      try {
        const pc = createPeerConnection(senderSocketId, senderUser);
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
    socket.on("party:screen-share-started", ({ userName }) => {
      toast.info(`${userName} started sharing their screen.`);
      setScreenSharerName(userName);
    });

    socket.on("party:screen-share-stopped", () => {
      toast.info("Screen sharing ended.");
      setRemoteScreenStream(null);
      setScreenSharerName(null);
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

    return () => {
      socket.disconnect();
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
    if (isScreenSharing) {
      // Stop screen share
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
      }
      setIsScreenSharing(false);
      socketRef.current?.emit("party:screen-share-stop", { partyId });
    } else {
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });

        screenStreamRef.current = stream;
        if (screenVideoRef.current) {
          screenVideoRef.current.srcObject = stream;
        }
        setIsScreenSharing(true);
        socketRef.current?.emit("party:screen-share-start", { partyId });

        // Handle native browser "Stop Sharing" button
        stream.getVideoTracks()[0].onended = () => {
          setIsScreenSharing(false);
          screenStreamRef.current = null;
          socketRef.current?.emit("party:screen-share-stop", { partyId });
        };
      } catch (err) {
        console.warn("[WatchParty] Screen share canceled or failed:", err);
      }
    }
  };

  // Client-Side Session Recording (Host Only)
  const toggleRecording = () => {
    if (!isHost) return;

    if (isRecording) {
      // Stop recording
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
      setIsRecording(false);
      socketRef.current?.emit("party:recording-stop", { partyId });
      toast.success("Recording saved and download initiated!");
    } else {
      // Start recording local composite / stream
      try {
        const streamToRecord =
          screenStreamRef.current || localStreamRef.current;

        if (!streamToRecord) {
          toast.error("No active video or screen stream available to record.");
          return;
        }

        recordedChunksRef.current = [];
        const recorder = new MediaRecorder(streamToRecord, {
          mimeType: MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
            ? "video/webm;codecs=vp9"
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
          a.download = `YourTube_WatchParty_${partyId}_${Date.now()}.webm`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        };

        recorder.start(1000); // 1-second chunks
        mediaRecorderRef.current = recorder;
        setIsRecording(true);
        socketRef.current?.emit("party:recording-start", { partyId });
      } catch (err: any) {
        console.error("Recording error:", err);
        toast.error("Failed to start session recording.");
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

  if (error || !party) {
    return (
      <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-4">
        <div className="max-w-md w-full text-center space-y-4 bg-card border border-border p-8 rounded-2xl shadow-xl">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto" />
          <h2 className="text-xl font-bold">Watch Party Unavailable</h2>
          <p className="text-sm text-muted-foreground">
            {error || "This party has ended or does not exist."}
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
      <header className="border-b border-border bg-card/60 backdrop-blur-md px-4 py-2.5 flex items-center justify-between sticky top-0 z-40">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-red-600 to-rose-600 text-white flex items-center justify-center shadow-md shadow-red-600/20 font-bold">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-bold text-sm sm:text-base line-clamp-1">
                {party.title || targetVideo?.videotitle || "Watch Party"}
              </h1>
              {isHost && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-500 border border-amber-500/30 flex items-center gap-1">
                  <Crown className="w-3 h-3" /> Host
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Hosted by{" "}
              <strong className="text-foreground">
                {party.host?.name || party.host?.channelname || "Host"}
              </strong>{" "}
              • Video: {targetVideo?.videotitle}
            </p>
          </div>
        </div>

        {/* Action Controls & Invite Sharing */}
        <div className="flex items-center gap-2">
          {/* Invite Code Pill */}
          <div className="hidden sm:flex items-center gap-1.5 px-3 py-1 bg-muted rounded-full border border-border text-xs font-mono font-semibold">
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
            className="text-xs rounded-full gap-1.5 border-border"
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
              className="text-xs rounded-full bg-red-600 hover:bg-red-700 text-white font-medium gap-1"
            >
              <PhoneOff className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">End Party</span>
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={handleLeaveParty}
              className="text-xs rounded-full hover:bg-red-50 hover:text-red-600 hover:border-red-200 gap-1"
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

      {/* Main Party Room Grid */}
      <div className="flex-1 max-w-[1700px] w-full mx-auto p-3 sm:p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 pb-24">
        {/* Left Column (Shared Synchronized Video & Participant Video Call Tiles) */}
        <div className="lg:col-span-8 xl:col-span-9 flex flex-col gap-4">
          {/* Synchronized HTML5 Video Player Container */}
          <div className="relative aspect-video bg-black rounded-2xl overflow-hidden shadow-2xl border border-border group select-none">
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
            <div className="absolute top-3 left-3 z-20 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/70 backdrop-blur-md text-white text-xs font-semibold border border-white/10 pointer-events-none">
              <div className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
              <span className="text-[11px] font-bold tracking-wide">
                SYNCED PLAYBACK
              </span>
            </div>

            {/* Custom Control Overlay */}
            <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/95 via-black/70 to-transparent pt-8 pb-3 px-4 z-20 transition-opacity duration-200">
              {/* Timeline scrubber */}
              <div
                className="relative w-full h-2 flex items-center cursor-pointer group/timeline py-2"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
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
              <div className="flex items-center justify-between text-white text-xs mt-1">
                <div className="flex items-center gap-2">
                  <button
                    onClick={togglePlay}
                    aria-label={isPlaying ? "Pause" : "Play"}
                    className="p-1.5 rounded-full hover:bg-white/20 transition-colors"
                  >
                    {isPlaying ? (
                      <Pause className="w-5 h-5 fill-white" />
                    ) : (
                      <Play className="w-5 h-5 fill-white ml-0.5" />
                    )}
                  </button>

                  <button
                    onClick={() => handleLocalSeek(Math.max(0, currentTime - 10))}
                    aria-label="Rewind 10s"
                    className="p-1.5 rounded-full hover:bg-white/20 transition-colors relative"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span className="text-[8px] absolute inset-0 flex items-center justify-center font-bold">
                      10
                    </span>
                  </button>

                  <button
                    onClick={() =>
                      handleLocalSeek(Math.min(duration || 0, currentTime + 10))
                    }
                    aria-label="Forward 10s"
                    className="p-1.5 rounded-full hover:bg-white/20 transition-colors relative"
                  >
                    <RotateCw className="w-4 h-4" />
                    <span className="text-[8px] absolute inset-0 flex items-center justify-center font-bold">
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
                    className="p-1.5 rounded-full hover:bg-white/20 transition-colors"
                  >
                    {isMuted ? (
                      <VolumeX className="w-4 h-4 text-red-500" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>

                  {/* Time display */}
                  <span className="font-mono text-[11px] text-gray-300 ml-1">
                    {formatVideoTime(currentTime)} / {formatVideoTime(duration)}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-gray-400 hidden sm:inline">
                    {isHost ? "Host controls synchronized for all" : "Synced with Host"}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Screen Sharing Stream (Displayed prominently when active) */}
          {isScreenSharing && (
            <div className="relative aspect-video bg-black rounded-2xl overflow-hidden border-2 border-red-500 shadow-xl">
              <video
                ref={screenVideoRef}
                autoPlay
                playsInline
                className="w-full h-full object-contain"
              />
              <div className="absolute top-3 left-3 bg-red-600 text-white text-xs font-bold px-3 py-1 rounded-full flex items-center gap-1.5 shadow">
                <Monitor className="w-3.5 h-3.5" />
                <span>You are sharing your screen</span>
              </div>
            </div>
          )}

          {/* WebRTC Video Call Grid (Mesh Architecture) */}
          <div className="bg-card border border-border rounded-2xl p-3 shadow-md">
            <div className="flex items-center justify-between mb-2 px-1">
              <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5" />
                Live Video Call ({remotePeers.length + 1} participant
                {remotePeers.length + 1 === 1 ? "" : "s"})
              </h2>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
              {/* Local User Camera Tile */}
              <div className="relative aspect-video bg-neutral-900 rounded-xl overflow-hidden border border-border flex items-center justify-center shadow-inner group">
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
                    <Avatar className="w-12 h-12 border-2 border-border">
                      <AvatarImage src={user?.image} />
                      <AvatarFallback>
                        {user?.name?.[0]?.toUpperCase() || "U"}
                      </AvatarFallback>
                    </Avatar>
                    <span className="text-[11px] font-medium text-gray-300">
                      Camera Off
                    </span>
                  </div>
                )}

                {/* Local user badge */}
                <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between text-white text-[11px] font-medium bg-black/60 backdrop-blur-md px-2 py-0.5 rounded-md pointer-events-none">
                  <span className="truncate">You {isHost ? "(Host)" : ""}</span>
                  <div className="flex items-center gap-1">
                    {!audioEnabled && (
                      <MicOff className="w-3 h-3 text-red-500" />
                    )}
                    {!videoEnabled && (
                      <VideoOff className="w-3 h-3 text-red-500" />
                    )}
                  </div>
                </div>
              </div>

              {/* Remote Participants' Camera Tiles */}
              {remotePeers.map((peer) => (
                <div
                  key={peer.socketId}
                  className="relative aspect-video bg-neutral-900 rounded-xl overflow-hidden border border-border flex items-center justify-center shadow-inner group"
                >
                  {peer.stream && peer.videoEnabled !== false ? (
                    <video
                      autoPlay
                      playsInline
                      ref={(el) => {
                        if (el && peer.stream && el.srcObject !== peer.stream) {
                          el.srcObject = peer.stream;
                        }
                      }}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center space-y-1">
                      <Avatar className="w-12 h-12 border-2 border-border">
                        <AvatarImage src={peer.image} />
                        <AvatarFallback>
                          {peer.name?.[0]?.toUpperCase() || "P"}
                        </AvatarFallback>
                      </Avatar>
                      <span className="text-[11px] font-medium text-gray-400">
                        {peer.name}
                      </span>
                    </div>
                  )}

                  {/* Remote user badge */}
                  <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between text-white text-[11px] font-medium bg-black/60 backdrop-blur-md px-2 py-0.5 rounded-md pointer-events-none">
                    <span className="truncate">{peer.name}</span>
                    <div className="flex items-center gap-1">
                      {peer.audioEnabled === false && (
                        <MicOff className="w-3 h-3 text-red-500" />
                      )}
                      {peer.videoEnabled === false && (
                        <VideoOff className="w-3 h-3 text-red-500" />
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Column (Tabs: Live Chat and Participants Management) */}
        <div className="lg:col-span-4 xl:col-span-3 bg-card border border-border rounded-2xl flex flex-col h-[700px] shadow-lg overflow-hidden">
          {/* Tab Selector Header */}
          <div className="flex border-b border-border bg-muted/30">
            <button
              onClick={() => setActiveTab("chat")}
              className={`flex-1 py-3 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors border-b-2 ${
                activeTab === "chat"
                  ? "border-red-600 text-red-600 bg-background"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              Chat ({messages.length})
            </button>
            <button
              onClick={() => setActiveTab("participants")}
              className={`flex-1 py-3 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors border-b-2 ${
                activeTab === "participants"
                  ? "border-red-600 text-red-600 bg-background"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              <Users className="w-4 h-4" />
              People ({remotePeers.length + 1})
            </button>
          </div>

          {/* Chat Tab Panel */}
          {activeTab === "chat" && (
            <div className="flex-1 flex flex-col overflow-hidden">
              {/* Message List */}
              <div className="flex-1 overflow-y-auto p-3 space-y-3">
                {messages.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground text-xs space-y-1">
                    <MessageSquare className="w-8 h-8 mx-auto stroke-1 opacity-50" />
                    <p>No messages yet.</p>
                    <p className="text-[11px]">Say hello to the party!</p>
                  </div>
                ) : (
                  messages.map((m, idx) => {
                    const isMe = m.sender === user?._id;
                    if (m.type === "system") {
                      return (
                        <div
                          key={m._id || idx}
                          className="text-center my-2"
                        >
                          <span className="text-[10px] font-semibold text-muted-foreground bg-muted/60 px-2.5 py-1 rounded-full border border-border/50">
                            {m.message}
                          </span>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={m._id || idx}
                        className={`flex gap-2 ${
                          isMe ? "flex-row-reverse" : "flex-row"
                        }`}
                      >
                        <Avatar className="w-7 h-7 flex-shrink-0 mt-0.5">
                          <AvatarImage src={m.senderImage} />
                          <AvatarFallback>
                            {m.senderName?.[0]?.toUpperCase() || "U"}
                          </AvatarFallback>
                        </Avatar>
                        <div
                          className={`max-w-[78%] rounded-2xl p-2.5 text-xs shadow-sm ${
                            isMe
                              ? "bg-red-600 text-white rounded-tr-none"
                              : "bg-muted text-foreground rounded-tl-none border border-border"
                          }`}
                        >
                          {!isMe && (
                            <p className="font-bold text-[10px] text-muted-foreground mb-0.5">
                              {m.senderName}
                            </p>
                          )}
                          <p className="break-words leading-relaxed">
                            {m.message}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={chatBottomRef} />
              </div>

              {/* Chat Input Bar */}
              <form
                onSubmit={handleSendMessage}
                className="p-2.5 border-t border-border bg-card/60 flex items-center gap-2"
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Send a message..."
                  maxLength={1000}
                  className="flex-1 bg-background text-foreground text-xs px-3.5 py-2.5 rounded-full border border-input focus:outline-none focus:ring-1 focus:ring-red-500"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={!chatInput.trim()}
                  className="rounded-full w-9 h-9 p-0 bg-red-600 hover:bg-red-700 text-white flex-shrink-0"
                >
                  <Send className="w-4 h-4 ml-0.5" />
                </Button>
              </form>
            </div>
          )}

          {/* Participants Tab Panel */}
          {activeTab === "participants" && (
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Invite Box */}
              <div className="bg-muted/50 border border-border rounded-xl p-3 space-y-2">
                <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">
                  Invite Link & Code
                </span>
                <div className="flex items-center justify-between text-xs font-mono font-bold bg-background px-3 py-2 rounded-lg border border-border">
                  <span>{party.inviteCode}</span>
                  <button
                    onClick={copyInviteCode}
                    className="text-red-500 hover:text-red-600 font-sans text-xs flex items-center gap-1 font-semibold"
                  >
                    {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedCode ? "Copied" : "Copy Code"}
                  </button>
                </div>
              </div>

              {/* Participant List */}
              <div className="space-y-2">
                <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">
                  In This Watch Party
                </span>

                {/* Host Item */}
                <div className="flex items-center justify-between p-2 rounded-xl bg-background border border-border">
                  <div className="flex items-center gap-2.5">
                    <Avatar className="w-8 h-8">
                      <AvatarImage src={party.host?.image} />
                      <AvatarFallback>
                        {party.host?.name?.[0]?.toUpperCase() || "H"}
                      </AvatarFallback>
                    </Avatar>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold">
                          {party.host?.name || "Host"}
                        </span>
                        <Crown className="w-3.5 h-3.5 text-amber-500" />
                      </div>
                      <span className="text-[10px] text-muted-foreground">
                        Party Host
                      </span>
                    </div>
                  </div>
                  <span className="text-[10px] font-bold text-green-500 bg-green-500/10 px-2 py-0.5 rounded-full">
                    Online
                  </span>
                </div>

                {/* Other Remote Peers */}
                {remotePeers.map((peer) => (
                  <div
                    key={peer.socketId}
                    className="flex items-center justify-between p-2 rounded-xl bg-background border border-border"
                  >
                    <div className="flex items-center gap-2.5">
                      <Avatar className="w-8 h-8">
                        <AvatarImage src={peer.image} />
                        <AvatarFallback>
                          {peer.name?.[0]?.toUpperCase() || "P"}
                        </AvatarFallback>
                      </Avatar>
                      <div>
                        <span className="text-xs font-semibold block">
                          {peer.name}
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          Participant
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {isHost && (
                        <button
                          onClick={() =>
                            handleKickParticipant(peer.userId, peer.socketId)
                          }
                          aria-label={`Remove ${peer.name}`}
                          className="p-1 text-red-500 hover:bg-red-500/10 rounded"
                          title="Remove from party"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <span className="text-[10px] font-bold text-green-500 bg-green-500/10 px-2 py-0.5 rounded-full">
                        Connected
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Floating Bottom Media Bar (Mute, Camera, Screen Share, Record, Leave) */}
      <footer className="fixed bottom-0 inset-x-0 bg-card/90 backdrop-blur-xl border-t border-border p-3 z-50 flex items-center justify-center gap-3 sm:gap-4 shadow-2xl">
        {/* Mic Toggle */}
        <Button
          onClick={toggleAudio}
          variant={audioEnabled ? "outline" : "destructive"}
          size="sm"
          className="rounded-full w-11 h-11 p-0 shadow-md transition-transform hover:scale-105"
          title={audioEnabled ? "Mute Microphone" : "Unmute Microphone"}
        >
          {audioEnabled ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
        </Button>

        {/* Camera Toggle */}
        <Button
          onClick={toggleVideo}
          variant={videoEnabled ? "outline" : "destructive"}
          size="sm"
          className="rounded-full w-11 h-11 p-0 shadow-md transition-transform hover:scale-105"
          title={videoEnabled ? "Turn Off Camera" : "Turn On Camera"}
        >
          {videoEnabled ? (
            <VideoIcon className="w-5 h-5" />
          ) : (
            <VideoOff className="w-5 h-5" />
          )}
        </Button>

        {/* Screen Share Toggle */}
        <Button
          onClick={toggleScreenShare}
          variant={isScreenSharing ? "default" : "outline"}
          size="sm"
          className={`rounded-full w-11 h-11 p-0 shadow-md transition-transform hover:scale-105 ${
            isScreenSharing ? "bg-red-600 hover:bg-red-700 text-white" : ""
          }`}
          title={isScreenSharing ? "Stop Sharing Screen" : "Share Screen"}
        >
          {isScreenSharing ? (
            <MonitorOff className="w-5 h-5" />
          ) : (
            <Monitor className="w-5 h-5" />
          )}
        </Button>

        {/* Host Recording Toggle */}
        {isHost && (
          <Button
            onClick={toggleRecording}
            variant={isRecording ? "destructive" : "outline"}
            size="sm"
            className={`rounded-full px-4 h-11 gap-2 shadow-md transition-transform hover:scale-105 ${
              isRecording ? "animate-pulse" : ""
            }`}
            title={
              isRecording
                ? "Stop Recording and Download"
                : "Record Session (Host Only)"
            }
          >
            <CircleDot className={`w-5 h-5 ${isRecording ? "text-white" : "text-red-500"}`} />
            <span className="text-xs font-bold hidden sm:inline">
              {isRecording ? "Recording..." : "Record"}
            </span>
          </Button>
        )}

        {/* Leave Session */}
        <Button
          onClick={isHost ? handleEndParty : handleLeaveParty}
          variant="destructive"
          size="sm"
          className="rounded-full px-5 h-11 gap-2 bg-red-600 hover:bg-red-700 shadow-md transition-transform hover:scale-105 font-semibold text-xs"
        >
          <PhoneOff className="w-4 h-4" />
          <span>{isHost ? "End Party" : "Leave"}</span>
        </Button>
      </footer>
    </div>
  );
}
