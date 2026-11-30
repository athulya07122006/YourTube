import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

// Auto cleanup after each test
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// Mock Next.js router
const mockPush = vi.fn();
const mockReplace = vi.fn();
const mockPrefetch = vi.fn();
let mockRouterQuery: Record<string, any> = {};

export const setMockRouterQuery = (q: Record<string, any>) => {
  mockRouterQuery = q;
};

vi.mock("next/router", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    prefetch: mockPrefetch,
    query: mockRouterQuery,
    pathname: "/",
    asPath: "/",
    route: "/",
    isReady: true,
  }),
}));

// Export router mocks for test assertions
export { mockPush, mockReplace, mockPrefetch, mockRouterQuery };

// Mock sonner toast
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

// Mock window.matchMedia
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

// Mock ResizeObserver
global.ResizeObserver = class ResizeObserver {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
};

// Mock IntersectionObserver
global.IntersectionObserver = class IntersectionObserver {
  root = null;
  rootMargin = "";
  thresholds = [];
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
  takeRecords = vi.fn(() => []);
};

// Mock Fullscreen and DOM scroll APIs
Object.defineProperty(document, "fullscreenElement", {
  writable: true,
  value: null,
});
Element.prototype.requestFullscreen = vi.fn().mockResolvedValue(undefined);
document.exitFullscreen = vi.fn().mockResolvedValue(undefined);
Element.prototype.scrollIntoView = vi.fn();

// Mock HTMLMediaElement methods and properties
let _currentTime = 0;
let _duration = 120;
let _volume = 1;
let _muted = false;
let _paused = true;
let _playbackRate = 1;

Object.defineProperty(HTMLMediaElement.prototype, "playbackRate", {
  configurable: true,
  get: () => _playbackRate,
  set: function (this: HTMLMediaElement, val: number) {
    _playbackRate = val;
    this.dispatchEvent(new Event("ratechange"));
  },
});

Object.defineProperty(HTMLMediaElement.prototype, "play", {
  configurable: true,
  writable: true,
  value: vi.fn().mockImplementation(function (this: HTMLMediaElement) {
    _paused = false;
    this.dispatchEvent(new Event("play"));
    this.dispatchEvent(new Event("playing"));
    return Promise.resolve();
  }),
});

Object.defineProperty(HTMLMediaElement.prototype, "pause", {
  configurable: true,
  writable: true,
  value: vi.fn().mockImplementation(function (this: HTMLMediaElement) {
    _paused = true;
    this.dispatchEvent(new Event("pause"));
  }),
});

Object.defineProperty(HTMLMediaElement.prototype, "load", {
  configurable: true,
  writable: true,
  value: vi.fn().mockImplementation(function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event("loadedmetadata"));
  }),
});

Object.defineProperty(HTMLMediaElement.prototype, "duration", {
  configurable: true,
  get: () => _duration,
  set: (val: number) => {
    _duration = val;
  },
});

Object.defineProperty(HTMLMediaElement.prototype, "currentTime", {
  configurable: true,
  get: () => _currentTime,
  set: function (this: HTMLMediaElement, val: number) {
    _currentTime = val;
    this.dispatchEvent(new Event("timeupdate"));
  },
});

Object.defineProperty(HTMLMediaElement.prototype, "volume", {
  configurable: true,
  get: () => _volume,
  set: function (this: HTMLMediaElement, val: number) {
    _volume = val;
    this.dispatchEvent(new Event("volumechange"));
  },
});

Object.defineProperty(HTMLMediaElement.prototype, "muted", {
  configurable: true,
  get: () => _muted,
  set: function (this: HTMLMediaElement, val: boolean) {
    _muted = Boolean(val);
    this.dispatchEvent(new Event("volumechange"));
  },
});

Object.defineProperty(HTMLMediaElement.prototype, "paused", {
  configurable: true,
  get: () => _paused,
  set: (val: boolean) => {
    _paused = val;
  },
});

Object.defineProperty(HTMLMediaElement.prototype, "buffered", {
  configurable: true,
  get: () => ({
    length: 1,
    start: () => 0,
    end: () => 60,
  }),
});
