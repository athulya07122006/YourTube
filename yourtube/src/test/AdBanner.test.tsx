import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import AdBanner from "@/components/AdBanner";
import axiosInstance from "@/lib/axiosinstance";

let mockUser: any = null;

// Mock AuthContext
vi.mock("@/lib/AuthContext", () => ({
  useUser: () => ({
    user: mockUser,
  }),
}));

// Mock axiosInstance
vi.mock("@/lib/axiosinstance", () => ({
  default: {
    get: vi.fn(),
  },
}));

describe("AdBanner Component (Plan-Based Advertisement Control)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUser = null;
  });

  it("renders ad banner for unauthenticated users (defaults to free policy)", async () => {
    mockUser = null;
    render(<AdBanner />);

    await waitFor(() => {
      expect(
        screen.getByText("Go 100% Ad-Free with YourTube Silver or Gold")
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: /upgrade now/i })
      ).toHaveAttribute("href", "/premium");
    });
  });

  it("renders ad banner for users on the Free subscription plan", async () => {
    mockUser = { _id: "user_free_1", plan: "free" };
    (axiosInstance.get as any).mockResolvedValue({
      data: {
        success: true,
        effectivePlan: "free",
        hasActiveSubscription: false,
      },
    });

    render(<AdBanner />);

    await waitFor(() => {
      expect(
        screen.getByText("Go 100% Ad-Free with YourTube Silver or Gold")
      ).toBeInTheDocument();
    });
    expect(axiosInstance.get).toHaveBeenCalledWith("/subscription/me");
  });

  it("renders ad banner for users on the Bronze subscription plan", async () => {
    mockUser = { _id: "user_bronze_1", plan: "bronze" };
    (axiosInstance.get as any).mockResolvedValue({
      data: {
        success: true,
        effectivePlan: "bronze",
        hasActiveSubscription: true,
      },
    });

    render(<AdBanner />);

    await waitFor(() => {
      expect(
        screen.getByText("Go 100% Ad-Free with YourTube Silver or Gold")
      ).toBeInTheDocument();
    });
  });

  it("suppresses ad banner completely for users on the Silver subscription plan", async () => {
    mockUser = { _id: "user_silver_1", plan: "silver" };
    (axiosInstance.get as any).mockResolvedValue({
      data: {
        success: true,
        effectivePlan: "silver",
        hasActiveSubscription: true,
      },
    });

    const { container } = render(<AdBanner />);

    await waitFor(() => {
      expect(
        screen.queryByText("Go 100% Ad-Free with YourTube Silver or Gold")
      ).not.toBeInTheDocument();
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("suppresses ad banner completely for users on the Gold subscription plan", async () => {
    mockUser = { _id: "user_gold_1", plan: "gold" };
    (axiosInstance.get as any).mockResolvedValue({
      data: {
        success: true,
        effectivePlan: "gold",
        hasActiveSubscription: true,
      },
    });

    const { container } = render(<AdBanner />);

    await waitFor(() => {
      expect(
        screen.queryByText("Go 100% Ad-Free with YourTube Silver or Gold")
      ).not.toBeInTheDocument();
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("falls back to free plan behavior when subscription API fails", async () => {
    mockUser = { _id: "user_offline_1" }; // missing plan field
    (axiosInstance.get as any).mockRejectedValue(new Error("Network Failure"));

    render(<AdBanner />);

    await waitFor(() => {
      expect(
        screen.getByText("Go 100% Ad-Free with YourTube Silver or Gold")
      ).toBeInTheDocument();
    });
  });

  it("dismisses the ad banner when user clicks the dismiss close button", async () => {
    mockUser = { _id: "user_dismiss_1", plan: "free" };
    (axiosInstance.get as any).mockResolvedValue({
      data: { effectivePlan: "free" },
    });

    const { container } = render(<AdBanner />);

    await waitFor(() => {
      expect(
        screen.getByText("Go 100% Ad-Free with YourTube Silver or Gold")
      ).toBeInTheDocument();
    });

    const dismissBtn = screen.getByTitle("Dismiss promo");
    fireEvent.click(dismissBtn);

    await waitFor(() => {
      expect(
        screen.queryByText("Go 100% Ad-Free with YourTube Silver or Gold")
      ).not.toBeInTheDocument();
      expect(container).toBeEmptyDOMElement();
    });
  });
});
