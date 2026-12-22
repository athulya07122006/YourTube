import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import VerifyLoginPage from "@/pages/verify-login";
import axiosInstance from "@/lib/axiosinstance";
import { mockReplace, mockPush } from "@/test/setup";

const mockCompleteOtpVerification = vi.fn();
const mockLogout = vi.fn();

vi.mock("@/lib/AuthContext", () => ({
  useUser: () => ({
    user: null,
    loading: false,
    completeOtpVerification: mockCompleteOtpVerification,
    logout: mockLogout,
  }),
}));

vi.mock("@/lib/axiosinstance", () => ({
  default: {
    post: vi.fn(),
    get: vi.fn(),
  },
}));

describe("VerifyLoginPage (Enhanced OTP Error Handling & User Recovery)", () => {
  const sampleChallenge = {
    challengeId: "test-challenge-uuid-1234",
    deliveryMethod: "email",
    maskedDestination: "t***r@example.com",
    expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    cooldownSeconds: 60,
    deviceMetadata: {
      deviceName: "Chrome on macOS",
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    sessionStorage.setItem("otp_challenge", JSON.stringify(sampleChallenge));
  });

  it("renders the 6-digit OTP inputs, device info, masked destination, and expiration timer without location UI", () => {
    render(<VerifyLoginPage />);

    expect(screen.getByText("TWO-STEP LOGIN VERIFICATION")).toBeInTheDocument();
    expect(screen.getByText("Verify Your Identity")).toBeInTheDocument();
    expect(screen.getByText(/t\*\*\*r@example\.com/)).toBeInTheDocument();
    expect(screen.getByText("Chrome on macOS")).toBeInTheDocument();
    expect(screen.queryByText(/Approx\. Location/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/new location/i)).not.toBeInTheDocument();

    const inputs = screen.getAllByRole("textbox");
    expect(inputs).toHaveLength(6);
    expect(screen.getByText(/Expires in:/)).toBeInTheDocument();
  });

  it("shows 'Please enter the OTP.' when verify is submitted without entering code", async () => {
    render(<VerifyLoginPage />);

    const form = screen.getByRole("button", { name: /Verify & Trust Device/i }).closest("form");
    expect(form).not.toBeNull();
    fireEvent.submit(form!);

    await waitFor(() => {
      expect(screen.getByText("Please enter the OTP.")).toBeInTheDocument();
    });
  });

  it("shows 'Incorrect OTP. Please try again.' when fewer than 6 digits are entered", async () => {
    render(<VerifyLoginPage />);

    const inputs = screen.getAllByRole("textbox");
    fireEvent.change(inputs[0], { target: { value: "1" } });
    fireEvent.change(inputs[1], { target: { value: "2" } });
    fireEvent.change(inputs[2], { target: { value: "3" } });

    const form = screen.getByRole("button", { name: /Verify & Trust Device/i }).closest("form");
    fireEvent.submit(form!);

    await waitFor(() => {
      expect(screen.getByText("Incorrect OTP. Please try again.")).toBeInTheDocument();
    });
  });

  it("clears error message immediately as soon as the user starts correcting digits", async () => {
    render(<VerifyLoginPage />);

    // Trigger an error first
    const form = screen.getByRole("button", { name: /Verify & Trust Device/i }).closest("form");
    fireEvent.submit(form!);

    await waitFor(() => {
      expect(screen.getByText("Please enter the OTP.")).toBeInTheDocument();
    });

    // User types in the first input box
    const inputs = screen.getAllByRole("textbox");
    fireEvent.change(inputs[0], { target: { value: "5" } });

    // Error must be removed immediately
    expect(screen.queryByText("Please enter the OTP.")).not.toBeInTheDocument();
  });

  it("preserves entered digits on error so user does not need to retype everything", async () => {
    vi.mocked(axiosInstance.post).mockRejectedValueOnce({
      response: {
        status: 400,
        data: { message: "Incorrect OTP. Please try again." },
      },
    });

    render(<VerifyLoginPage />);

    const inputs = screen.getAllByRole("textbox") as HTMLInputElement[];
    const digits = ["1", "2", "3", "4", "5", "6"];
    digits.forEach((d, i) => {
      fireEvent.change(inputs[i], { target: { value: d } });
    });

    const verifyBtn = screen.getByRole("button", { name: /Verify & Trust Device/i });
    fireEvent.click(verifyBtn);

    await waitFor(() => {
      expect(screen.getByText("Incorrect OTP. Please try again.")).toBeInTheDocument();
    });

    // Digits must be preserved
    inputs.forEach((input, i) => {
      expect(input.value).toBe(digits[i]);
    });
  });

  it("displays network failure message when connection is lost", async () => {
    vi.mocked(axiosInstance.post).mockRejectedValueOnce({
      code: "ERR_NETWORK",
      message: "Network Error",
    });

    render(<VerifyLoginPage />);

    const inputs = screen.getAllByRole("textbox");
    ["1", "2", "3", "4", "5", "6"].forEach((d, i) => {
      fireEvent.change(inputs[i], { target: { value: d } });
    });

    const verifyBtn = screen.getByRole("button", { name: /Verify & Trust Device/i });
    fireEvent.click(verifyBtn);

    await waitFor(() => {
      expect(screen.getByText("Something went wrong. Please check your connection and try again.")).toBeInTheDocument();
    });
  });

  it("displays 'Too many incorrect attempts. Please try again later.' when rate limited (429)", async () => {
    vi.mocked(axiosInstance.post).mockRejectedValueOnce({
      response: {
        status: 429,
        data: { message: "Too many incorrect attempts. Please try again later.", isBlocked: true },
      },
    });

    render(<VerifyLoginPage />);

    const inputs = screen.getAllByRole("textbox");
    ["1", "2", "3", "4", "5", "6"].forEach((d, i) => {
      fireEvent.change(inputs[i], { target: { value: d } });
    });

    const verifyBtn = screen.getByRole("button", { name: /Verify & Trust Device/i });
    fireEvent.click(verifyBtn);

    await waitFor(() => {
      expect(screen.getByText("Too many incorrect attempts. Please try again later.")).toBeInTheDocument();
    });
  });

  it("displays 'Your OTP has expired. Please request a new one.' when OTP has expired (410)", async () => {
    vi.mocked(axiosInstance.post).mockRejectedValueOnce({
      response: {
        status: 410,
        data: { message: "Your OTP has expired. Please request a new one.", isExpired: true },
      },
    });

    render(<VerifyLoginPage />);

    const inputs = screen.getAllByRole("textbox");
    ["1", "2", "3", "4", "5", "6"].forEach((d, i) => {
      fireEvent.change(inputs[i], { target: { value: d } });
    });

    const verifyBtn = screen.getByRole("button", { name: /Verify & Trust Device/i });
    fireEvent.click(verifyBtn);

    await waitFor(() => {
      expect(screen.getByText("Your OTP has expired. Please request a new one.")).toBeInTheDocument();
    });
  });

  it("displays 'Unable to send the OTP right now. Please try again later.' on resend delivery failure", async () => {
    // Challenge with cooldown expired
    sessionStorage.setItem(
      "otp_challenge",
      JSON.stringify({
        ...sampleChallenge,
        cooldownSeconds: 0,
      })
    );

    vi.mocked(axiosInstance.post).mockRejectedValueOnce({
      response: {
        status: 503,
        data: { message: "Unable to send the OTP right now. Please try again later." },
      },
    });

    render(<VerifyLoginPage />);

    const resendBtn = screen.getByRole("button", { name: /Resend Code/i });
    fireEvent.click(resendBtn);

    await waitFor(() => {
      expect(screen.getByText("Unable to send the OTP right now. Please try again later.")).toBeInTheDocument();
    });
  });

  it("completes verification and redirects when valid OTP is submitted", async () => {
    const mockUser = { _id: "user_123", email: "t***r@example.com", name: "Tester" };
    vi.mocked(axiosInstance.post).mockResolvedValueOnce({
      data: {
        success: true,
        user: mockUser,
      },
    });

    render(<VerifyLoginPage />);

    const inputs = screen.getAllByRole("textbox");
    ["1", "2", "3", "4", "5", "6"].forEach((d, i) => {
      fireEvent.change(inputs[i], { target: { value: d } });
    });

    const verifyBtn = screen.getByRole("button", { name: /Verify & Trust Device/i });
    fireEvent.click(verifyBtn);

    await waitFor(() => {
      expect(mockCompleteOtpVerification).toHaveBeenCalledWith(mockUser);
      expect(mockReplace).toHaveBeenCalledWith("/");
    });
  });
});
