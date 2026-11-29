"use client";

import React, { useState } from "react";
import { useRouter } from "next/router";
import { Button } from "@/components/ui/button";
import { Users, Play, ArrowRight, Sparkles, Loader2 } from "lucide-react";
import axiosInstance from "@/lib/axiosinstance";
import { useUser } from "@/lib/AuthContext";
import { toast } from "sonner";
import Link from "next/link";

export default function JoinWatchPartyPage() {
  const router = useRouter();
  const { user, handlegooglesignin } = useUser();
  const [code, setCode] = useState("");
  const [isJoining, setIsJoining] = useState(false);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) {
      toast.error("Please enter a valid Watch Party code or invite link.");
      return;
    }

    if (!user?._id) {
      toast.info("Please sign in to join a Watch Party.", {
        action: {
          label: "Sign In",
          onClick: () => handlegooglesignin(),
        },
      });
      return;
    }

    // Extract code if user pasted a full URL
    let cleanCode = code.trim();
    if (cleanCode.includes("/watch-party/")) {
      const parts = cleanCode.split("/watch-party/");
      cleanCode = parts[parts.length - 1].replace(/[^a-zA-Z0-9_]/g, "");
    }

    // Discriminate between full partyId (wp_...) and 6-char alphanumeric inviteCode
    const isWpPartyId = cleanCode.toLowerCase().startsWith("wp_");
    const payload = isWpPartyId
      ? { partyId: cleanCode }
      : { inviteCode: cleanCode.toUpperCase() };

    setIsJoining(true);
    try {
      const res = await axiosInstance.post("/watch-party/join", payload);

      if (res.data?.success && res.data?.party?.partyId) {
        toast.success("Joining Watch Party...");
        router.push(`/watch-party/${res.data.party.partyId}`);
      }
    } catch (err: any) {
      console.error("Error joining watch party:", err);
      toast.error(
        err.response?.data?.message ||
          "Could not join Watch Party. The code may be invalid or the party has ended."
      );
    } finally {
      setIsJoining(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col items-center justify-center p-4">
      <div className="max-w-md w-full bg-card border border-border rounded-2xl shadow-xl p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-red-600 to-rose-500 text-white flex items-center justify-center mx-auto shadow-lg shadow-red-500/20">
            <Users className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Join a Watch Party</h1>
          <p className="text-sm text-muted-foreground">
            Watch videos together in real-time with synchronized playback, live video chat, and screen sharing.
          </p>
        </div>

        <form onSubmit={handleJoin} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Invite Code or Link
            </label>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="e.g. 7K2M9X or paste link"
              className="w-full px-4 py-3 rounded-xl border border-input bg-background text-foreground font-mono text-center tracking-widest text-lg font-bold placeholder:font-sans placeholder:tracking-normal placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-red-500"
              maxLength={60}
              required
            />
          </div>

          <Button
            type="submit"
            disabled={isJoining || !code.trim()}
            className="w-full py-6 rounded-xl bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-700 hover:to-rose-700 text-white font-semibold text-base shadow-lg shadow-red-600/20 gap-2"
          >
            {isJoining ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                Connecting...
              </>
            ) : (
              <>
                Join Party
                <ArrowRight className="w-5 h-5" />
              </>
            )}
          </Button>
        </form>

        <div className="relative flex py-2 items-center">
          <div className="flex-grow border-t border-border"></div>
          <span className="flex-shrink mx-4 text-xs uppercase tracking-wider text-muted-foreground font-medium">
            Or
          </span>
          <div className="flex-grow border-t border-border"></div>
        </div>

        <div className="text-center">
          <Button asChild variant="outline" className="w-full rounded-xl py-5 gap-2 border-border">
            <Link href="/">
              <Play className="w-4 h-4 fill-foreground" />
              Browse Videos & Start a Party
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
