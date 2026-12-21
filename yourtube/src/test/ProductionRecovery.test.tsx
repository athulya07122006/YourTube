import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { UserProvider, useUser } from "@/lib/AuthContext";
import axiosInstance from "@/lib/axiosinstance";
import VerifyLoginPage from "@/pages/verify-login";
import VideoPlayer from "@/components/Videopplayer";
import VideoUploader from "@/components/VideoUploader";
import { toast } from "sonner";

const { mockSignInWithPopup, mockOnAuthStateChanged, authCallbacks, mockRouter } = vi.hoisted(() => ({
  mockSignInWithPopup: vi.fn(),
  mockOnAuthStateChanged: vi.fn(),
  authCallbacks: [] as Array<(user: any) => void>,
  mockRouter: { replace: vi.fn(), push: vi.fn() },
}));

vi.mock("firebase/auth", () => ({
  onAuthStateChanged: (...args: any[]) => mockOnAuthStateChanged(...args),
  signInWithPopup: (...args: any[]) => mockSignInWithPopup(...args),
  signOut: vi.fn().mockResolvedValue(undefined),
  GoogleAuthProvider: vi.fn(),
  getAuth: vi.fn(() => ({ currentUser: null })),
}));

vi.mock("@/lib/firebase", () => ({
  auth: { currentUser: null },
  provider: {},
}));

vi.mock("next/router", () => ({
  useRouter: () => mockRouter,
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock("@/lib/videoUrl", () => ({
  getVideoUrl: (path?: string) => (path ? `http://localhost:5000/${path}` : "/placeholder.mp4"),
  getVideoThumbnailUrl: (path?: string) => (path ? `http://localhost:5000/${path}` : "/thumb.jpg"),
}));

describe("Production Recovery Regression Tests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authCallbacks.length = 0;
    localStorage.clear();
    sessionStorage.clear();

    mockOnAuthStateChanged.mockImplementation((_auth: any, cb: (user: any) => void) => {
      authCallbacks.push(cb);
      return vi.fn();
    });
  });

  it("attaches x-device-id and cached yourtube_token fallback before auth.currentUser hydrates", async () => {
    localStorage.setItem("yourtube_device_id", "device-xyz-987");
    localStorage.setItem("yourtube_token", "cached-firebase-jwt-987");

    const handlers = (axiosInstance.interceptors.request as any).handlers;
    const fulfilled = handlers[handlers.length - 1].fulfilled;
    const config = await fulfilled({ headers: {} });

    expect(config.headers["x-device-id"]).toBe("device-xyz-987");
    expect(config.headers.Authorization).toBe("Bearer cached-firebase-jwt-987");
  });

  it("deduplicates concurrent signInWithPopup and onAuthStateChanged requests", async () => {
    const postSpy = vi.spyOn(axiosInstance, "post").mockImplementation(async (url: string) => {
      if (url === "/user/login") {
        return { data: { result: { _id: "u1", email: "user@example.com", name: "User" } } };
      }
      if (url === "/auth/login-security/check") {
        return {
          data: {
            status: "trusted",
            deviceId: "trusted-dev-001",
            user: { _id: "u1", email: "user@example.com", name: "User" },
          },
        };
      }
      return { data: {} };
    });

    const fakeFirebaseUser = {
      uid: "firebase-uid-1",
      email: "user@example.com",
      displayName: "User",
      photoURL: "https://example.com/avatar.png",
      getIdToken: vi.fn().mockResolvedValue("fake-id-token"),
    };

    mockSignInWithPopup.mockImplementation(async () => {
      // Simulate Firebase firing onAuthStateChanged while popup resolves
      for (const cb of authCallbacks) {
        await cb(fakeFirebaseUser);
      }
      return { user: fakeFirebaseUser };
    });

    function SignInHarness() {
      const { handlegooglesignin, user } = useUser();
      return (
        <div>
          <button onClick={handlegooglesignin}>Sign In</button>
          <span data-testid="signed-user">{user?.email || "none"}</span>
        </div>
      );
    }

    render(
      <UserProvider>
        <SignInHarness />
      </UserProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    });

    await waitFor(() => {
      expect(screen.getByTestId("signed-user")).toHaveTextContent("user@example.com");
    });

    // Simulate a late onAuthStateChanged tick right after popup completion
    await act(async () => {
      for (const cb of authCallbacks) {
        await cb(fakeFirebaseUser);
      }
    });

    const loginCalls = postSpy.mock.calls.filter(([url]) => url === "/user/login");
    const secCalls = postSpy.mock.calls.filter(([url]) => url === "/auth/login-security/check");

    expect(loginCalls).toHaveLength(1);
    expect(secCalls).toHaveLength(1);
    expect(localStorage.getItem("yourtube_device_id")).toBe("trusted-dev-001");

    postSpy.mockRestore();
  });

  it("surfaces readable toast error when Google sign-in popup is closed", async () => {
    mockSignInWithPopup.mockRejectedValue({
      code: "auth/popup-closed-by-user",
      message: "Firebase: Error (auth/popup-closed-by-user).",
    });

    function SignInHarness() {
      const { handlegooglesignin } = useUser();
      return <button onClick={handlegooglesignin}>Sign In</button>;
    }

    render(
      <UserProvider>
        <SignInHarness />
      </UserProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    });

    expect(toast.error).toHaveBeenCalledWith("Sign-in was cancelled before completion.");
  });

  it("does not claim OTP was sent when emailSent is false on verify-login", async () => {
    sessionStorage.setItem(
      "otp_challenge",
      JSON.stringify({
        challengeId: "chal-fail-1",
        deliveryMethod: "email",
        maskedDestination: "u***@example.com",
        expiresAt: new Date(Date.now() + 300000).toISOString(),
        cooldownSeconds: 60,
        emailSent: false,
        deliveryFailed: true,
      })
    );

    render(
      <UserProvider>
        <VerifyLoginPage />
      </UserProvider>
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Unable to send the OTP right now\. Please try again later\./i)
      ).toBeInTheDocument();
    });

    expect(screen.queryByText(/Code sent to/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Resend Code/i })).toBeEnabled();
  });

  it("handles 503 otp_delivery_failed cleanly during Google sign-in without false trusted session", async () => {
    localStorage.setItem("user", JSON.stringify({ _id: "stale", email: "stale@example.com" }));

    const postSpy = vi.spyOn(axiosInstance, "post").mockImplementation(async (url: string) => {
      if (url === "/user/login") {
        return { data: { result: { _id: "u2", email: "signer@example.com", name: "Signer" } } };
      }
      if (url === "/auth/login-security/check") {
        const err: any = new Error("Service Unavailable");
        err.response = {
          status: 503,
          data: {
            status: "otp_delivery_failed",
            success: false,
            requiresOtp: true,
            deliveryFailed: true,
            emailSent: false,
            challengeId: "chal-503-retry",
            deviceId: "dev-503-001",
            maskedDestination: "s***@example.com",
            message: "Unable to send the OTP right now. Please try again later.",
          },
        };
        throw err;
      }
      return { data: {} };
    });

    const fakeFirebaseUser = {
      uid: "firebase-uid-503",
      email: "signer@example.com",
      displayName: "Signer",
      photoURL: "https://example.com/avatar.png",
      getIdToken: vi.fn().mockResolvedValue("fake-id-token-503"),
    };

    mockSignInWithPopup.mockResolvedValue({ user: fakeFirebaseUser });

    function SignInHarness() {
      const { handlegooglesignin, user } = useUser();
      return (
        <div>
          <button onClick={handlegooglesignin}>Sign In</button>
          <span data-testid="signed-user-503">{user?.email || "none"}</span>
        </div>
      );
    }

    render(
      <UserProvider>
        <SignInHarness />
      </UserProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    });

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Unable to send the OTP right now. Please try again later."
      );
    });

    expect(screen.getByTestId("signed-user-503")).toHaveTextContent("none");
    expect(localStorage.getItem("user")).toBeNull();
    expect(localStorage.getItem("yourtube_device_id")).toBe("dev-503-001");

    const storedChallenge = JSON.parse(sessionStorage.getItem("otp_challenge") || "{}");
    expect(storedChallenge.challengeId).toBe("chal-503-retry");
    expect(storedChallenge.deliveryFailed).toBe(true);
    expect(storedChallenge.emailSent).toBe(false);

    postSpy.mockRestore();
  });

  it("allows immediate resend recovery on verify-login and updates destination cleanly", async () => {
    sessionStorage.setItem(
      "otp_challenge",
      JSON.stringify({
        challengeId: "chal-retry-1",
        deliveryMethod: "email",
        maskedDestination: "u***@example.com",
        expiresAt: new Date(Date.now() + 300000).toISOString(),
        cooldownSeconds: 0,
        emailSent: false,
        deliveryFailed: true,
        deliveryError: "Unable to send the OTP right now. Please try again later.",
      })
    );

    const postSpy = vi.spyOn(axiosInstance, "post").mockImplementation(async (url: string) => {
      if (url === "/auth/otp/send") {
        return {
          data: {
            success: true,
            emailSent: true,
            maskedDestination: "v***@gmail.com",
            expiresAt: new Date(Date.now() + 300000).toISOString(),
          },
        };
      }
      return { data: {} };
    });

    render(
      <UserProvider>
        <VerifyLoginPage />
      </UserProvider>
    );

    const resendBtn = await screen.findByRole("button", { name: /Resend Code/i });
    expect(resendBtn).toBeEnabled();

    await act(async () => {
      fireEvent.click(resendBtn);
    });

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("New verification code sent to v***@gmail.com");
      expect(screen.getByText(/v\*\*\*@gmail\.com/i)).toBeInTheDocument();
    });

    expect(
      screen.queryByText(/Unable to send the OTP right now\. Please try again later\./i)
    ).not.toBeInTheDocument();

    postSpy.mockRestore();
  });

  it("skips broken ad video cleanly when ad video emits error event", async () => {
    const getSpy = vi.spyOn(axiosInstance, "get").mockResolvedValue({
      data: {
        success: true,
        plan: "free",
        adFree: false,
        shouldShowAds: true,
        preRoll: {
          id: "ad_broken_1",
          type: "pre-roll",
          title: "Broken Ad",
          advertiser: "Sponsor",
          duration: 15,
          videoUrl: "uploads/missing-ad.mp4",
          skipOffset: 5,
          callToAction: "Visit",
        },
      },
    });
    const postSpy = vi.spyOn(axiosInstance, "post").mockResolvedValue({ data: { success: true } });

    render(
      <VideoPlayer
        video={{
          _id: "vid_ad_recovery",
          videotitle: "Main Recovery Video",
          filepath: "uploads/videos/main.mp4",
          isPremium: false,
          views: 10,
          videochanel: "Channel",
        }}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/Broken Ad/i)).toBeInTheDocument();
    });

    const adVideoEl = document.querySelector('video[src*="missing-ad.mp4"]') as HTMLVideoElement;
    expect(adVideoEl).toBeInTheDocument();

    fireEvent.error(adVideoEl);

    await waitFor(() => {
      expect(screen.queryByText(/Broken Ad/i)).not.toBeInTheDocument();
    });

    getSpy.mockRestore();
    postSpy.mockRestore();
  });

  it("aborts active video upload with AbortController without false success", async () => {
    let capturedSignal: AbortSignal | undefined;
    const postSpy = vi
      .spyOn(axiosInstance, "post")
      .mockImplementation((_url: string, _data: any, config?: any) => {
        capturedSignal = config?.signal;
        return new Promise((_resolve, reject) => {
          config?.signal?.addEventListener("abort", () => {
            const err: any = new Error("canceled");
            err.name = "CanceledError";
            err.code = "ERR_CANCELED";
            reject(err);
          });
        });
      });

    const onUploadSuccess = vi.fn();
    render(
      <VideoUploader
        channelId="ch_1"
        channelName="Test Channel"
        onUploadSuccess={onUploadSuccess}
      />
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const mp4File = new File(["0000ftypisom"], "cancel-me.mp4", { type: "video/mp4" });
    fireEvent.change(fileInput, { target: { files: [mp4File] } });

    const uploadBtn = screen.getByRole("button", { name: /^Upload$/i });
    fireEvent.click(uploadBtn);

    await waitFor(() => {
      expect(capturedSignal).toBeDefined();
      expect(capturedSignal?.aborted).toBe(false);
    });

    const cancelBtn = screen.getByRole("button", { name: /^Cancel$/i });
    fireEvent.click(cancelBtn);

    expect(capturedSignal?.aborted).toBe(true);
    expect(toast.error).toHaveBeenCalledWith("Your video upload has been cancelled");
    expect(toast.success).not.toHaveBeenCalled();
    expect(onUploadSuccess).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByText(/Drag and drop video files to upload/i)).toBeInTheDocument();
    });

    postSpy.mockRestore();
  });

  it("resets selected video cleanly when Cancel is clicked before upload starts", () => {
    render(<VideoUploader channelId="ch_1" channelName="Test Channel" />);

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const mp4File = new File(["0000ftypisom"], "idle-cancel.mp4", { type: "video/mp4" });
    fireEvent.change(fileInput, { target: { files: [mp4File] } });

    expect(screen.getByText("idle-cancel.mp4")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(screen.getByText(/Drag and drop video files to upload/i)).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("reads environment-driven Firebase config targeting yourtube-84e10 without old yourtube-8cda9 fallback", async () => {
    const actualFirebase = await vi.importActual<any>("@/lib/firebase");
    expect(actualFirebase.firebaseConfig.projectId).toBe("yourtube-84e10");
    expect(actualFirebase.firebaseConfig.authDomain).toBe("yourtube-84e10.firebaseapp.com");
    expect(actualFirebase.firebaseConfig.storageBucket).toBe("yourtube-84e10.firebasestorage.app");
    expect(actualFirebase.firebaseConfig.messagingSenderId).toBe("924509060523");
    expect(actualFirebase.firebaseConfig.appId).toBe("1:924509060523:web:b1d20dbbbfeab8d3bde6ee");
  });

  it("synchronizes verificationState on OTP completion and refreshVerificationStatus", async () => {
    const getSpy = vi.spyOn(axiosInstance, "get").mockImplementation(async (url: string) => {
      if (url === "/auth/verification-status") {
        return {
          data: {
            authenticated: true,
            deviceTrusted: true,
            otpVerified: true,
            locationVerified: true,
            requiresOtp: false,
            securityVerification: {
              authenticated: true,
              deviceTrusted: true,
              otpVerified: true,
              locationVerified: true,
              requiresOtp: false,
              city: "Kochi",
              state: "Kerala",
            },
            user: {
              _id: "u_ver_1",
              email: "verified.user@example.com",
              name: "Verified User",
              plan: "gold",
              otpVerified: true,
              locationVerified: true,
            },
          },
        };
      }
      return { data: {} };
    });

    function VerificationHarness() {
      const { completeOtpVerification, refreshVerificationStatus, verificationState, user } = useUser();
      return (
        <div>
          <button
            onClick={() =>
              completeOtpVerification({
                _id: "u_ver_1",
                email: "verified.user@example.com",
                locationVerified: true,
              })
            }
          >
            Complete OTP
          </button>
          <button onClick={() => refreshVerificationStatus()}>Refresh Status</button>
          <span data-testid="ver-otp">{String(Boolean(verificationState?.otpVerified))}</span>
          <span data-testid="ver-loc">{String(Boolean(verificationState?.locationVerified))}</span>
          <span data-testid="ver-plan">{user?.plan || "free"}</span>
        </div>
      );
    }

    render(
      <UserProvider>
        <VerificationHarness />
      </UserProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /complete otp/i }));
    });
    expect(screen.getByTestId("ver-otp")).toHaveTextContent("true");
    expect(screen.getByTestId("ver-loc")).toHaveTextContent("true");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /refresh status/i }));
    });
    await waitFor(() => {
      expect(screen.getByTestId("ver-plan")).toHaveTextContent("gold");
    });

    getSpy.mockRestore();
  });

  it("dispatches verification-required event on 403 requiresOtp without swallowing the rejection", async () => {
    const events: any[] = [];
    const listener = (e: Event) => events.push((e as CustomEvent).detail);
    window.addEventListener("yourtube:verification-required", listener);

    try {
      const respHandlers = (axiosInstance.interceptors.response as any).handlers;
      const rejected = respHandlers[respHandlers.length - 1].rejected;

      await expect(
        rejected({
          config: {},
          response: {
            status: 403,
            data: {
              requiresOtp: true,
              locationVerified: false,
              message: "Location could not be verified. Security verification required.",
            },
          },
        })
      ).rejects.toMatchObject({
        response: { status: 403 },
      });

      expect(events).toHaveLength(1);
      expect(events[0].requiresOtp).toBe(true);
      expect(events[0].locationVerified).toBe(false);
    } finally {
      window.removeEventListener("yourtube:verification-required", listener);
    }
  });
});
