import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import Header from "@/components/Header";
import Sidebar from "@/components/Sidebar";
import { SidebarProvider } from "@/lib/SidebarContext";
import WatchPartyRoomPage from "@/pages/watch-party/[id]/index";
import axiosInstance from "@/lib/axiosinstance";
import { mockPush, setMockRouterQuery } from "@/test/setup";

let mockUser: any = {
  _id: "user_test_1",
  name: "Responsive Tester",
  email: "tester@example.com",
  image: "https://example.com/tester.jpg",
  plan: "free",
};

// Mock AuthContext
vi.mock("@/lib/AuthContext", () => ({
  useUser: () => ({
    user: mockUser,
    loading: false,
    logout: vi.fn(),
    handlegooglesignin: vi.fn(),
  }),
}));

// Mock axiosInstance
vi.mock("@/lib/axiosinstance", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

// Mock socket.io-client
vi.mock("socket.io-client", () => ({
  io: () => ({
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    id: "socket_test_123",
  }),
}));

// Mock navigator.mediaDevices
if (typeof navigator !== "undefined") {
  Object.defineProperty(navigator, "mediaDevices", {
    writable: true,
    value: {
      getUserMedia: vi.fn().mockResolvedValue({
        getTracks: () => [{ stop: vi.fn(), id: "track_1" }],
        getVideoTracks: () => [{ stop: vi.fn(), id: "track_v" }],
        getAudioTracks: () => [{ stop: vi.fn(), id: "track_a" }],
      }),
      getDisplayMedia: vi.fn().mockResolvedValue({
        getTracks: () => [{ stop: vi.fn(), id: "screen_1" }],
        getVideoTracks: () => [{ stop: vi.fn(), id: "screen_v", onended: null }],
      }),
    },
  });
}

describe("Phase 1 Responsive Components - Header & Sidebar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setMockRouterQuery({});
  });

  it("opens mobile navigation drawer when hamburger button is clicked in header", async () => {
    render(
      <SidebarProvider>
        <Header />
        <Sidebar />
      </SidebarProvider>
    );

    // Drawer should initially not be in document
    expect(screen.queryByLabelText("Close navigation menu")).not.toBeInTheDocument();

    // Find and click hamburger menu button
    const hamburgerBtn = screen.getByRole("button", {
      name: /toggle navigation menu/i,
    });
    fireEvent.click(hamburgerBtn);

    // Mobile drawer should be rendered with close button and nav links
    await waitFor(() => {
      expect(screen.getByLabelText("Close navigation menu")).toBeInTheDocument();
    });

    const drawer = screen.getByLabelText("Close navigation menu").closest("div.fixed.inset-y-0") as HTMLElement;
    expect(drawer).toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: /^home$/i })).toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: /^explore$/i })).toBeInTheDocument();
  });

  it("closes the mobile drawer when a navigation link is clicked", async () => {
    render(
      <SidebarProvider>
        <Header />
        <Sidebar />
      </SidebarProvider>
    );

    // Open drawer
    fireEvent.click(screen.getByRole("button", { name: /toggle navigation menu/i }));
    await waitFor(() => {
      expect(screen.getByLabelText("Close navigation menu")).toBeInTheDocument();
    });

    const drawer = screen.getByLabelText("Close navigation menu").closest("div.fixed.inset-y-0") as HTMLElement;
    const homeBtnInDrawer = within(drawer).getByRole("button", { name: /^home$/i });
    fireEvent.click(homeBtnInDrawer);

    // Drawer closes
    await waitFor(() => {
      expect(screen.queryByLabelText("Close navigation menu")).not.toBeInTheDocument();
    });
  });

  it("closes the mobile drawer when Escape key is pressed", async () => {
    render(
      <SidebarProvider>
        <Header />
        <Sidebar />
      </SidebarProvider>
    );

    // Open drawer
    fireEvent.click(screen.getByRole("button", { name: /toggle navigation menu/i }));
    await waitFor(() => {
      expect(screen.getByLabelText("Close navigation menu")).toBeInTheDocument();
    });

    // Press Escape
    fireEvent.keyDown(window, { key: "Escape" });

    // Drawer closes
    await waitFor(() => {
      expect(screen.queryByLabelText("Close navigation menu")).not.toBeInTheDocument();
    });
  });

  it("closes the mobile drawer when clicking the backdrop overlay", async () => {
    const { container } = render(
      <SidebarProvider>
        <Header />
        <Sidebar />
      </SidebarProvider>
    );

    // Open drawer
    fireEvent.click(screen.getByRole("button", { name: /toggle navigation menu/i }));
    await waitFor(() => {
      expect(screen.getByLabelText("Close navigation menu")).toBeInTheDocument();
    });

    // Find backdrop overlay
    const backdrop = container.querySelector(".bg-black\\/60");
    expect(backdrop).toBeInTheDocument();

    if (backdrop) {
      fireEvent.click(backdrop);
    }

    // Drawer closes
    await waitFor(() => {
      expect(screen.queryByLabelText("Close navigation menu")).not.toBeInTheDocument();
    });
  });

  it("opens expandable mobile search and submits a search query routing to /search", async () => {
    render(
      <SidebarProvider>
        <Header />
      </SidebarProvider>
    );

    // Find and click mobile search trigger icon
    const openSearchBtn = screen.getByRole("button", { name: /open search/i });
    fireEvent.click(openSearchBtn);

    // Expandable mobile search interface should appear
    await waitFor(() => {
      expect(screen.getByPlaceholderText("Search YourTube")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /close search/i })).toBeInTheDocument();
    });

    // Type search term
    const searchInput = screen.getByPlaceholderText("Search YourTube");
    fireEvent.change(searchInput, { target: { value: "Next.js tutorials" } });

    // Submit search
    const submitSearchBtn = screen.getByRole("button", { name: /submit search/i });
    fireEvent.click(submitSearchBtn);

    expect(mockPush).toHaveBeenCalledWith("/search?q=Next.js%20tutorials");

    // After submitting, mobile search closes
    await waitFor(() => {
      expect(screen.queryByPlaceholderText("Search YourTube")).not.toBeInTheDocument();
    });
  });

  it("toggles mobile drawer closed -> open -> closed -> open repeatedly via hamburger button", async () => {
    render(
      <SidebarProvider>
        <Header />
        <Sidebar />
      </SidebarProvider>
    );

    const hamburgerBtn = screen.getByRole("button", { name: /toggle navigation menu/i });
    expect(screen.queryByLabelText("Close navigation menu")).not.toBeInTheDocument();

    // Closed -> Open
    fireEvent.click(hamburgerBtn);
    await waitFor(() => {
      expect(screen.getByLabelText("Close navigation menu")).toBeInTheDocument();
    });

    // Open -> Closed
    fireEvent.click(hamburgerBtn);
    await waitFor(() => {
      expect(screen.queryByLabelText("Close navigation menu")).not.toBeInTheDocument();
    });

    // Closed -> Open
    fireEvent.click(hamburgerBtn);
    await waitFor(() => {
      expect(screen.getByLabelText("Close navigation menu")).toBeInTheDocument();
    });

    // Open -> Closed
    fireEvent.click(hamburgerBtn);
    await waitFor(() => {
      expect(screen.queryByLabelText("Close navigation menu")).not.toBeInTheDocument();
    });
  });

  it("toggles desktop sidebar open -> closed -> open -> closed repeatedly and keeps navigation working", async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(min-width: 768px)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      render(
        <SidebarProvider>
          <Header />
          <Sidebar />
        </SidebarProvider>
      );

      const hamburgerBtn = screen.getByRole("button", { name: /toggle navigation menu/i });
      const desktopSidebar = screen.getByLabelText("Sidebar navigation");

      // Initially open on desktop, without triggering mobile overlay drawer
      await waitFor(() => {
        expect(hamburgerBtn).toHaveAttribute("aria-expanded", "true");
      });
      expect(desktopSidebar).toHaveAttribute("data-state", "open");
      expect(desktopSidebar.className).toContain("md:block");
      expect(screen.queryByLabelText("Close navigation menu")).not.toBeInTheDocument();

      // Click 1: Open -> Closed
      fireEvent.click(hamburgerBtn);
      await waitFor(() => {
        expect(hamburgerBtn).toHaveAttribute("aria-expanded", "false");
      });
      expect(desktopSidebar).toHaveAttribute("data-state", "closed");
      expect(desktopSidebar).toHaveAttribute("aria-hidden", "true");
      expect(desktopSidebar.className).not.toContain("md:block");
      expect(desktopSidebar.className).toContain("hidden");

      // Click 2: Closed -> Open
      fireEvent.click(hamburgerBtn);
      await waitFor(() => {
        expect(hamburgerBtn).toHaveAttribute("aria-expanded", "true");
      });
      expect(desktopSidebar).toHaveAttribute("data-state", "open");
      expect(desktopSidebar.className).toContain("md:block");

      // Click 3: Open -> Closed
      fireEvent.click(hamburgerBtn);
      expect(desktopSidebar).toHaveAttribute("data-state", "closed");

      // Click 4: Closed -> Open
      fireEvent.click(hamburgerBtn);
      expect(desktopSidebar).toHaveAttribute("data-state", "open");

      // Navigation link inside desktop sidebar stays mounted & keeps desktop sidebar open
      const studioBtn = within(desktopSidebar).getByRole("button", { name: /creator studio/i });
      expect(studioBtn.closest("a")).toHaveAttribute("href", "/studio");
      fireEvent.click(studioBtn);
      expect(desktopSidebar).toHaveAttribute("data-state", "open");
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});

describe("Phase 1 Responsive Components - Mobile Watch Party Tabs", () => {
  const mockParty = {
    _id: "wp_room_1",
    partyId: "wp_room_1",
    title: "Awesome Community Watch Party",
    inviteCode: "PARTY99",
    status: "active",
    host: {
      _id: "user_test_1",
      name: "Responsive Tester",
    },
    video: {
      _id: "vid_wp_1",
      videotitle: "Stream Video",
      filepath: "uploads/stream.mp4",
    },
    participants: [
      {
        user: { _id: "user_test_1", name: "Responsive Tester" },
        role: "host",
        joinedAt: new Date().toISOString(),
      },
    ],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    setMockRouterQuery({ id: "wp_room_1" });

    (axiosInstance.get as any).mockImplementation((url: string) => {
      if (url.includes("/messages")) {
        return Promise.resolve({
          data: {
            success: true,
            messages: [],
          },
        });
      }
      return Promise.resolve({
        data: {
          success: true,
          party: mockParty,
        },
      });
    });
  });

  it("renders mobile tab switcher with Video, Chat, and Participants tabs", async () => {
    render(<WatchPartyRoomPage />);

    await waitFor(() => {
      expect(screen.getByText("Awesome Community Watch Party")).toBeInTheDocument();
    });

    // Check that all 3 tabs are present
    const videoTab = screen.getByRole("button", { name: /view video presentation/i });
    const chatTab = screen.getByRole("button", { name: /view live chat/i });
    const participantsTab = screen.getByRole("button", { name: /view participants/i });

    expect(videoTab).toBeInTheDocument();
    expect(chatTab).toBeInTheDocument();
    expect(participantsTab).toBeInTheDocument();
  });

  it("switches mobile tabs between video, chat, and participants while keeping DOM mounted", async () => {
    const { container } = render(<WatchPartyRoomPage />);

    await waitFor(() => {
      expect(screen.getByText("Awesome Community Watch Party")).toBeInTheDocument();
    });

    const videoTab = screen.getByRole("button", { name: /view video presentation/i });
    const chatTab = screen.getByRole("button", { name: /view live chat/i });
    const participantsTab = screen.getByRole("button", { name: /view participants/i });

    // Switch to Chat tab
    fireEvent.click(chatTab);
    expect(chatTab).toHaveClass("bg-red-600");

    // Switch to Participants tab
    fireEvent.click(participantsTab);
    expect(participantsTab).toHaveClass("bg-red-600");

    // Switch back to Video tab
    fireEvent.click(videoTab);
    expect(videoTab).toHaveClass("bg-red-600");

    // Verify video elements remain mounted throughout tab switches (for WebRTC & playback)
    const videoElements = container.querySelectorAll("video");
    expect(videoElements.length).toBeGreaterThan(0);
  });
});
