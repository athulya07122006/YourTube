import { onAuthStateChanged, signInWithPopup, signOut } from "firebase/auth";
import { useState, createContext, useEffect, useContext, useRef, createElement } from "react";
import { provider, auth } from "./firebase";
import axiosInstance from "./axiosinstance";
import { toast } from "sonner";

const UserContext = createContext();

const getReadableSignInError = (error) => {
  const code = error?.code || "";
  if (code === "auth/popup-closed-by-user") {
    return "Sign-in was cancelled before completion.";
  }
  if (code === "auth/popup-blocked") {
    return "Sign-in pop-up was blocked by your browser. Please allow pop-ups and try again.";
  }
  if (code === "auth/network-request-failed") {
    return "Network error during sign-in. Please check your connection and try again.";
  }
  if (code === "auth/unauthorized-domain") {
    return "Sign-in is not enabled for this domain.";
  }
  return (
    error?.response?.data?.message ||
    error?.response?.data?.error ||
    error?.message ||
    "Unable to sign in right now. Please try again."
  );
};

export const UserProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [verificationState, setVerificationState] = useState(null);
  const [loading, setLoading] = useState(true);
  const popupInFlightRef = useRef(false);
  const syncPromiseRef = useRef(null);
  const lastSyncedAuthRef = useRef({ uid: null, timestamp: 0 });

  const login = (userdata) => {
    setUser(userdata);
    if (typeof window !== "undefined") {
      localStorage.setItem("user", JSON.stringify(userdata));
    }
  };

  const logout = async () => {
    setUser(null);
    setVerificationState(null);
    lastSyncedAuthRef.current = { uid: null, timestamp: 0 };
    if (typeof window !== "undefined") {
      localStorage.removeItem("user");
      localStorage.removeItem("yourtube_token");
      sessionStorage.removeItem("otp_challenge");
    }
    try {
      if (auth) {
        await signOut(auth);
      }
    } catch (error) {
      console.error("Error during sign out:", error);
    }
  };

  const completeOtpVerification = (userData, securityMeta = null) => {
    if (typeof window !== "undefined") {
      sessionStorage.removeItem("otp_challenge");
    }
    const nextVerification = securityMeta || {
      authenticated: true,
      deviceTrusted: true,
      otpVerified: userData?.otpVerified !== false,
      locationVerified: Boolean(userData?.locationVerified),
      requiresOtp: false,
    };
    setVerificationState(nextVerification);
    login(
      userData
        ? {
            ...userData,
            otpVerified: userData?.otpVerified !== false,
            locationVerified: Boolean(userData?.locationVerified ?? nextVerification.locationVerified),
          }
        : userData
    );
  };

  const syncAuthenticatedUser = async (firebaseuser) => {
    const token = await firebaseuser.getIdToken();
    const payload = {
      email: firebaseuser.email,
      name: firebaseuser.displayName,
      image: firebaseuser.photoURL || "https://github.com/shadcn.png",
    };

    if (typeof window !== "undefined" && token) {
      localStorage.setItem("yourtube_token", token);
    }

    // 1. Ensure user account is provisioned
    const response = await axiosInstance.post("/user/login", payload, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    // 2. Perform Adaptive Login Security Check (Device & Location)
    let secCheck;
    try {
      secCheck = await axiosInstance.post(
        "/auth/login-security/check",
        {},
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );
    } catch (secError) {
      const errData = secError?.response?.data;
      if (errData?.deliveryFailed || errData?.status === "otp_delivery_failed") {
        const failureMsg =
          errData?.message || "Unable to send the OTP right now. Please try again later.";
        if (typeof window !== "undefined") {
          if (errData.deviceId) {
            localStorage.setItem("yourtube_device_id", errData.deviceId);
          }
          localStorage.removeItem("user");
          toast.error(failureMsg);
          if (errData.challengeId) {
            sessionStorage.setItem(
              "otp_challenge",
              JSON.stringify({
                ...errData,
                deliveryError: failureMsg,
                token,
                user: response.data?.result,
              })
            );
            window.location.href = "/verify-login";
          }
        }
        lastSyncedAuthRef.current = {
          uid: firebaseuser.uid || firebaseuser.email || "authenticated",
          timestamp: Date.now(),
        };
        setUser(null);
        return { status: "otp_delivery_failed", error: failureMsg };
      }
      throw secError;
    }

    if (typeof window !== "undefined" && secCheck.data?.deviceId) {
      localStorage.setItem("yourtube_device_id", secCheck.data.deviceId);
    }

    lastSyncedAuthRef.current = {
      uid: firebaseuser.uid || firebaseuser.email || "authenticated",
      timestamp: Date.now(),
    };

    if (secCheck.data?.status === "otp_required") {
      if (typeof window !== "undefined") {
        localStorage.removeItem("user");
        if (secCheck.data?.emailSent === false || secCheck.data?.deliveryFailed) {
          toast.error(
            secCheck.data?.message || "Unable to send the OTP right now. Please try again later."
          );
        }
        sessionStorage.setItem(
          "otp_challenge",
          JSON.stringify({
            ...secCheck.data,
            token,
            user: response.data?.result,
          })
        );
        window.location.href = "/verify-login";
      }
      setUser(null);
      return { status: "otp_required" };
    }

    // Recognized device & location -> allow normal access
    const authenticatedUser = secCheck.data?.user || response.data?.result;
    const nextVerification = secCheck.data?.securityVerification || {
      authenticated: true,
      deviceTrusted: true,
      otpVerified: Boolean(secCheck.data?.otpVerified ?? true),
      locationVerified: Boolean(
        secCheck.data?.locationVerified ?? authenticatedUser?.locationVerified
      ),
      requiresOtp: false,
    };
    setVerificationState(nextVerification);
    if (authenticatedUser) {
      login({
        ...authenticatedUser,
        otpVerified: nextVerification.otpVerified,
        locationVerified: nextVerification.locationVerified,
      });
    }
    return { status: "authenticated", user: authenticatedUser, verificationState: nextVerification };
  };

  const runDedupedSync = (firebaseuser) => {
    if (syncPromiseRef.current) {
      return syncPromiseRef.current;
    }
    const promise = syncAuthenticatedUser(firebaseuser).finally(() => {
      syncPromiseRef.current = null;
    });
    syncPromiseRef.current = promise;
    return promise;
  };

  const handlegooglesignin = async () => {
    if (popupInFlightRef.current) {
      return;
    }
    if (!auth) {
      toast.error("Firebase sign-in is not configured for this environment.");
      return;
    }
    popupInFlightRef.current = true;
    try {
      const result = await signInWithPopup(auth, provider);
      await runDedupedSync(result.user);
    } catch (error) {
      console.error("Google sign in error:", error);
      toast.error(getReadableSignInError(error));
    } finally {
      popupInFlightRef.current = false;
    }
  };

  useEffect(() => {
    // Restore cached user from localStorage on mount (unless pending OTP verification)
    if (typeof window !== "undefined") {
      const pendingChallenge = sessionStorage.getItem("otp_challenge");
      const cached = localStorage.getItem("user");
      if (cached && !pendingChallenge) {
        try {
          setUser(JSON.parse(cached));
        } catch (e) {
          localStorage.removeItem("user");
        }
      }
    }

    if (!auth) {
      setLoading(false);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, async (firebaseuser) => {
      if (firebaseuser) {
        try {
          // If on verify-login page with active challenge, do not bypass OTP
          if (typeof window !== "undefined" && sessionStorage.getItem("otp_challenge")) {
            setLoading(false);
            return;
          }

          // Skip duplicate sync while interactive sign-in popup owns the flow or just synced
          const authKey = firebaseuser.uid || firebaseuser.email || "authenticated";
          const syncedRecently =
            lastSyncedAuthRef.current.uid === authKey &&
            Date.now() - lastSyncedAuthRef.current.timestamp < 5000;

          if (popupInFlightRef.current || syncedRecently) {
            setLoading(false);
            return;
          }

          await runDedupedSync(firebaseuser);
        } catch (error) {
          console.error("Auth state synchronization error:", error);
          if (!popupInFlightRef.current) {
            toast.error(getReadableSignInError(error));
          }
        }
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const refreshVerificationStatus = async () => {
    try {
      const res = await axiosInstance.get("/auth/verification-status");
      if (res.data) {
        const nextVerification = res.data.securityVerification || {
          authenticated: Boolean(res.data.authenticated),
          deviceTrusted: Boolean(res.data.deviceTrusted),
          otpVerified: Boolean(res.data.otpVerified),
          locationVerified: Boolean(res.data.locationVerified),
          requiresOtp: Boolean(res.data.requiresOtp),
        };
        setVerificationState(nextVerification);
        if (res.data.user) {
          setUser((prev) => {
            const merged = { ...(prev || {}), ...res.data.user };
            if (typeof window !== "undefined") {
              localStorage.setItem("user", JSON.stringify(merged));
            }
            return merged;
          });
        }
        return res.data;
      }
    } catch (e) {
      console.error("refreshVerificationStatus error:", e);
    }
    return null;
  };

  const refreshUser = async () => {
    try {
      const [subRes, verRes] = await Promise.allSettled([
        axiosInstance.get("/subscription/me"),
        axiosInstance.get("/auth/verification-status"),
      ]);

      const subData = subRes.status === "fulfilled" ? subRes.value.data : null;
      const verData = verRes.status === "fulfilled" ? verRes.value.data : null;

      if (verData?.securityVerification) {
        setVerificationState(verData.securityVerification);
      }

      if (subData || verData?.user) {
        setUser((prev) => {
          if (!prev && !verData?.user) return prev;
          const updated = {
            ...(prev || {}),
            ...(verData?.user || {}),
            ...(subData
              ? {
                  plan: subData.plan,
                  effectivePlan: subData.effectivePlan,
                  planStartedAt: subData.planStartedAt,
                  planExpiresAt: subData.planExpiresAt,
                }
              : {}),
          };
          if (typeof window !== "undefined") {
            localStorage.setItem("user", JSON.stringify(updated));
          }
          return updated;
        });
        return subData || verData;
      }
    } catch (e) {
      console.error("refreshUser error:", e);
    }
  };

  return createElement(
    UserContext.Provider,
    {
      value: {
        user,
        verificationState,
        loading,
        login,
        logout,
        handlegooglesignin,
        refreshUser,
        refreshVerificationStatus,
        completeOtpVerification,
      },
    },
    children
  );
};

export const useUser = () => useContext(UserContext);
