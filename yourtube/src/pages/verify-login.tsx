import React, { useState, useEffect, useRef } from "react";
import { useRouter } from "next/router";
import { useUser } from "@/lib/AuthContext";
import axiosInstance from "@/lib/axiosinstance";
import { Button } from "@/components/ui/button";
import { ShieldCheck, Mail, Clock, RefreshCw, AlertCircle, ArrowLeft, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import Link from "next/link";

interface ChallengeData {
  challengeId: string;
  deliveryMethod: string;
  maskedDestination: string;
  expiresAt: string;
  cooldownSeconds: number;
  token?: string;
  deviceMetadata?: {
    deviceName?: string;
    city?: string;
    state?: string;
    country?: string;
  };
  _testOtp?: string; // provided only in test environments
}

export default function VerifyLoginPage() {
  const router = useRouter();
  const { completeOtpVerification, logout } = useUser();

  const [challenge, setChallenge] = useState<ChallengeData | null>(null);
  const [otpDigits, setOtpDigits] = useState<string[]>(["", "", "", "", "", ""]);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [secondsRemaining, setSecondsRemaining] = useState<number>(300); // 5 min
  const [cooldown, setCooldown] = useState<number>(60);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const stored = sessionStorage.getItem("otp_challenge");
      if (!stored) {
        toast.info("No active security verification required.");
        router.replace("/");
        return;
      }
      try {
        const parsed: ChallengeData = JSON.parse(stored);
        setChallenge(parsed);

        // Calculate remaining seconds
        if (parsed.expiresAt) {
          const diffSec = Math.max(0, Math.floor((new Date(parsed.expiresAt).getTime() - Date.now()) / 1000));
          setSecondsRemaining(diffSec || 300);
        }
      } catch (e) {
        sessionStorage.removeItem("otp_challenge");
        router.replace("/");
      }
    }
  }, []);

  // Expiration countdown
  useEffect(() => {
    if (secondsRemaining <= 0) return;
    const interval = setInterval(() => {
      setSecondsRemaining((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [secondsRemaining]);

  // Resend cooldown countdown
  useEffect(() => {
    if (cooldown <= 0) return;
    const interval = setInterval(() => {
      setCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [cooldown]);

  const handleDigitChange = (index: number, value: string) => {
    const cleanValue = value.replace(/\D/g, "");
    if (!cleanValue) {
      const nextDigits = [...otpDigits];
      nextDigits[index] = "";
      setOtpDigits(nextDigits);
      return;
    }

    // Support pasting full 6 digits
    if (cleanValue.length === 6) {
      const nextDigits = cleanValue.split("");
      setOtpDigits(nextDigits);
      inputRefs.current[5]?.focus();
      return;
    }

    const nextDigits = [...otpDigits];
    nextDigits[index] = cleanValue.slice(-1);
    setOtpDigits(nextDigits);

    // Auto-advance to next input
    if (index < 5 && cleanValue) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !otpDigits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handleVerify = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const fullOtp = otpDigits.join("");

    if (fullOtp.length !== 6) {
      setErrorMsg("Please enter all 6 digits of your verification code.");
      return;
    }

    if (!challenge?.challengeId) {
      setErrorMsg("Security challenge session expired. Please sign in again.");
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    try {
      const headers: Record<string, string> = {};
      if (challenge.token) {
        headers["Authorization"] = `Bearer ${challenge.token}`;
      }

      const res = await axiosInstance.post(
        "/auth/otp/verify",
        {
          challengeId: challenge.challengeId,
          otp: fullOtp,
        },
        { headers }
      );

      if (res.data?.success) {
        toast.success("Security verification successful! Device trusted.");
        completeOtpVerification(res.data.user);
        router.replace("/");
      } else {
        setErrorMsg(res.data?.message || "Verification failed. Please check the code.");
      }
    } catch (err: any) {
      console.error("Verification error:", err);
      const msg = err.response?.data?.message || "Incorrect verification code. Please try again.";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0 || !challenge?.challengeId) return;

    setResending(true);
    setErrorMsg(null);

    try {
      const headers: Record<string, string> = {};
      if (challenge.token) {
        headers["Authorization"] = `Bearer ${challenge.token}`;
      }

      const res = await axiosInstance.post(
        "/auth/otp/send",
        {
          challengeId: challenge.challengeId,
        },
        { headers }
      );

      if (res.data?.success) {
        toast.success(`New verification code sent to ${challenge.maskedDestination}`);
        setCooldown(60);
        setSecondsRemaining(300);
        setOtpDigits(["", "", "", "", "", ""]);
        inputRefs.current[0]?.focus();
      } else {
        toast.error(res.data?.message || "Could not resend code.");
      }
    } catch (err: any) {
      const msg = err.response?.data?.message || "Failed to resend code.";
      toast.error(msg);
      setErrorMsg(msg);
    } finally {
      setResending(false);
    }
  };

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  };

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-gray-200/80 shadow-md max-w-md w-full p-8 space-y-6">
        {/* Brand & Security Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-50 text-red-600 text-xs font-semibold">
            <ShieldCheck className="w-4 h-4 text-red-600" />
            <span>TWO-STEP LOGIN VERIFICATION</span>
          </div>
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight">
            Verify Your Identity
          </h1>
          <p className="text-xs text-gray-500 max-w-sm mx-auto">
            A sign-in attempt was detected from an unrecognized device or new location. Enter the 6-digit passcode to verify and trust this device.
          </p>
        </div>

        {/* Location & Device Info Card */}
        {challenge?.deviceMetadata && (
          <div className="bg-gray-50 rounded-xl p-3.5 border border-gray-200/70 text-xs space-y-1">
            <div className="flex justify-between text-gray-600">
              <span className="text-gray-400">Device:</span>
              <span className="font-semibold text-gray-800">{challenge.deviceMetadata.deviceName || "Web Browser"}</span>
            </div>
            <div className="flex justify-between text-gray-600">
              <span className="text-gray-400">Approx. Location:</span>
              <span className="font-semibold text-gray-800">
                {[challenge.deviceMetadata.city, challenge.deviceMetadata.state, challenge.deviceMetadata.country].filter(Boolean).join(", ") || "India"}
              </span>
            </div>
          </div>
        )}

        {/* Destination Information */}
        <div className="flex items-center justify-center gap-2 text-xs text-gray-700 bg-red-50/60 p-3 rounded-lg border border-red-100">
          <Mail className="w-4 h-4 text-red-600 flex-shrink-0" />
          <span>
            Code sent to <strong className="font-semibold">{challenge?.maskedDestination || "your registered email"}</strong>
          </span>
        </div>

        {/* OTP Input Form */}
        <form onSubmit={handleVerify} className="space-y-6">
          <div className="flex justify-center gap-2.5">
            {otpDigits.map((digit, idx) => (
              <input
                key={idx}
                ref={(el) => {
                  inputRefs.current[idx] = el;
                }}
                type="text"
                inputMode="numeric"
                maxLength={1}
                value={digit}
                onChange={(e) => handleDigitChange(idx, e.target.value)}
                onKeyDown={(e) => handleKeyDown(idx, e)}
                className="w-11 h-12 text-center text-xl font-bold rounded-lg border border-gray-300 focus:border-red-600 focus:ring-2 focus:ring-red-600/20 outline-none transition-all"
                disabled={loading}
                autoFocus={idx === 0}
              />
            ))}
          </div>

          {/* Expiration Timer & Resend Controls */}
          <div className="flex items-center justify-between text-xs pt-1">
            <div className="flex items-center gap-1 text-gray-500">
              <Clock className="w-3.5 h-3.5" />
              <span>Expires in: </span>
              <span className={`font-mono font-bold ${secondsRemaining < 60 ? "text-red-600" : "text-gray-800"}`}>
                {formatTime(secondsRemaining)}
              </span>
            </div>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleResend}
              disabled={cooldown > 0 || resending}
              className="text-xs h-7 text-gray-600 hover:text-red-600"
            >
              {resending ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin mr-1" />
              ) : cooldown > 0 ? (
                `Resend in ${cooldown}s`
              ) : (
                "Resend Code"
              )}
            </Button>
          </div>

          {/* Error Message Alert */}
          {errorMsg && (
            <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Verify Button */}
          <Button
            type="submit"
            disabled={loading || otpDigits.join("").length !== 6 || secondsRemaining <= 0}
            className="w-full bg-red-600 hover:bg-red-700 text-white font-semibold py-2.5 rounded-xl transition-all shadow-sm"
          >
            {loading ? "Verifying Passcode..." : "Verify & Trust Device"}
          </Button>
        </form>

        {/* Cancel / Sign out */}
        <div className="text-center pt-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              sessionStorage.removeItem("otp_challenge");
              await logout();
              router.push("/");
            }}
            className="text-xs text-gray-500 hover:text-gray-800 gap-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Cancel and Sign Out</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
