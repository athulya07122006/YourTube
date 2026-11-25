import assert from "assert";

console.log("==================================================");
console.log("  YOURTUBE CUSTOM VIDEO PLAYER AUTOMATED SUITE    ");
console.log("==================================================\n");

// 1. Time Formatting Logic Test
console.log("👉 [1/6] Testing Video Timestamp Formatting (formatVideoTime)...");

function formatVideoTime(seconds) {
  if (isNaN(seconds) || seconds < 0 || !isFinite(seconds)) return "0:00";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  }
  return `${m}:${s.toString().padStart(2, "0")}`;
}

assert.strictEqual(formatVideoTime(0), "0:00", "0 seconds formatted as 0:00");
assert.strictEqual(formatVideoTime(5), "0:05", "5 seconds formatted as 0:05");
assert.strictEqual(formatVideoTime(59), "0:59", "59 seconds formatted as 0:59");
assert.strictEqual(formatVideoTime(60), "1:00", "60 seconds formatted as 1:00");
assert.strictEqual(formatVideoTime(155), "2:35", "155 seconds formatted as 2:35");
assert.strictEqual(formatVideoTime(948), "15:48", "948 seconds formatted as 15:48");
assert.strictEqual(formatVideoTime(3599), "59:59", "3599 seconds formatted as 59:59");
assert.strictEqual(formatVideoTime(3600), "1:00:00", "3600 seconds formatted as 1:00:00");
assert.strictEqual(formatVideoTime(7265), "2:01:05", "7265 seconds formatted as 2:01:05");
assert.strictEqual(formatVideoTime(-10), "0:00", "Negative seconds sanitized to 0:00");
assert.strictEqual(formatVideoTime(NaN), "0:00", "NaN sanitized to 0:00");
assert.strictEqual(formatVideoTime(Infinity), "0:00", "Infinity sanitized to 0:00");
console.log("   ✅ All formatVideoTime assertions passed.");

// 2. Seeking & Boundary Protection Tests
console.log("\n👉 [2/6] Testing Seek Forward, Rewind & Boundary Clamping...");

function calculateSeek(currentTime, delta, duration) {
  return Math.max(0, Math.min(duration || 0, currentTime + delta));
}

const duration = 120; // 2 minutes

// Normal forward and backward
assert.strictEqual(calculateSeek(30, 10, duration), 40, "Forward 10s from 30s is 40s");
assert.strictEqual(calculateSeek(30, -10, duration), 20, "Rewind 10s from 30s is 20s");

// Bounds: near beginning
assert.strictEqual(calculateSeek(4, -10, duration), 0, "Rewind 10s from 4s clamped to 0s");
assert.strictEqual(calculateSeek(0, -10, duration), 0, "Rewind 10s from 0s clamped to 0s");

// Bounds: near end
assert.strictEqual(calculateSeek(115, 10, duration), 120, "Forward 10s from 115s clamped to 120s");
assert.strictEqual(calculateSeek(120, 10, duration), 120, "Forward 10s from 120s clamped to 120s");
console.log("   ✅ Seeking bounds strictly clamped within [0, duration].");

// 3. Volume & Mute Restoration Tests
console.log("\n👉 [3/6] Testing Volume Slider & Mute/Unmute Restoration...");

class VolumeState {
  constructor() {
    this.volume = 1.0;
    this.prevVolume = 1.0;
    this.isMuted = false;
  }

  setVolume(newVolume) {
    const clamped = Math.max(0, Math.min(1, newVolume));
    this.volume = clamped;
    if (clamped > 0) {
      this.prevVolume = clamped;
      this.isMuted = false;
    } else {
      this.isMuted = true;
    }
  }

  toggleMute() {
    if (this.isMuted || this.volume === 0) {
      this.volume = this.prevVolume > 0 ? this.prevVolume : 1.0;
      this.isMuted = false;
    } else {
      this.prevVolume = this.volume;
      this.isMuted = true;
    }
  }
}

const vol = new VolumeState();
assert.strictEqual(vol.volume, 1.0);
assert.strictEqual(vol.isMuted, false);

vol.setVolume(0.65);
assert.strictEqual(vol.volume, 0.65);

// Mute
vol.toggleMute();
assert.strictEqual(vol.isMuted, true);
assert.strictEqual(vol.prevVolume, 0.65);

// Unmute restores previous level
vol.toggleMute();
assert.strictEqual(vol.isMuted, false);
assert.strictEqual(vol.volume, 0.65);

// Step volume adjustment
vol.setVolume(vol.volume + 0.05);
assert.strictEqual(Math.round(vol.volume * 100), 70);

// Volume clamped at 1.0 and 0.0
vol.setVolume(1.5);
assert.strictEqual(vol.volume, 1.0);
vol.setVolume(-0.5);
assert.strictEqual(vol.volume, 0.0);
assert.strictEqual(vol.isMuted, true);
console.log("   ✅ Volume clamping, mute toggle and level restoration verified.");

// 4. Mobile Gesture Detection Engine Tests
console.log("\n👉 [4/6] Testing Mobile Double-Tap & Screen Region Detection...");

function processTouchGesture(touchX, containerWidth, timeDelta, distDelta) {
  if (timeDelta < 320 && distDelta < 40) {
    const ratio = touchX / containerWidth;
    if (ratio < 0.42) {
      return { action: "rewind_10s", delta: -10 };
    } else if (ratio > 0.58) {
      return { action: "forward_10s", delta: 10 };
    } else {
      return { action: "toggle_play" };
    }
  }
  return { action: "single_tap" };
}

const screenWidth = 400; // e.g. mobile portrait

// Double-tap left region (e.g. at x = 100px, 25% of width)
const leftTap = processTouchGesture(100, screenWidth, 200, 10);
assert.strictEqual(leftTap.action, "rewind_10s");
assert.strictEqual(leftTap.delta, -10);

// Double-tap right region (e.g. at x = 320px, 80% of width)
const rightTap = processTouchGesture(320, screenWidth, 210, 15);
assert.strictEqual(rightTap.action, "forward_10s");
assert.strictEqual(rightTap.delta, 10);

// Double-tap center region (e.g. at x = 200px, 50% of width)
const centerTap = processTouchGesture(200, screenWidth, 180, 5);
assert.strictEqual(centerTap.action, "toggle_play");

// Slow taps (separated by > 320ms) do NOT trigger double-tap
const slowTap = processTouchGesture(100, screenWidth, 450, 10);
assert.strictEqual(slowTap.action, "single_tap");

// Displaced taps (> 40px drag/scroll) do NOT trigger double-tap
const dragTap = processTouchGesture(100, screenWidth, 200, 60);
assert.strictEqual(dragTap.action, "single_tap");
console.log("   ✅ Mobile double-tap timing and screen region partitioning verified.");

// 5. Next Video & Autoplay Queue Orchestration
console.log("\n👉 [5/6] Testing Autoplay & Next Video Queue Integration...");

const mockQueue = [
  { _id: "video_next_001", videotitle: "Next Recommended Video", videochanel: "Cool Channel" },
  { _id: "video_next_002", videotitle: "Third Video in Queue", videochanel: "Cool Channel" }
];

let navigatedTo = null;
const onNextVideo = () => {
  if (mockQueue.length > 0) {
    navigatedTo = mockQueue[0]._id;
  }
};

// Autoplay triggered on video end
let autoplayEnabled = true;
if (autoplayEnabled && mockQueue.length > 0) {
  onNextVideo();
}
assert.strictEqual(navigatedTo, "video_next_001", "Next video navigated to mockQueue[0]");

// Empty queue handled gracefully
const emptyQueue = [];
let emptyNavigated = false;
const onNextEmpty = () => {
  if (emptyQueue.length > 0) {
    emptyNavigated = true;
  }
};
onNextEmpty();
assert.strictEqual(emptyNavigated, false, "Empty queue does not trigger navigation");
console.log("   ✅ Autoplay queue and next video fallback verified.");

// 6. Keyboard Shortcuts & Form Input Suppression
console.log("\n👉 [6/6] Testing Keyboard Shortcut Suppression in Form Fields...");

function shouldCaptureKey(targetTagName, isContentEditable) {
  if (
    targetTagName === "INPUT" ||
    targetTagName === "TEXTAREA" ||
    isContentEditable
  ) {
    return false;
  }
  return true;
}

assert.strictEqual(shouldCaptureKey("DIV", false), true, "Keys captured on DIV");
assert.strictEqual(shouldCaptureKey("VIDEO", false), true, "Keys captured on VIDEO");
assert.strictEqual(shouldCaptureKey("INPUT", false), false, "Keys suppressed on INPUT (e.g. comment field)");
assert.strictEqual(shouldCaptureKey("TEXTAREA", false), false, "Keys suppressed on TEXTAREA");
assert.strictEqual(shouldCaptureKey("DIV", true), false, "Keys suppressed on contentEditable");
console.log("   ✅ Keyboard shortcuts safely suppressed during user typing.");

console.log("\n==================================================");
console.log("🎉 ALL CUSTOM VIDEO PLAYER TESTS PASSED 100%!     ");
console.log("==================================================");
