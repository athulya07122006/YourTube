import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import WatchPartyRoomPage from "@/pages/watch-party/[id]";
import axiosInstance from "@/lib/axiosinstance";

const mockPush = vi.fn();

vi.mock("next/router", () => ({
  useRouter: () => ({
    query: { id: "party-ended-123" },
    push: mockPush,
  }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: any) => <a href={href}>{children}</a>,
}));

vi.mock("@/lib/AuthContext", () => ({
  useUser: () => ({
    user: { _id: "user_1", name: "Viewer One", email: "viewer@example.com" },
    loading: false,
  }),
}));

vi.mock("@/lib/axiosinstance", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock("socket.io-client", () => ({
  io: vi.fn(() => ({
    on: vi.fn(),
    emit: vi.fn(),
    disconnect: vi.fn(),
  })),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe("Watch Party Ended / Missing Video Reload State", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("displays ended Watch Party unavailable screen when reloaded with status='ended'", async () => {
    (axiosInstance.get as any).mockImplementation((url: string) => {
      if (url === "/watch-party/party-ended-123") {
        return Promise.resolve({
          data: {
            success: true,
            party: {
              partyId: "party-ended-123",
              inviteCode: "ABC123",
              status: "ended",
              host: { _id: "host_1", name: "Host" },
              video: { _id: "vid_1", videotitle: "Deleted Soon" },
              participants: [],
            },
          },
        });
      }
      return Promise.resolve({ data: { success: true, messages: [] } });
    });

    render(<WatchPartyRoomPage />);

    await waitFor(() => {
      expect(screen.getByText("Watch Party Unavailable")).toBeInTheDocument();
      expect(screen.getByText("This Watch Party session has ended.")).toBeInTheDocument();
      expect(document.querySelector("video")).not.toBeInTheDocument();
    });
  });

  it("displays missing video unavailable screen when reloaded and party.video is null", async () => {
    (axiosInstance.get as any).mockImplementation((url: string) => {
      if (url === "/watch-party/party-ended-123") {
        return Promise.resolve({
          data: {
            success: true,
            party: {
              partyId: "party-ended-123",
              inviteCode: "ABC123",
              status: "active",
              host: { _id: "host_1", name: "Host" },
              video: null,
              participants: [],
            },
          },
        });
      }
      return Promise.resolve({ data: { success: true, messages: [] } });
    });

    render(<WatchPartyRoomPage />);

    await waitFor(() => {
      expect(screen.getByText("Watch Party Unavailable")).toBeInTheDocument();
      expect(
        screen.getByText("This Watch Party is unavailable because its video was removed.")
      ).toBeInTheDocument();
      expect(document.querySelector("video")).not.toBeInTheDocument();
    });
  });
});
