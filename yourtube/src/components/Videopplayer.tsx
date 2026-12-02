"use client";

import React, {
  useRef,
  useState,
  useEffect,
  useCallback,
  useTransition,
} from "react";
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  SkipForward,
  Volume2,
  Volume1,
  VolumeX,
  Maximize,
  Minimize,
  RefreshCw,
  AlertCircle,
  Loader2,
  Lock,
  Sparkles,
  ArrowRight,
  Check,
  ExternalLink,
  Gauge,
} from "lucide-react";
import { getVideoUrl, getVideoThumbnailUrl } from "@/lib/videoUrl";
import axiosInstance from "@/lib/axiosinstance";
import { Button } from "./ui/button";
import Link from "next/link";

interface AdPayload {
  id: string;
  type: "pre-roll" | "mid-roll";
  title: string;
  advertiser: string;
  duration: number;
  videoUrl: string;
  clickThroughUrl?: string;
  callToAction?: string;
  skipOffset: number;
  sponsorBadge?: string;
}

interface AdDecisionResponse {
  success: boolean;
  plan: string;
  adFree: boolean;
  shouldShowAds: boolean;
  preRoll?: AdPayload | null;
  midRoll?: AdPayload | null;
  config?: {
    skipOffsetSeconds: number;
    minVideoDurationForMidRoll: number;
    midRollTriggerPercent: number;
  };
}

interface VideoPlayerProps {
  video: {
    _id: string;
    videotitle: string;
    filepath: string;
    filetype?: string;
    isPremium?: boolean;
    views?: number;
    videochanel?: string;
  };
  nextVideo?: {
    _id: string;
    videotitle: string;
    filepath?: string;
    videochanel?: string;
  } | null;
  onNextVideo?: () => void;
}

/**
 * Formats seconds into MM:SS or HH:MM:SS
 */
export function formatVideoTime(seconds: number): string {
  if (isNaN(seconds) || seconds < 0 || !isFinite(seconds)) return "0:00";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  }
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export const PLAYBACK_SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEED_OPTIONS)[number];

export default function VideoPlayer({
  video,
  nextVideo,
  onNextVideo,
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const hideControlsTimerRef = useRef<NodeJS.Timeout | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number }>({
    time: 0,
    x: 0,
    y: 0,
  });
  const tapTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Playback & State Management
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedProgress, setBufferedProgress] = useState(0);
  const [volume, setVolume] = useState(1);
  const [prevVolume, setPrevVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isControlsVisible, setIsControlsVisible] = useState(true);
  const [isSeeking, setIsSeeking] = useState(false);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPosition, setHoverPosition] = useState<number | null>(null);
  const [autoplay, setAutoplay] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [retryKey, setRetryKey] = useState(0);

  // Playback Speed State
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [isSpeedMenuOpen, setIsSpeedMenuOpen] = useState(false);
  const speedMenuRef = useRef<HTMLDivElement>(null);

  // Gesture and Central HUD Animations
  const [gestureIndicator, setGestureIndicator] = useState<{
    type: "forward" | "backward" | "play" | "pause";
    text?: string;
    id: number;
  } | null>(null);

  // Autoplay countdown overlay
  const [upNextCountdown, setUpNextCountdown] = useState<number | null>(null);

  // Premium Limit Accounting
  const [isLimitReached, setIsLimitReached] = useState(false);
  const [limitData, setLimitData] = useState<{
    limitMinutes: number;
    plan: string;
    watchedSeconds: number;
  } | null>(null);

  // Advertisement Engine State (Plan-Based Control)
  const [isAdPlaying, setIsAdPlaying] = useState(false);
  const [currentAd, setCurrentAd] = useState<AdPayload | null>(null);
  const [pendingMidRoll, setPendingMidRoll] = useState<AdPayload | null>(null);
  const [midRollTriggered, setMidRollTriggered] = useState(false);
  const [adCurrentTime, setAdCurrentTime] = useState(0);
  const [adDuration, setAdDuration] = useState(15);
  const [canSkipAd, setCanSkipAd] = useState(false);
  const [skipCountdown, setSkipCountdown] = useState(5);
  const [isAdMuted, setIsAdMuted] = useState(false);
  const [adDecisionLoaded, setAdDecisionLoaded] = useState(false);
  const [userEffectivePlan, setUserEffectivePlan] = useState<string>("free");
  const [isAdFreePlan, setIsAdFreePlan] = useState(false);

  const adVideoRef = useRef<HTMLVideoElement>(null);
  const preRollStartedRef = useRef(false);

  const videoSrc = getVideoUrl(video?.filepath);

  // Trigger transient center or corner gesture animations
  const triggerGesture = useCallback(
    (type: "forward" | "backward" | "play" | "pause", text?: string) => {
      setGestureIndicator({
        type,
        text,
        id: Date.now(),
      });
      setTimeout(() => {
        setGestureIndicator((prev) => (prev?.text === text ? null : prev));
      }, 750);
    },
    []
  );

  // Initialize stored volume & autoplay preferences
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const savedVolume = localStorage.getItem("yourtube_player_volume");
      const savedMuted = localStorage.getItem("yourtube_player_muted");
      const savedAutoplay = localStorage.getItem("yourtube_player_autoplay");

      if (savedVolume !== null) {
        const v = parseFloat(savedVolume);
        if (!isNaN(v) && v >= 0 && v <= 1) {
          setVolume(v);
          setPrevVolume(v > 0 ? v : 1);
        }
      }
      if (savedMuted === "true") {
        setIsMuted(true);
      }
      if (savedAutoplay !== null) {
        setAutoplay(savedAutoplay === "true");
      }
    } catch {}
  }, []);

  // Sync volume with video element
  useEffect(() => {
    if (!videoRef.current) return;
    videoRef.current.volume = volume;
    videoRef.current.muted = isMuted;
  }, [volume, isMuted]);

  // Sync playback speed with video element
  useEffect(() => {
    if (!videoRef.current) return;
    videoRef.current.playbackRate = playbackSpeed;
  }, [playbackSpeed]);

  // Close speed menu on outside click or Escape key
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        speedMenuRef.current &&
        !speedMenuRef.current.contains(e.target as Node)
      ) {
        setIsSpeedMenuOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isSpeedMenuOpen) {
        setIsSpeedMenuOpen(false);
      }
    };

    if (isSpeedMenuOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      window.addEventListener("keydown", handleKeyDown);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isSpeedMenuOpen]);

  const handleSpeedSelect = (speed: number) => {
    setPlaybackSpeed(speed);
    if (videoRef.current) {
      videoRef.current.playbackRate = speed;
    }
    setIsSpeedMenuOpen(false);
    triggerGesture("forward", `${speed}x Speed`);
  };

  // Reset state when video changes
  useEffect(() => {
    setIsLoading(true);
    setIsBuffering(false);
    setHasError(false);
    setErrorMessage("");
    setCurrentTime(0);
    setDuration(0);
    setBufferedProgress(0);
    setIsLimitReached(false);
    setLimitData(null);
    setUpNextCountdown(null);

    // Advertisement state reset
    setIsAdPlaying(false);
    setCurrentAd(null);
    setPendingMidRoll(null);
    setMidRollTriggered(false);
    setAdCurrentTime(0);
    setAdDuration(15);
    setCanSkipAd(false);
    setSkipCountdown(5);
    setAdDecisionLoaded(false);
    preRollStartedRef.current = false;
  }, [video?._id, retryKey]);

  // Fetch authoritative ad decision from backend based on video and active subscription
  useEffect(() => {
    if (!video?._id) return;

    let isMounted = true;
    const fetchAdDecision = async () => {
      try {
        const res = await axiosInstance.get(`/video/${video._id}/ad-decision`);
        if (!isMounted) return;

        const data: AdDecisionResponse = res.data;
        setAdDecisionLoaded(true);
        setUserEffectivePlan(data.plan || "free");
        setIsAdFreePlan(!!data.adFree);

        if (data.shouldShowAds && data.preRoll && !preRollStartedRef.current) {
          preRollStartedRef.current = true;
          setCurrentAd(data.preRoll);
          setIsAdPlaying(true);
          setCanSkipAd(false);
          const skipSec =
            data.preRoll.skipOffset || data.config?.skipOffsetSeconds || 5;
          setSkipCountdown(skipSec);
          if (data.midRoll) {
            setPendingMidRoll(data.midRoll);
          }

          // Record ad impression start
          axiosInstance
            .post(`/video/${video._id}/ad-impression`, {
              adId: data.preRoll.id,
              event: "start",
              type: "pre-roll",
            })
            .catch(() => {});
        } else {
          // Ad-free tier (Silver/Gold) or un-monetized
          setIsAdPlaying(false);
          setCurrentAd(null);
          setPendingMidRoll(null);
        }
      } catch (err) {
        console.warn("[VideoPlayer] Could not fetch ad decision:", err);
        if (isMounted) {
          setAdDecisionLoaded(true);
          setIsAdPlaying(false);
        }
      }
    };

    fetchAdDecision();

    return () => {
      isMounted = false;
    };
  }, [video?._id, retryKey]);

  // Fullscreen change listener
  useEffect(() => {
    const handleFullscreenChange = () => {
      const isFull = !!(
        document.fullscreenElement ||
        (document as any).webkitFullscreenElement
      );
      setIsFullscreen(isFull);
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);

    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener(
        "webkitfullscreenchange",
        handleFullscreenChange
      );
    };
  }, []);

  // Finish or skip current advertisement and resume main video seamlessly
  const finishAdPlayback = useCallback(() => {
    setIsAdPlaying(false);
    setCurrentAd(null);
    setAdCurrentTime(0);
    setCanSkipAd(false);

    // Seamlessly start / resume main video
    if (videoRef.current) {
      videoRef.current
        .play()
        .then(() => setIsPlaying(true))
        .catch((err) => {
          console.warn("[VideoPlayer] Main video play failed after ad:", err);
        });
    }
  }, []);

  const skipCurrentAd = useCallback(() => {
    if (!canSkipAd && skipCountdown > 0) return;
    if (adVideoRef.current) {
      adVideoRef.current.pause();
    }
    if (currentAd && video?._id) {
      axiosInstance
        .post(`/video/${video._id}/ad-impression`, {
          adId: currentAd.id,
          event: "skip",
          type: currentAd.type,
        })
        .catch(() => {});
    }
    finishAdPlayback();
  }, [canSkipAd, skipCountdown, currentAd, video?._id, finishAdPlayback]);

  const handleAdEnded = useCallback(() => {
    if (currentAd && video?._id) {
      axiosInstance
        .post(`/video/${video._id}/ad-impression`, {
          adId: currentAd.id,
          event: "complete",
          type: currentAd.type,
        })
        .catch(() => {});
    }
    finishAdPlayback();
  }, [currentAd, video?._id, finishAdPlayback]);

  const handleAdError = useCallback(() => {
    console.warn("Ad video playback failed; skipping to main video.");
    finishAdPlayback();
  }, [finishAdPlayback]);

  const handleAdTimeUpdate = useCallback(() => {
    const adEl = adVideoRef.current;
    if (!adEl) return;
    setAdCurrentTime(adEl.currentTime);

    const skipOffset = currentAd?.skipOffset || 5;
    const remaining = Math.max(0, Math.ceil(skipOffset - adEl.currentTime));
    setSkipCountdown(remaining);
    if (remaining === 0 && !canSkipAd) {
      setCanSkipAd(true);
    }
  }, [currentAd, canSkipAd]);

  const handleAdLoadedMetadata = useCallback(() => {
    const adEl = adVideoRef.current;
    if (adEl && adEl.duration) {
      setAdDuration(adEl.duration);
    }
    if (adEl) {
      adEl.volume = volume;
      adEl.muted = isAdMuted || isMuted;
      adEl.play().catch((err) => {
        console.warn(
          "[VideoPlayer] Ad auto-play blocked by browser policy:",
          err
        );
      });
    }
  }, [volume, isAdMuted, isMuted]);

  const toggleAdMute = useCallback(() => {
    const adEl = adVideoRef.current;
    if (!adEl) return;
    const next = !isAdMuted;
    setIsAdMuted(next);
    adEl.muted = next;
  }, [isAdMuted]);

  const handleAdClickThrough = useCallback(() => {
    if (!currentAd) return;
    if (video?._id) {
      axiosInstance
        .post(`/video/${video._id}/ad-impression`, {
          adId: currentAd.id,
          event: "click",
          type: currentAd.type,
        })
        .catch(() => {});
    }
    const targetUrl = currentAd.clickThroughUrl || "/premium";
    window.open(targetUrl, "_blank");
  }, [currentAd, video?._id]);

  // Controls auto-hide timer
  const scheduleHideControls = useCallback(() => {
    if (hideControlsTimerRef.current) {
      clearTimeout(hideControlsTimerRef.current);
    }
    // Only auto-hide if video is playing, not seeking, not limit reached, and not showing an ad
    if (isPlaying && !isSeeking && !isLimitReached && !isAdPlaying) {
      hideControlsTimerRef.current = setTimeout(() => {
        setIsControlsVisible(false);
      }, 2800);
    }
  }, [isPlaying, isSeeking, isLimitReached, isAdPlaying]);

  const handleUserActivity = useCallback(() => {
    setIsControlsVisible(true);
    scheduleHideControls();
  }, [scheduleHideControls]);

  useEffect(() => {
    if (!isPlaying) {
      setIsControlsVisible(true);
      if (hideControlsTimerRef.current) {
        clearTimeout(hideControlsTimerRef.current);
      }
    } else {
      scheduleHideControls();
    }
  }, [isPlaying, scheduleHideControls]);

  // Play / Pause Toggle
  const togglePlay = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl || isLimitReached) return;

    if (videoEl.paused || videoEl.ended) {
      videoEl
        .play()
        .then(() => {
          setIsPlaying(true);
          triggerGesture("play");
        })
        .catch((err) => {
          console.warn("[VideoPlayer] Play interrupted:", err);
        });
    } else {
      videoEl.pause();
      setIsPlaying(false);
      triggerGesture("pause");
    }
  }, [isLimitReached, triggerGesture]);

  // Seek relative (+10s or -10s)
  const seekRelative = useCallback(
    (seconds: number) => {
      const videoEl = videoRef.current;
      if (!videoEl) return;
      const target = Math.max(
        0,
        Math.min(videoEl.duration || 0, videoEl.currentTime + seconds)
      );
      videoEl.currentTime = target;
      setCurrentTime(target);
      triggerGesture(
        seconds > 0 ? "forward" : "backward",
        seconds > 0 ? `+${seconds}s` : `${seconds}s`
      );
      handleUserActivity();
    },
    [triggerGesture, handleUserActivity]
  );

  // Volume Changes
  const setVolumeLevel = useCallback((newVolume: number) => {
    const clamped = Math.max(0, Math.min(1, newVolume));
    setVolume(clamped);
    if (clamped > 0) {
      setPrevVolume(clamped);
      setIsMuted(false);
    } else {
      setIsMuted(true);
    }
    try {
      localStorage.setItem("yourtube_player_volume", clamped.toString());
      localStorage.setItem("yourtube_player_muted", (clamped === 0).toString());
    } catch {}
  }, []);

  const toggleMute = useCallback(() => {
    if (isMuted || volume === 0) {
      const restore = prevVolume > 0 ? prevVolume : 1;
      setVolume(restore);
      setIsMuted(false);
      try {
        localStorage.setItem("yourtube_player_muted", "false");
      } catch {}
    } else {
      setPrevVolume(volume);
      setIsMuted(true);
      try {
        localStorage.setItem("yourtube_player_muted", "true");
      } catch {}
    }
  }, [isMuted, volume, prevVolume]);

  // Fullscreen Toggle
  const toggleFullscreen = useCallback(async () => {
    const container = containerRef.current;
    if (!container) return;

    try {
      if (
        !document.fullscreenElement &&
        !(document as any).webkitFullscreenElement
      ) {
        if (container.requestFullscreen) {
          await container.requestFullscreen();
        } else if ((container as any).webkitRequestFullscreen) {
          await (container as any).webkitRequestFullscreen();
        }
      } else {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if ((document as any).webkitExitFullscreen) {
          await (document as any).webkitExitFullscreen();
        }
      }
    } catch (err) {
      console.warn("[VideoPlayer] Fullscreen toggle error:", err);
    }
  }, []);

  // Autoplay toggle
  const toggleAutoplay = useCallback(() => {
    setAutoplay((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("yourtube_player_autoplay", next.toString());
      } catch {}
      return next;
    });
  }, []);

  // Keyboard Shortcuts Handler
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Do not capture keys while typing in input or textarea
      const target = e.target as HTMLElement;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      // If advertisement is actively playing, control the ad engine
      if (isAdPlaying) {
        if (e.key === " " || e.key === "k" || e.key === "K") {
          e.preventDefault();
          const adEl = adVideoRef.current;
          if (adEl) {
            if (adEl.paused) adEl.play().catch(() => {});
            else adEl.pause();
          }
        } else if (e.key === "m" || e.key === "M") {
          e.preventDefault();
          toggleAdMute();
        } else if (e.key === "f" || e.key === "F") {
          e.preventDefault();
          toggleFullscreen();
        }
        return;
      }

      switch (e.key) {
        case " ":
        case "k":
        case "K":
          e.preventDefault();
          togglePlay();
          break;
        case "ArrowLeft":
        case "j":
        case "J":
          e.preventDefault();
          seekRelative(-10);
          break;
        case "ArrowRight":
        case "l":
        case "L":
          e.preventDefault();
          seekRelative(10);
          break;
        case "ArrowUp":
          e.preventDefault();
          setVolumeLevel(volume + 0.05);
          break;
        case "ArrowDown":
          e.preventDefault();
          setVolumeLevel(volume - 0.05);
          break;
        case "m":
        case "M":
          e.preventDefault();
          toggleMute();
          break;
        case "f":
        case "F":
          e.preventDefault();
          toggleFullscreen();
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    isAdPlaying,
    togglePlay,
    seekRelative,
    volume,
    setVolumeLevel,
    toggleMute,
    toggleFullscreen,
    toggleAdMute,
  ]);

  // Video Events
  const handleLoadedMetadata = () => {
    const videoEl = videoRef.current;
    if (videoEl) {
      setDuration(videoEl.duration);
      videoEl.playbackRate = playbackSpeed;
      setIsLoading(false);
    }
  };

  const handleTimeUpdate = () => {
    const videoEl = videoRef.current;
    if (videoEl && !isSeeking) {
      setCurrentTime(videoEl.currentTime);

      // Mid-roll ad trigger: when video reaches 50% mark and duration >= 180s for non-ad-free users
      if (
        pendingMidRoll &&
        !midRollTriggered &&
        videoEl.duration >= 180 &&
        videoEl.currentTime >= videoEl.duration * 0.5
      ) {
        setMidRollTriggered(true);
        videoEl.pause();
        setIsPlaying(false);
        setCurrentAd(pendingMidRoll);
        setIsAdPlaying(true);
        setCanSkipAd(false);
        setSkipCountdown(pendingMidRoll.skipOffset || 5);
        setPendingMidRoll(null);

        if (video?._id) {
          axiosInstance
            .post(`/video/${video._id}/ad-impression`, {
              adId: pendingMidRoll.id,
              event: "start",
              type: "mid-roll",
            })
            .catch(() => {});
        }
        return;
      }

      // Calculate buffered percentage
      if (videoEl.buffered.length > 0 && videoEl.duration > 0) {
        const bufferedEnd = videoEl.buffered.end(videoEl.buffered.length - 1);
        setBufferedProgress((bufferedEnd / videoEl.duration) * 100);
      }
    }
  };

  const handleWaiting = () => {
    setIsBuffering(true);
  };

  const handlePlaying = () => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackSpeed;
    }
    setIsBuffering(false);
    setIsLoading(false);
    setIsPlaying(true);
  };

  const handlePause = () => {
    setIsPlaying(false);
  };

  const handleVideoEnded = () => {
    setIsPlaying(false);
    if (autoplay && nextVideo && onNextVideo) {
      setUpNextCountdown(5);
    }
  };

  const handleVideoError = () => {
    const videoElement = videoRef.current;
    const errorCode = videoElement?.error ? videoElement.error.code : "UNKNOWN";
    const currentUrl = videoElement?.currentSrc || videoSrc;

    console.error(
      `[VideoPlayer] Error playing video: code=${errorCode}, URL=${currentUrl}`,
      videoElement?.error
    );
    setHasError(true);
    setErrorMessage("The video file could not be loaded or is in an unsupported format.");
    setIsLoading(false);
    setIsBuffering(false);
  };

  const handleRetry = () => {
    setHasError(false);
    setIsLoading(true);
    setRetryKey((prev) => prev + 1);
    if (videoRef.current) {
      videoRef.current.load();
      videoRef.current.play().catch(() => {});
    }
  };

  // Up Next Countdown interval
  useEffect(() => {
    if (upNextCountdown === null) return;

    if (upNextCountdown <= 0) {
      setUpNextCountdown(null);
      if (onNextVideo) {
        onNextVideo();
      }
      return;
    }

    const timer = setTimeout(() => {
      setUpNextCountdown((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);

    return () => clearTimeout(timer);
  }, [upNextCountdown, onNextVideo]);

  // Timeline Click & Drag Scrubbing
  const seekToPosition = useCallback(
    (clientX: number) => {
      const timeline = timelineRef.current;
      const videoEl = videoRef.current;
      if (!timeline || !videoEl || !videoEl.duration) return;

      const rect = timeline.getBoundingClientRect();
      const clickX = Math.max(0, Math.min(rect.width, clientX - rect.left));
      const percentage = clickX / rect.width;
      const targetTime = percentage * videoEl.duration;

      videoEl.currentTime = targetTime;
      setCurrentTime(targetTime);
    },
    []
  );

  const handleTimelineMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    setIsSeeking(true);
    seekToPosition(e.clientX);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      seekToPosition(moveEvent.clientX);
    };

    const handleMouseUp = () => {
      setIsSeeking(false);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  const handleTimelineTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    setIsSeeking(true);
    seekToPosition(e.touches[0].clientX);

    const handleTouchMove = (moveEvent: TouchEvent) => {
      if (moveEvent.touches.length === 1) {
        seekToPosition(moveEvent.touches[0].clientX);
      }
    };

    const handleTouchEnd = () => {
      setIsSeeking(false);
      window.removeEventListener("touchmove", handleTouchMove);
      window.removeEventListener("touchend", handleTouchEnd);
    };

    window.addEventListener("touchmove", handleTouchMove);
    window.addEventListener("touchend", handleTouchEnd);
  };

  const handleTimelineHover = (e: React.MouseEvent<HTMLDivElement>) => {
    const timeline = timelineRef.current;
    const videoEl = videoRef.current;
    if (!timeline || !videoEl || !videoEl.duration) return;

    const rect = timeline.getBoundingClientRect();
    const hoverX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const percentage = hoverX / rect.width;

    setHoverPosition(percentage * 100);
    setHoverTime(percentage * videoEl.duration);
  };

  const handleTimelineMouseLeave = () => {
    setHoverTime(null);
    setHoverPosition(null);
  };

  // Mobile Tap & Double-Tap Gesture Engine
  const handleTouchEndVideo = (e: React.TouchEvent<HTMLDivElement>) => {
    const container = containerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const touch = e.changedTouches[0];
    const touchX = touch.clientX - rect.left;
    const touchY = touch.clientY - rect.top;

    const now = Date.now();
    const lastTap = lastTapRef.current;
    const timeDelta = now - lastTap.time;
    const distDelta = Math.hypot(touchX - lastTap.x, touchY - lastTap.y);

    if (timeDelta < 320 && distDelta < 40) {
      // Confirmed double-tap
      if (tapTimeoutRef.current) {
        clearTimeout(tapTimeoutRef.current);
        tapTimeoutRef.current = null;
      }
      lastTapRef.current = { time: 0, x: 0, y: 0 };

      const ratio = touchX / rect.width;
      if (ratio < 0.42) {
        seekRelative(-10);
      } else if (ratio > 0.58) {
        seekRelative(10);
      } else {
        togglePlay();
      }
    } else {
      // First tap: register and set timeout for single tap
      lastTapRef.current = { time: now, x: touchX, y: touchY };
      if (tapTimeoutRef.current) clearTimeout(tapTimeoutRef.current);

      tapTimeoutRef.current = setTimeout(() => {
        setIsControlsVisible((prev) => !prev);
        scheduleHideControls();
        tapTimeoutRef.current = null;
      }, 300);
    }
  };

  // Premium video watch limit heartbeat accounting
  useEffect(() => {
    setIsLimitReached(false);
    setLimitData(null);
    if (!video?._id || !video?.isPremium) return;

    let heartbeatInterval: NodeJS.Timeout | null = null;
    let localWatchedSeconds = 0;

    const sendHeartbeat = async () => {
      const videoElement = videoRef.current;
      if (!videoElement || videoElement.paused || videoElement.ended) return;

      try {
        const res = await axiosInstance.post(
          `/video/${video._id}/watch-heartbeat`,
          {
            seconds: 10,
            watchedSeconds: localWatchedSeconds,
          }
        );

        if (res.data) {
          localWatchedSeconds =
            res.data.watchedSeconds || localWatchedSeconds + 10;

          if (res.data.allowed === false) {
            videoElement.pause();
            setIsPlaying(false);
            setIsLimitReached(true);
            setLimitData({
              limitMinutes: Math.round((res.data.limitSeconds || 300) / 60),
              plan: res.data.plan || "free",
              watchedSeconds: res.data.watchedSeconds || localWatchedSeconds,
            });
            if (heartbeatInterval) clearInterval(heartbeatInterval);
          }
        }
      } catch (err) {
        console.warn("[VideoPlayer] Heartbeat check failed:", err);
      }
    };

    heartbeatInterval = setInterval(sendHeartbeat, 10000);

    return () => {
      if (heartbeatInterval) clearInterval(heartbeatInterval);
    };
  }, [video?._id, video?.isPremium]);

  const playedPercentage =
    duration > 0 ? (currentTime / duration) * 100 : 0;

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={`Video player for ${video?.videotitle || "video"}`}
      tabIndex={0}
      onMouseMove={handleUserActivity}
      onMouseEnter={handleUserActivity}
      className={`relative w-full aspect-video bg-black rounded-lg overflow-hidden select-none outline-none group ${
        isFullscreen ? "rounded-none !aspect-auto" : ""
      }`}
    >
      {/* Background HTML5 Video Engine */}
      <video
        ref={videoRef}
        key={`${video?._id}-${retryKey}`}
        src={videoSrc}
        className="w-full h-full object-contain cursor-pointer"
        playsInline
        preload="metadata"
        poster="/placeholder.svg?height=480&width=854"
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={handleTimeUpdate}
        onWaiting={handleWaiting}
        onPlaying={handlePlaying}
        onPause={handlePause}
        onEnded={handleVideoEnded}
        onError={handleVideoError}
      />

      {/* Touch & Click Interaction Layer (Over video, under controls) */}
      {!isAdPlaying && (
        <div
          className="absolute inset-0 z-10"
          onClick={togglePlay}
          onTouchEnd={handleTouchEndVideo}
        />
      )}

      {/* Loading Spinner */}
      {isLoading && !hasError && !isAdPlaying && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/40 pointer-events-none">
          <Loader2 className="w-12 h-12 text-red-600 animate-spin mb-2" />
          <span className="text-white text-xs font-medium tracking-wide">
            Loading video...
          </span>
        </div>
      )}

      {/* Buffering Indicator */}
      {isBuffering && !isLoading && !hasError && !isAdPlaying && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/20 pointer-events-none">
          <div className="p-3 rounded-full bg-black/70 backdrop-blur-sm">
            <Loader2 className="w-10 h-10 text-white animate-spin" />
          </div>
        </div>
      )}

      {/* Mobile Gesture Visual Animations (-10s / +10s / Play / Pause) */}
      {gestureIndicator && !isAdPlaying && (
        <div className="absolute inset-0 z-20 pointer-events-none flex items-center justify-center">
          {gestureIndicator.type === "backward" && (
            <div className="absolute left-8 sm:left-16 flex flex-col items-center justify-center w-20 h-20 rounded-full bg-black/70 backdrop-blur-md text-white animate-in zoom-in-75 duration-200">
              <RotateCcw className="w-8 h-8 mb-1" />
              <span className="text-xs font-bold">{gestureIndicator.text}</span>
            </div>
          )}
          {gestureIndicator.type === "forward" && (
            <div className="absolute right-8 sm:right-16 flex flex-col items-center justify-center w-20 h-20 rounded-full bg-black/70 backdrop-blur-md text-white animate-in zoom-in-75 duration-200">
              <RotateCw className="w-8 h-8 mb-1" />
              <span className="text-xs font-bold">{gestureIndicator.text}</span>
            </div>
          )}
          {gestureIndicator.type === "play" && (
            <div className="flex items-center justify-center w-16 h-16 rounded-full bg-black/70 backdrop-blur-md text-white animate-in zoom-in-75 duration-150">
              <Play className="w-8 h-8 ml-1 fill-white" />
            </div>
          )}
          {gestureIndicator.type === "pause" && (
            <div className="flex items-center justify-center w-16 h-16 rounded-full bg-black/70 backdrop-blur-md text-white animate-in zoom-in-75 duration-150">
              <Pause className="w-8 h-8 fill-white" />
            </div>
          )}
        </div>
      )}

      {/* Autoplay Up-Next Overlay */}
      {upNextCountdown !== null && nextVideo && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/85 backdrop-blur-md p-6 text-white text-center space-y-4 animate-in fade-in duration-200">
          <div className="w-14 h-14 rounded-full border-4 border-red-600 flex items-center justify-center text-xl font-bold">
            {upNextCountdown}
          </div>
          <div className="max-w-md space-y-1">
            <span className="text-xs uppercase font-bold tracking-wider text-red-400">
              Up Next
            </span>
            <h3 className="text-lg sm:text-xl font-bold line-clamp-2">
              {nextVideo.videotitle}
            </h3>
            <p className="text-xs text-gray-300">
              {nextVideo.videochanel || "YourTube Recommendation"}
            </p>
          </div>
          <div className="flex items-center gap-3 pt-2">
            <Button
              onClick={() => {
                setUpNextCountdown(null);
                if (onNextVideo) onNextVideo();
              }}
              className="bg-red-600 hover:bg-red-700 text-white font-medium text-xs px-5 gap-1.5"
            >
              <Play className="w-4 h-4 fill-white" /> Play Now
            </Button>
            <Button
              onClick={() => setUpNextCountdown(null)}
              variant="outline"
              className="border-gray-700 text-gray-300 hover:bg-gray-800 text-xs"
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* Error & Retry State Overlay */}
      {hasError && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/90 p-6 text-white text-center max-w-lg mx-auto space-y-3">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto" />
          <h3 className="font-semibold text-lg">Playback Error</h3>
          <p className="text-xs sm:text-sm text-gray-300">
            {errorMessage ||
              "The video could not be played. The file may be unavailable or corrupted."}
          </p>
          <Button
            onClick={handleRetry}
            className="mt-2 bg-red-600 hover:bg-red-700 text-white text-xs px-4 py-2 gap-2"
          >
            <RefreshCw className="w-4 h-4" /> Retry Playback
          </Button>
        </div>
      )}

      {/* Premium Video Limit Overlay */}
      {isLimitReached && (
        <div className="absolute inset-0 bg-black/90 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center text-white z-30 space-y-4">
          <div className="w-14 h-14 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center border border-amber-400/30">
            <Lock className="w-7 h-7" />
          </div>
          <div className="space-y-1.5 max-w-md">
            <span className="text-xs uppercase font-bold tracking-wider px-2.5 py-0.5 rounded-full bg-amber-500/30 text-amber-300">
              Preview Limit Reached
            </span>
            <h3 className="text-xl font-bold text-white pt-1">
              Upgrade to continue watching
            </h3>
            <p className="text-xs text-gray-300 leading-relaxed">
              You have reached the preview limit of{" "}
              <strong>{limitData?.limitMinutes || 5} minutes</strong> for this
              premium video on the{" "}
              <strong className="capitalize">{limitData?.plan || "free"}</strong>{" "}
              tier. Upgrade to Silver (10 mins) or Gold for{" "}
              <strong>Unlimited Playback</strong>.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-3 pt-2">
            <Button
              asChild
              className="bg-gradient-to-r from-amber-500 to-red-600 hover:from-amber-600 hover:to-red-700 text-white font-semibold text-xs px-5 gap-1.5"
            >
              <Link href="/premium">
                <Sparkles className="w-4 h-4 fill-white" /> Upgrade Plan
              </Link>
            </Button>
            <Button
              asChild
              variant="outline"
              className="border-gray-700 text-gray-300 hover:bg-gray-800 text-xs"
            >
              <Link href="/">Browse Other Videos</Link>
            </Button>
          </div>
        </div>
      )}

      {/* Plan-Controlled Advertisement Layer */}
      {isAdPlaying && currentAd && (
        <div className="absolute inset-0 z-25 bg-black flex flex-col justify-between overflow-hidden">
          {/* Ad Video Stream */}
          <video
            ref={adVideoRef}
            src={getVideoUrl(currentAd.videoUrl)}
            className="w-full h-full object-contain cursor-pointer"
            playsInline
            preload="auto"
            onLoadedMetadata={handleAdLoadedMetadata}
            onTimeUpdate={handleAdTimeUpdate}
            onEnded={handleAdEnded}
            onError={handleAdError}
            onClick={handleAdClickThrough}
          />

          {/* Top Ad HUD Header */}
          <div className="absolute top-0 inset-x-0 p-3 sm:p-4 bg-gradient-to-b from-black/85 via-black/40 to-transparent flex items-center justify-between pointer-events-auto">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-amber-500 text-black tracking-wide uppercase shadow-sm">
                {currentAd.sponsorBadge || "Ad"}
              </span>
              <span className="text-white text-xs sm:text-sm font-semibold truncate max-w-[200px] sm:max-w-xs drop-shadow">
                {currentAd.title}
              </span>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-xs text-gray-300 font-mono">
                {adDuration > 0
                  ? `0:${Math.max(0, Math.floor(adDuration - adCurrentTime)).toString().padStart(2, "0")}`
                  : ""}
              </span>
              <button
                type="button"
                onClick={handleAdClickThrough}
                className="text-xs text-amber-400 hover:text-amber-300 underline underline-offset-2 flex items-center gap-1 font-medium"
              >
                <span>Learn more</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Bottom Ad Action Bar */}
          <div className="absolute bottom-0 inset-x-0 p-3 sm:p-4 bg-gradient-to-t from-black/95 via-black/60 to-transparent flex flex-col gap-2 pointer-events-auto">
            {/* Amber Ad Progress Bar */}
            <div className="w-full h-1 bg-white/20 rounded-full overflow-hidden">
              <div
                className="h-full bg-amber-400 transition-all duration-150"
                style={{
                  width: `${
                    adDuration > 0 ? (adCurrentTime / adDuration) * 100 : 0
                  }%`,
                }}
              />
            </div>

            <div className="flex items-center justify-between pt-1">
              {/* Left: Sponsor Call To Action & Mute Toggle */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleAdMute}
                  aria-label={isAdMuted ? "Unmute ad" : "Mute ad"}
                  className="p-1.5 rounded-full bg-black/60 hover:bg-black/80 text-white transition-colors border border-white/20"
                >
                  {isAdMuted ? (
                    <VolumeX className="w-4 h-4 text-red-400" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleAdClickThrough}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/95 hover:bg-white text-black font-semibold text-xs transition-all shadow-md active:scale-95"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-600 fill-amber-600" />
                  <span>{currentAd.callToAction || "Go Ad-Free"}</span>
                  <ArrowRight className="w-3.5 h-3.5 ml-0.5" />
                </button>
              </div>

              {/* Right: Skip Ad Control */}
              <div>
                {canSkipAd ? (
                  <button
                    type="button"
                    onClick={skipCurrentAd}
                    className="group flex items-center gap-2 px-4 py-2 rounded-md bg-black/85 hover:bg-black text-white border border-white/40 hover:border-white font-semibold text-xs sm:text-sm transition-all shadow-lg active:scale-95 cursor-pointer"
                  >
                    <span>Skip Ad</span>
                    <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                  </button>
                ) : (
                  <div className="flex items-center gap-2 px-3 py-1.5 rounded-md bg-black/75 text-gray-300 border border-white/10 text-xs font-mono">
                    <span>Skip ad in</span>
                    <span className="font-bold text-white px-1.5 py-0.5 rounded bg-white/20">
                      {skipCountdown}s
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Custom Controls Bar */}
      {!hasError && !isLimitReached && !isAdPlaying && (
        <div
          role="toolbar"
          aria-label="Video playback controls"
          className={`absolute bottom-0 inset-x-0 z-20 transition-opacity duration-300 bg-gradient-to-t from-black/90 via-black/60 to-transparent pt-10 pb-2 px-3 sm:px-4 ${
            isControlsVisible ? "opacity-100" : "opacity-0 pointer-events-none"
          }`}
          onClick={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
        >
          {/* Progress Timeline Scrubber */}
          <div
            ref={timelineRef}
            role="slider"
            aria-label="Timeline progress bar"
            aria-valuemin={0}
            aria-valuemax={duration || 100}
            aria-valuenow={currentTime}
            aria-valuetext={formatVideoTime(currentTime)}
            tabIndex={0}
            className="relative w-full h-3 flex items-center cursor-pointer group/timeline py-1"
            onMouseDown={handleTimelineMouseDown}
            onTouchStart={handleTimelineTouchStart}
            onMouseMove={handleTimelineHover}
            onMouseLeave={handleTimelineMouseLeave}
          >
            {/* Background Track */}
            <div className="relative w-full h-1 group-hover/timeline:h-1.5 transition-all bg-white/20 rounded-full overflow-hidden">
              {/* Buffered Progress */}
              <div
                className="absolute left-0 top-0 bottom-0 bg-white/40 rounded-full transition-all duration-150"
                style={{ width: `${bufferedProgress}%` }}
              />
              {/* Played Progress */}
              <div
                className="absolute left-0 top-0 bottom-0 bg-red-600 rounded-full"
                style={{ width: `${playedPercentage}%` }}
              />
            </div>

            {/* Scrubber Handle */}
            <div
              className={`absolute w-3.5 h-3.5 bg-red-600 rounded-full -ml-1.5 shadow-md transition-transform duration-100 pointer-events-none ${
                isSeeking
                  ? "scale-125"
                  : "scale-0 group-hover/timeline:scale-100"
              }`}
              style={{ left: `${playedPercentage}%` }}
            />

            {/* Hover Timestamp Preview Tooltip */}
            {hoverTime !== null && hoverPosition !== null && (
              <div
                className="absolute -top-7 transform -translate-x-1/2 px-1.5 py-0.5 rounded bg-black/90 text-white text-[11px] font-mono pointer-events-none border border-white/10 shadow-lg"
                style={{
                  left: `${Math.max(4, Math.min(96, hoverPosition))}%`,
                }}
              >
                {formatVideoTime(hoverTime)}
              </div>
            )}
          </div>

          {/* Control Toolbar Buttons */}
          <div className="flex items-center justify-between text-white text-sm mt-1">
            {/* Left Controls: Play, Rewind, Forward, Next, Volume, Time */}
            <div className="flex items-center gap-1 sm:gap-2">
              {/* Play / Pause Button */}
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? "Pause (space)" : "Play (space)"}
                title={isPlaying ? "Pause (k)" : "Play (k)"}
                className="p-1.5 rounded-full hover:bg-white/20 transition-colors focus:outline-none focus:ring-1 focus:ring-red-500"
              >
                {isPlaying ? (
                  <Pause className="w-5 h-5 fill-white" />
                ) : (
                  <Play className="w-5 h-5 fill-white ml-0.5" />
                )}
              </button>

              {/* Rewind 10 Seconds */}
              <button
                type="button"
                onClick={() => seekRelative(-10)}
                aria-label="Rewind 10 seconds"
                title="Rewind 10s (Left Arrow / j)"
                className="p-1.5 rounded-full hover:bg-white/20 transition-colors focus:outline-none focus:ring-1 focus:ring-red-500 relative"
              >
                <RotateCcw className="w-5 h-5" />
                <span className="absolute inset-0 flex items-center justify-center text-[8px] font-bold mt-0.5">
                  10
                </span>
              </button>

              {/* Forward 10 Seconds */}
              <button
                type="button"
                onClick={() => seekRelative(10)}
                aria-label="Skip forward 10 seconds"
                title="Forward 10s (Right Arrow / l)"
                className="p-1.5 rounded-full hover:bg-white/20 transition-colors focus:outline-none focus:ring-1 focus:ring-red-500 relative"
              >
                <RotateCw className="w-5 h-5" />
                <span className="absolute inset-0 flex items-center justify-center text-[8px] font-bold mt-0.5">
                  10
                </span>
              </button>

              {/* Next Video Button */}
              <button
                type="button"
                onClick={() => {
                  if (onNextVideo) onNextVideo();
                }}
                disabled={!nextVideo}
                aria-label={
                  nextVideo
                    ? `Next video: ${nextVideo.videotitle}`
                    : "No next video available"
                }
                title={
                  nextVideo
                    ? `Next: ${nextVideo.videotitle}`
                    : "End of recommendation queue"
                }
                className={`p-1.5 rounded-full hover:bg-white/20 transition-colors focus:outline-none focus:ring-1 focus:ring-red-500 ${
                  !nextVideo ? "opacity-40 cursor-not-allowed" : ""
                }`}
              >
                <SkipForward className="w-5 h-5 fill-white" />
              </button>

              {/* Volume & Mute Control */}
              <div className="flex items-center group/volume ml-1">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={isMuted || volume === 0 ? "Unmute (m)" : "Mute (m)"}
                  title={isMuted || volume === 0 ? "Unmute (m)" : "Mute (m)"}
                  className="p-1.5 rounded-full hover:bg-white/20 transition-colors focus:outline-none focus:ring-1 focus:ring-red-500"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-5 h-5 text-red-500" />
                  ) : volume < 0.5 ? (
                    <Volume1 className="w-5 h-5" />
                  ) : (
                    <Volume2 className="w-5 h-5" />
                  )}
                </button>

                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={isMuted ? 0 : volume}
                  onChange={(e) => setVolumeLevel(parseFloat(e.target.value))}
                  aria-label="Volume level"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round((isMuted ? 0 : volume) * 100)}
                  className="w-0 sm:group-hover/volume:w-16 md:group-hover/volume:w-20 w-14 transition-all duration-200 h-1 bg-white/30 rounded-lg accent-red-600 cursor-pointer ml-1"
                />
              </div>

              {/* Time Display */}
              <div className="text-[11px] sm:text-xs font-mono text-gray-200 ml-1 sm:ml-2">
                <span>{formatVideoTime(currentTime)}</span>
                <span className="text-gray-400 mx-1">/</span>
                <span className="text-gray-400">{formatVideoTime(duration)}</span>
              </div>
            </div>

            {/* Right Controls: Playback Speed, Autoplay, Fullscreen */}
            <div className="flex items-center gap-1 sm:gap-2">
              {/* Playback Speed Control */}
              <div className="relative" ref={speedMenuRef}>
                <button
                  type="button"
                  onClick={() => setIsSpeedMenuOpen((prev) => !prev)}
                  aria-label="Playback speed"
                  title="Playback speed"
                  aria-expanded={isSpeedMenuOpen}
                  aria-haspopup="true"
                  className="flex items-center gap-1 px-1.5 sm:px-2 py-1 rounded text-[11px] sm:text-xs font-medium hover:bg-white/20 transition-colors focus:outline-none focus:ring-1 focus:ring-red-500 text-white"
                >
                  <Gauge className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-gray-200" />
                  <span className="text-[11px] font-mono font-semibold">
                    {playbackSpeed === 1 ? "1x" : `${playbackSpeed}x`}
                  </span>
                </button>

                {isSpeedMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Playback speed options"
                    className="absolute bottom-full mb-2 right-0 bg-neutral-900/95 backdrop-blur-md border border-white/10 rounded-lg py-1 shadow-2xl z-50 min-w-[125px] max-h-60 overflow-y-auto"
                  >
                    <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400 border-b border-white/10">
                      Playback Speed
                    </div>
                    {PLAYBACK_SPEED_OPTIONS.map((speed) => (
                      <button
                        key={speed}
                        type="button"
                        role="menuitem"
                        onClick={() => handleSpeedSelect(speed)}
                        className={`w-full flex items-center justify-between px-3 py-1.5 text-xs text-left hover:bg-white/15 transition-colors ${
                          playbackSpeed === speed
                            ? "text-red-400 font-semibold bg-white/5"
                            : "text-gray-200"
                        }`}
                      >
                        <span>{speed === 1 ? "1x (Normal)" : `${speed}x`}</span>
                        {playbackSpeed === speed && (
                          <Check className="w-3.5 h-3.5 text-red-400 ml-2" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Autoplay Toggle */}
              <button
                type="button"
                onClick={toggleAutoplay}
                aria-label={`Autoplay is ${autoplay ? "ON" : "OFF"}`}
                title={`Autoplay is ${autoplay ? "ON" : "OFF"}`}
                className="flex items-center gap-1 px-2 py-1 rounded text-[11px] hover:bg-white/20 transition-colors focus:outline-none focus:ring-1 focus:ring-red-500"
              >
                <span className="text-[10px] hidden sm:inline uppercase tracking-wider text-gray-300">
                  Autoplay
                </span>
                <div
                  className={`w-7 h-4 flex items-center rounded-full p-0.5 transition-colors ${
                    autoplay ? "bg-red-600 justify-end" : "bg-white/30 justify-start"
                  }`}
                >
                  <div className="w-3 h-3 rounded-full bg-white shadow-sm" />
                </div>
              </button>

              {/* Fullscreen Button */}
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={
                  isFullscreen ? "Exit fullscreen (f)" : "Full screen (f)"
                }
                title={
                  isFullscreen ? "Exit fullscreen (f)" : "Full screen (f)"
                }
                className="p-1.5 rounded-full hover:bg-white/20 transition-colors focus:outline-none focus:ring-1 focus:ring-red-500"
              >
                {isFullscreen ? (
                  <Minimize className="w-5 h-5" />
                ) : (
                  <Maximize className="w-5 h-5" />
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
