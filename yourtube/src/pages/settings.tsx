import React, { useEffect, useState } from "react";
import { useUser } from "@/lib/AuthContext";
import { useTheme, ThemePreference } from "@/lib/ThemeContext";
import axiosInstance from "@/lib/axiosinstance";
import { Button } from "@/components/ui/button";
import {
  Sun,
  Moon,
  Clock,
  Laptop,
  Smartphone,
  Shield,
  Trash2,
  Check,
  RefreshCw,
  MapPin,
  Calendar,
  AlertTriangle,
  History,
  Lock,
} from "lucide-react";
import { toast } from "sonner";
import { format } from "date-fns";
import Link from "next/link";

interface DeviceItem {
  _id: string;
  deviceName: string;
  browser: string;
  os: string;
  city?: string;
  state?: string;
  country?: string;
  lastLoginAt: string;
  createdAt: string;
  isTrusted: boolean;
  isCurrent: boolean;
}

interface LoginHistoryItem {
  _id: string;
  deviceName: string;
  browser: string;
  os: string;
  city?: string;
  state?: string;
  country?: string;
  status: string;
  reason?: string;
  createdAt: string;
}

export default function SettingsPage() {
  const { user, handlegooglesignin } = useUser();
  const { themePreference, resolvedTheme, isLightWindow, serverTimeIST, setThemePreference } = useTheme();

  const [activeTab, setActiveTab] = useState<"appearance" | "security">("appearance");
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [history, setHistory] = useState<LoginHistoryItem[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const fetchSecurityData = async () => {
    if (!user?._id) return;
    setLoadingDevices(true);
    try {
      const [devRes, histRes] = await Promise.allSettled([
        axiosInstance.get("/user/devices"),
        axiosInstance.get("/user/login-history"),
      ]);

      if (devRes.status === "fulfilled" && Array.isArray(devRes.value.data?.devices)) {
        setDevices(devRes.value.data.devices);
      }
      if (histRes.status === "fulfilled" && Array.isArray(histRes.value.data?.history)) {
        setHistory(histRes.value.data.history);
      }
    } catch (err) {
      console.error("Error fetching security data:", err);
      toast.error("Could not load devices or login history.");
    } finally {
      setLoadingDevices(false);
    }
  };

  useEffect(() => {
    if (user?._id && activeTab === "security") {
      fetchSecurityData();
    }
  }, [user?._id, activeTab]);

  const handleRevokeDevice = async (deviceId: string, name: string) => {
    if (!confirm(`Are you sure you want to revoke trust for "${name}"? You will be prompted for security verification on next sign-in from this device.`)) {
      return;
    }

    setRevokingId(deviceId);
    try {
      const res = await axiosInstance.delete(`/user/devices/${deviceId}`);
      if (res.data?.success) {
        toast.success(`Device "${name}" revoked successfully.`);
        fetchSecurityData();
      } else {
        toast.error(res.data?.message || "Failed to revoke device.");
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to revoke device.");
    } finally {
      setRevokingId(null);
    }
  };

  if (!user?._id) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <div className="bg-card p-8 rounded-2xl border border-border max-w-md w-full text-center space-y-4 shadow-sm">
          <Lock className="w-12 h-12 text-red-600 mx-auto" />
          <h2 className="text-xl font-bold text-foreground">Sign in to Manage Settings</h2>
          <p className="text-xs text-muted-foreground">
            Please sign in to personalize your time-based theme and manage your trusted devices.
          </p>
          <Button onClick={handlegooglesignin} className="w-full bg-red-600 hover:bg-red-700 text-white">
            Sign In
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto space-y-8">
        {/* Page Title & Navigation Tabs */}
        <div className="border-b border-border pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-foreground">Account Settings</h1>
            <p className="text-xs text-muted-foreground mt-1">
              Personalized time-based theme management and adaptive login security.
            </p>
          </div>

          <div className="flex bg-muted p-1 rounded-xl self-start sm:self-auto border border-border">
            <button
              onClick={() => setActiveTab("appearance")}
              className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                activeTab === "appearance"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Appearance & Theme
            </button>
            <button
              onClick={() => setActiveTab("security")}
              className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                activeTab === "security"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Security & Devices
            </button>
          </div>
        </div>

        {/* ----------------- APPEARANCE & THEME TAB ----------------- */}
        {activeTab === "appearance" && (
          <div className="space-y-6">
            <div className="bg-card rounded-2xl border border-border p-6 shadow-sm space-y-5">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="font-bold text-lg text-foreground">Theme Preference</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Choose your viewing style or allow YourTube to adapt automatically using Indian Standard Time (Asia/Kolkata).
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase bg-primary/10 text-primary border border-primary/20">
                  Active Mode: {resolvedTheme.toUpperCase()}
                </span>
              </div>

              {/* 3 Theme Options */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
                {/* 1. AUTO OPTION */}
                <button
                  type="button"
                  onClick={() => setThemePreference("auto")}
                  className={`text-left p-5 rounded-2xl border-2 transition-all flex flex-col justify-between space-y-4 ${
                    themePreference === "auto"
                      ? "border-red-600 bg-red-50/20 ring-2 ring-red-600/20"
                      : "border-border hover:border-border/80 bg-card"
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="w-9 h-9 rounded-xl bg-red-100 dark:bg-red-950/50 text-red-600 flex items-center justify-center">
                        <Clock className="w-5 h-5" />
                      </div>
                      {themePreference === "auto" && (
                        <div className="w-5 h-5 rounded-full bg-red-600 text-white flex items-center justify-center">
                          <Check className="w-3.5 h-3.5" />
                        </div>
                      )}
                    </div>
                    <h4 className="font-bold text-base text-foreground">Automatic</h4>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Time-based IST rule: Applies <strong>Light Mode</strong> between <strong>10:00 AM – 12:00 PM IST</strong>, and <strong>Dark Mode</strong> at all other times.
                    </p>
                  </div>
                  <div className="text-[11px] font-medium text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 px-2.5 py-1 rounded-md">
                    Live IST Status: {isLightWindow ? "Light Window (10-12 IST)" : "Dark Window (Off-Peak)"}
                  </div>
                </button>

                {/* 2. LIGHT OPTION */}
                <button
                  type="button"
                  onClick={() => setThemePreference("light")}
                  className={`text-left p-5 rounded-2xl border-2 transition-all flex flex-col justify-between space-y-4 ${
                    themePreference === "light"
                      ? "border-red-600 bg-red-50/20 ring-2 ring-red-600/20"
                      : "border-border hover:border-border/80 bg-card"
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
                        <Sun className="w-5 h-5" />
                      </div>
                      {themePreference === "light" && (
                        <div className="w-5 h-5 rounded-full bg-red-600 text-white flex items-center justify-center">
                          <Check className="w-3.5 h-3.5" />
                        </div>
                      )}
                    </div>
                    <h4 className="font-bold text-base text-foreground">Always Light</h4>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Crisp, high-contrast clean white background for daytime browsing. Persists across all devices and sessions.
                    </p>
                  </div>
                  <div className="text-[11px] font-medium text-gray-500 bg-muted px-2.5 py-1 rounded-md">
                    Manual Override: Light Always
                  </div>
                </button>

                {/* 3. DARK OPTION */}
                <button
                  type="button"
                  onClick={() => setThemePreference("dark")}
                  className={`text-left p-5 rounded-2xl border-2 transition-all flex flex-col justify-between space-y-4 ${
                    themePreference === "dark"
                      ? "border-red-600 bg-red-50/20 ring-2 ring-red-600/20"
                      : "border-border hover:border-border/80 bg-card"
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="w-9 h-9 rounded-xl bg-slate-800 text-slate-100 flex items-center justify-center">
                        <Moon className="w-5 h-5" />
                      </div>
                      {themePreference === "dark" && (
                        <div className="w-5 h-5 rounded-full bg-red-600 text-white flex items-center justify-center">
                          <Check className="w-3.5 h-3.5" />
                        </div>
                      )}
                    </div>
                    <h4 className="font-bold text-base text-foreground">Always Dark</h4>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Sleek dark theme reducing eye strain and battery consumption. Persists across all devices and sessions.
                    </p>
                  </div>
                  <div className="text-[11px] font-medium text-gray-500 bg-muted px-2.5 py-1 rounded-md">
                    Manual Override: Dark Always
                  </div>
                </button>
              </div>

              {/* Timezone Information Banner */}
              <div className="bg-muted/60 rounded-xl p-4 border border-border flex items-center justify-between text-xs">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Clock className="w-4 h-4 text-primary" />
                  <span>Timezone Anchor: <strong>Asia/Kolkata (IST, UTC+5:30)</strong></span>
                </div>
                <span className="font-mono text-foreground font-semibold">
                  {serverTimeIST ? `Current IST: ${serverTimeIST}` : "Syncing..."}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* ----------------- SECURITY & DEVICES TAB ----------------- */}
        {activeTab === "security" && (
          <div className="space-y-8">
            {/* Trusted Devices Section */}
            <div className="bg-card rounded-2xl border border-border overflow-hidden shadow-sm">
              <div className="p-6 border-b border-border flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-lg text-foreground flex items-center gap-2">
                    <Shield className="w-5 h-5 text-red-600" />
                    <span>Trusted Devices & Active Sessions</span>
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Devices recognized by YourTube. Logins from new devices or unseen locations trigger two-step verification.
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={fetchSecurityData}
                  disabled={loadingDevices}
                  className="text-xs gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingDevices ? "animate-spin" : ""}`} /> Refresh
                </Button>
              </div>

              {devices.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <Laptop className="w-10 h-10 text-muted-foreground mx-auto" />
                  <p className="text-sm font-semibold text-foreground">No recognized devices yet</p>
                  <p className="text-xs text-muted-foreground">
                    Devices verified via OTP or recognized during sign-in will appear here.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {devices.map((device) => {
                    const isRevoking = revokingId === device._id;
                    return (
                      <div key={device._id} className="p-5 flex items-center justify-between gap-4 hover:bg-muted/40 transition-colors">
                        <div className="flex items-start gap-3.5">
                          <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 flex items-center justify-center flex-shrink-0 mt-0.5">
                            {device.os.includes("Android") || device.os.includes("iOS") ? (
                              <Smartphone className="w-5 h-5" />
                            ) : (
                              <Laptop className="w-5 h-5" />
                            )}
                          </div>
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <h4 className="font-semibold text-sm text-foreground">{device.deviceName}</h4>
                              {device.isCurrent && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                  Current Device
                                </span>
                              )}
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                                Trusted
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                              <span className="flex items-center gap-1">
                                <MapPin className="w-3.5 h-3.5" />
                                {[device.city, device.state, device.country].filter(Boolean).join(", ") || "India"}
                              </span>
                              <span>•</span>
                              <span className="flex items-center gap-1">
                                <Calendar className="w-3.5 h-3.5" />
                                Last active {format(new Date(device.lastLoginAt || device.createdAt), "dd MMM yyyy, h:mm a")}
                              </span>
                            </div>
                          </div>
                        </div>

                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={isRevoking}
                          onClick={() => handleRevokeDevice(device._id, device.deviceName)}
                          className="text-xs text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 gap-1.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{isRevoking ? "Revoking..." : "Revoke Trust"}</span>
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Login History Section */}
            <div className="bg-card rounded-2xl border border-border overflow-hidden shadow-sm">
              <div className="p-6 border-b border-border">
                <h3 className="font-bold text-lg text-foreground flex items-center gap-2">
                  <History className="w-5 h-5 text-gray-500" />
                  <span>Recent Login History</span>
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Audit log of recent sign-in events, locations, and security challenge outcomes.
                </p>
              </div>

              {history.length === 0 ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  No login history recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-muted text-muted-foreground uppercase text-[11px] border-b border-border">
                      <tr>
                        <th className="py-3 px-6">Timestamp</th>
                        <th className="py-3 px-6">Device</th>
                        <th className="py-3 px-6">Location</th>
                        <th className="py-3 px-6">Security Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {history.map((item) => (
                        <tr key={item._id} className="hover:bg-muted/30">
                          <td className="py-3.5 px-6 font-medium text-foreground">
                            {format(new Date(item.createdAt), "dd MMM yyyy, h:mm a")}
                          </td>
                          <td className="py-3.5 px-6 text-foreground">{item.deviceName}</td>
                          <td className="py-3.5 px-6 text-muted-foreground">
                            {[item.city, item.state, item.country].filter(Boolean).join(", ") || "India"}
                          </td>
                          <td className="py-3.5 px-6">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                item.status === "allowed" || item.status === "otp_verified"
                                  ? "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300"
                                  : item.status === "otp_required"
                                  ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                                  : "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"
                              }`}
                            >
                              {item.status.replace("_", " ")}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
