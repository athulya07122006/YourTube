import { onAuthStateChanged, signInWithPopup, signOut } from "firebase/auth";
import { useState, createContext, useEffect, useContext } from "react";
import { provider, auth } from "./firebase";
import axiosInstance from "./axiosinstance";

const UserContext = createContext();

export const UserProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const login = (userdata) => {
    setUser(userdata);
    if (typeof window !== "undefined") {
      localStorage.setItem("user", JSON.stringify(userdata));
    }
  };

  const logout = async () => {
    setUser(null);
    if (typeof window !== "undefined") {
      localStorage.removeItem("user");
    }
    try {
      await signOut(auth);
    } catch (error) {
      console.error("Error during sign out:", error);
    }
  };

  const completeOtpVerification = (userData) => {
    if (typeof window !== "undefined") {
      sessionStorage.removeItem("otp_challenge");
    }
    login(userData);
  };

  const handlegooglesignin = async () => {
    try {
      const result = await signInWithPopup(auth, provider);
      const firebaseuser = result.user;
      const token = await firebaseuser.getIdToken();

      const payload = {
        email: firebaseuser.email,
        name: firebaseuser.displayName,
        image: firebaseuser.photoURL || "https://github.com/shadcn.png",
      };

      // 1. Ensure user account is provisioned
      const response = await axiosInstance.post("/user/login", payload, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      // 2. Perform Adaptive Login Security Check (Device & Location)
      const secCheck = await axiosInstance.post(
        "/auth/login-security/check",
        {},
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (secCheck.data?.status === "otp_required") {
        if (typeof window !== "undefined") {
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
        return;
      }

      // Recognized device & location -> allow normal access
      if (secCheck.data?.user || response.data?.result) {
        login(secCheck.data?.user || response.data?.result);
      }
    } catch (error) {
      console.error("Google sign in error:", error);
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

    const unsubscribe = onAuthStateChanged(auth, async (firebaseuser) => {
      if (firebaseuser) {
        try {
          // If on verify-login page with active challenge, do not bypass OTP
          if (typeof window !== "undefined" && sessionStorage.getItem("otp_challenge")) {
            setLoading(false);
            return;
          }

          const token = await firebaseuser.getIdToken();
          const payload = {
            email: firebaseuser.email,
            name: firebaseuser.displayName,
            image: firebaseuser.photoURL || "https://github.com/shadcn.png",
          };

          const response = await axiosInstance.post("/user/login", payload, {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          });

          // Check security verification
          const secCheck = await axiosInstance.post(
            "/auth/login-security/check",
            {},
            {
              headers: {
                Authorization: `Bearer ${token}`,
              },
            }
          );

          if (secCheck.data?.status === "otp_required") {
            if (typeof window !== "undefined") {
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
            return;
          }

          if (secCheck.data?.user || response.data?.result) {
            login(secCheck.data?.user || response.data?.result);
          }
        } catch (error) {
          console.error("Auth state synchronization error:", error);
        }
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const refreshUser = async () => {
    try {
      const res = await axiosInstance.get("/subscription/me");
      if (res.data) {
        setUser((prev) => {
          if (!prev) return prev;
          const updated = {
            ...prev,
            plan: res.data.plan,
            effectivePlan: res.data.effectivePlan,
            planStartedAt: res.data.planStartedAt,
            planExpiresAt: res.data.planExpiresAt,
          };
          if (typeof window !== "undefined") {
            localStorage.setItem("user", JSON.stringify(updated));
          }
          return updated;
        });
        return res.data;
      }
    } catch (e) {
      console.error("refreshUser error:", e);
    }
  };

  return (
    <UserContext.Provider
      value={{
        user,
        loading,
        login,
        logout,
        handlegooglesignin,
        refreshUser,
        completeOtpVerification,
      }}
    >
      {children}
    </UserContext.Provider>
  );
};

export const useUser = () => useContext(UserContext);
