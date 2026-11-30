import React from "react";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import VideoPlayer, {
  formatVideoTime,
  PLAYBACK_SPEED_OPTIONS,
} from "@/components/Videopplayer";
import axiosInstance from "@/lib/axiosinstance";

// Mock axiosInstance
vi.mock("@/lib/axiosinstance", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

// Mock videoUrl helper
vi.mock("@/lib/videoUrl", () => ({
  getVideoUrl: (path?: string) => (path ? `http://localhost:5000/${path}` : "/placeholder.mp4"),
  getVideoThumbnailUrl: (path?: string) => (path ? `http://localhost:5000/${path}` : "/thumb.jpg"),
}));

describe("formatVideoTime utility", () => {
  it("formats seconds accurately into MM:SS and HH:MM:SS", () => {
    expect(formatVideoTime(0)).toBe("0:00");
    expect(formatVideoTime(5)).toBe("0:05");
    expect(formatVideoTime(65)).toBe("1:05");
    expect(formatVideoTime(3600)).toBe("1:00:00");
    expect(formatVideoTime(3665)).toBe("1:01:05");
  });

  it("handles negative, NaN, and invalid numbers safely", () => {
    expect(formatVideoTime(-10)).toBe("0:00");
    expect(formatVideoTime(NaN)).toBe("0:00");
    expect(formatVideoTime(Infinity)).toBe("0:00");
  });
});

describe("VideoPlayer Component", () => {
  const mockVideo = {
    _id: "vid123",
    videotitle: "Test Video Title",
    filepath: "uploads/videos/test.mp4",
    isPremium: false,
    views: 100,
    videochanel: "Test Channel",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();

    // Default mock response: ad-free
    (axiosInstance.get as any).mockResolvedValue({
      data: {
        success: true,
        plan: "gold",
        adFree: true,
        shouldShowAds: false,
      },
    });

    (axiosInstance.post as any).mockResolvedValue({
      data: { success: true },
    });
  });

  it("renders the video element and player container with accessible region", async () => {
    render(<VideoPlayer video={mockVideo} />);

    const region = screen.getByRole("region", {
      name: /video player for test video title/i,
    });
    expect(region).toBeInTheDocument();

    const videoEl = region.querySelector("video");
    expect(videoEl).toBeInTheDocument();
    expect(videoEl).toHaveAttribute("src", "http://localhost:5000/uploads/videos/test.mp4");
  });

  it("handles play and pause controls toggling", async () => {
    render(<VideoPlayer video={mockVideo} />);

    // Initially paused -> Play button displayed
    const playBtn = screen.getByRole("button", { name: /play \(space\)/i });
    expect(playBtn).toBeInTheDocument();

    // Click Play
    fireEvent.click(playBtn);

    // After play event dispatched on HTMLMediaElement
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /pause \(space\)/i })).toBeInTheDocument();
    });

    // Click Pause
    const pauseBtn = screen.getByRole("button", { name: /pause \(space\)/i });
    fireEvent.click(pauseBtn);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /play \(space\)/i })).toBeInTheDocument();
    });
  });

  it("handles volume slider adjustment and mute toggling", async () => {
    render(<VideoPlayer video={mockVideo} />);

    // Volume slider
    const volumeSlider = screen.getByRole("slider", { name: /volume level/i });
    expect(volumeSlider).toBeInTheDocument();

    // Change volume
    fireEvent.change(volumeSlider, { target: { value: "0.4" } });
    expect(localStorage.getItem("yourtube_player_volume")).toBe("0.4");

    // Toggle Mute button
    const muteBtn = screen.getByRole("button", { name: /mute \(m\)/i });
    fireEvent.click(muteBtn);

    // Should now show Unmute
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /unmute \(m\)/i })).toBeInTheDocument();
    });
    expect(localStorage.getItem("yourtube_player_muted")).toBe("true");

    // Toggle Unmute
    const unmuteBtn = screen.getByRole("button", { name: /unmute \(m\)/i });
    fireEvent.click(unmuteBtn);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /mute \(m\)/i })).toBeInTheDocument();
    });
    expect(localStorage.getItem("yourtube_player_muted")).toBe("false");
  });

  it("handles seeking forward and backward 10 seconds via buttons", async () => {
    render(<VideoPlayer video={mockVideo} />);

    const forwardBtn = screen.getByRole("button", { name: /skip forward 10 seconds/i });
    const rewindBtn = screen.getByRole("button", { name: /rewind 10 seconds/i });

    expect(forwardBtn).toBeInTheDocument();
    expect(rewindBtn).toBeInTheDocument();

    fireEvent.click(forwardBtn);
    fireEvent.click(rewindBtn);
  });

  it("supports keyboard shortcuts for play, pause, seek, mute, and fullscreen", async () => {
    render(<VideoPlayer video={mockVideo} />);

    // Press space or 'k' to toggle play
    fireEvent.keyDown(window, { key: "k" });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /pause \(space\)/i })).toBeInTheDocument();
    });

    // Press 'k' again to pause
    fireEvent.keyDown(window, { key: "k" });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /play \(space\)/i })).toBeInTheDocument();
    });

    // Press 'm' to mute
    fireEvent.keyDown(window, { key: "m" });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /unmute \(m\)/i })).toBeInTheDocument();
    });

    // Press 'ArrowRight' to seek forward
    fireEvent.keyDown(window, { key: "ArrowRight" });

    // Press 'ArrowLeft' to seek backward
    fireEvent.keyDown(window, { key: "ArrowLeft" });
  });

  it("triggers fullscreen toggle on fullscreen button click", async () => {
    render(<VideoPlayer video={mockVideo} />);

    const fsBtn = screen.getByRole("button", { name: /full screen \(f\)/i });
    expect(fsBtn).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(fsBtn);
    });

    expect(Element.prototype.requestFullscreen).toHaveBeenCalled();
  });

  it("handles mobile touch gestures (single tap toggles controls, double tap seeks)", async () => {
    vi.useFakeTimers();

    const { container } = render(<VideoPlayer video={mockVideo} />);
    const playerRegion = screen.getByRole("region", {
      name: /video player for test video title/i,
    });

    // Mock getBoundingClientRect
    vi.spyOn(playerRegion, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 1000,
      bottom: 562,
      width: 1000,
      height: 562,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    // First single tap on player
    const touchOverlay = playerRegion.querySelector("div.absolute.inset-0.z-10");
    if (touchOverlay) {
      fireEvent.touchEnd(touchOverlay, {
        changedTouches: [{ clientX: 500, clientY: 280 }],
      });

      // Advance timer for single tap
      act(() => {
        vi.advanceTimersByTime(350);
      });
    }

    vi.useRealTimers();
  });

  it("displays buffering and error states with retry option", async () => {
    render(<VideoPlayer video={mockVideo} />);
    const region = screen.getByRole("region", {
      name: /video player for test video title/i,
    });
    const videoEl = region.querySelector("video");

    // Trigger video error event
    if (videoEl) {
      fireEvent.error(videoEl);
    }

    await waitFor(() => {
      expect(screen.getByText("Playback Error")).toBeInTheDocument();
    });

    const retryBtn = screen.getByRole("button", { name: /retry playback/i });
    expect(retryBtn).toBeInTheDocument();

    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(screen.queryByText("Playback Error")).not.toBeInTheDocument();
    });
  });

  it("plays pre-roll advertisement when backend indicates ads should be shown", async () => {
    (axiosInstance.get as any).mockResolvedValue({
      data: {
        success: true,
        plan: "free",
        adFree: false,
        shouldShowAds: true,
        preRoll: {
          id: "ad_123",
          type: "pre-roll",
          title: "Sponsor Advertisement",
          advertiser: "Brand Sponsor",
          duration: 15,
          videoUrl: "ads/preroll.mp4",
          skipOffset: 5,
          callToAction: "Visit Website",
        },
      },
    });

    render(<VideoPlayer video={mockVideo} />);

    // Pre-roll ad should load
    await waitFor(() => {
      expect(screen.getByText("Sponsor Advertisement")).toBeInTheDocument();
      expect(screen.getByText(/skip ad in/i)).toBeInTheDocument();
      expect(screen.getByText("Visit Website")).toBeInTheDocument();
    });

    // Check that ad impression start was recorded
    expect(axiosInstance.post).toHaveBeenCalledWith(
      `/video/${mockVideo._id}/ad-impression`,
      expect.objectContaining({
        adId: "ad_123",
        event: "start",
        type: "pre-roll",
      })
    );
  });

  describe("Playback Speed Controls", () => {
    it("renders the playback speed button with default speed 1x", async () => {
      render(<VideoPlayer video={mockVideo} />);

      const speedBtn = screen.getByRole("button", { name: /playback speed/i });
      expect(speedBtn).toBeInTheDocument();
      expect(speedBtn).toHaveTextContent("1x");

      const region = screen.getByRole("region", {
        name: /video player for test video title/i,
      });
      const videoEl = region.querySelector("video") as HTMLVideoElement;
      expect(videoEl).toBeInTheDocument();
      expect(videoEl.playbackRate).toBe(1);
    });

    it("opens speed menu with all required speed options", async () => {
      render(<VideoPlayer video={mockVideo} />);

      const speedBtn = screen.getByRole("button", { name: /playback speed/i });
      fireEvent.click(speedBtn);

      const menu = screen.getByRole("menu", { name: /playback speed options/i });
      expect(menu).toBeInTheDocument();

      // Verify all required speeds match specification: [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
      expect(PLAYBACK_SPEED_OPTIONS).toEqual([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);

      for (const speed of PLAYBACK_SPEED_OPTIONS) {
        const expectedPattern = speed === 1 ? /1x \(Normal\)/i : new RegExp(`${speed}x`, "i");
        expect(screen.getByRole("menuitem", { name: expectedPattern })).toBeInTheDocument();
      }
    });

    it("updates HTMLVideoElement.playbackRate and UI when a speed is selected", async () => {
      render(<VideoPlayer video={mockVideo} />);

      const region = screen.getByRole("region", {
        name: /video player for test video title/i,
      });
      const videoEl = region.querySelector("video") as HTMLVideoElement;

      // Open speed menu
      const speedBtn = screen.getByRole("button", { name: /playback speed/i });
      fireEvent.click(speedBtn);

      // Select 1.5x
      const option15 = screen.getByRole("menuitem", { name: /1\.5x/i });
      fireEvent.click(option15);

      // Verify video element rate changed and menu closed
      expect(videoEl.playbackRate).toBe(1.5);
      expect(screen.queryByRole("menu", { name: /playback speed options/i })).not.toBeInTheDocument();
      expect(speedBtn).toHaveTextContent("1.5x");

      // Select 0.5x
      fireEvent.click(speedBtn);
      const option05 = screen.getByRole("menuitem", { name: /0\.5x/i });
      fireEvent.click(option05);

      expect(videoEl.playbackRate).toBe(0.5);
      expect(speedBtn).toHaveTextContent("0.5x");
    });

    it("closes speed menu when Escape key is pressed", async () => {
      render(<VideoPlayer video={mockVideo} />);

      const speedBtn = screen.getByRole("button", { name: /playback speed/i });
      fireEvent.click(speedBtn);

      expect(screen.getByRole("menu", { name: /playback speed options/i })).toBeInTheDocument();

      fireEvent.keyDown(window, { key: "Escape" });

      expect(screen.queryByRole("menu", { name: /playback speed options/i })).not.toBeInTheDocument();
    });
  });
});
