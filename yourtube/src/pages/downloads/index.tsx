import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useUser } from "@/lib/AuthContext";
import axiosInstance from "@/lib/axiosinstance";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Download,
  Play,
  Sparkles,
  Clock,
  HardDrive,
  Calendar,
  AlertCircle,
  Loader2,
  ExternalLink,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import { getVideoThumbnailUrl } from "@/lib/videoUrl";

interface DownloadItem {
  _id: string;
  video: {
    _id: string;
    videotitle: string;
    videochanel: string;
    filesize: string;
    filepath: string;
    views: number;
    downloadCount: number;
    createdAt: string;
  };
  videoTitle: string;
  videoChannel: string;
  fileSize: string;
  planAtDownload: string;
  downloadedAt: string;
  downloadDate: string;
}

interface QuotaStatus {
  plan: string;
  dailyLimit: number;
  usedToday: number;
  remainingToday: number;
  resetsAt: string;
}

const DownloadsPage = () => {
  const { user, handlegooglesignin } = useUser();
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [quota, setQuota] = useState<QuotaStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const fetchDownloads = async () => {
    if (!user?._id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await axiosInstance.get("/download/my");
      if (res.data) {
        setDownloads(res.data.downloads || []);
        if (res.data.quotaStatus) {
          setQuota(res.data.quotaStatus);
        }
      }
    } catch (error) {
      console.error("Error fetching downloads:", error);
      toast.error("Failed to load your downloads.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDownloads();
  }, [user?._id]);

  const handleReDownload = async (item: DownloadItem) => {
    const videoId = item.video?._id || (item as any).video;
    if (!videoId) return;

    if (quota && quota.remainingToday <= 0) {
      toast.error("Daily download limit reached. Please upgrade to download more.", {
        action: {
          label: "Upgrade",
          onClick: () => {
            window.location.href = "/premium";
          },
        },
      });
      return;
    }

    setDownloadingId(item._id);
    try {
      const res = await axiosInstance.post(`/download/${videoId}`);
      const data = res.data;
      if (data?.success && data?.downloadUrl) {
        const backendBase =
          process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";
        const link = document.createElement("a");
        link.href = `${backendBase}${data.downloadUrl}`;
        link.setAttribute(
          "download",
          data.filename || `${item.videoTitle || "video"}.mp4`
        );
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        toast.success(`Download started! (${data.remainingToday} left today)`);
        // Refresh quota status
        fetchDownloads();
      }
    } catch (err: any) {
      console.error("Re-download error:", err);
      toast.error(
        err.response?.data?.message || "Failed to download video file."
      );
    } finally {
      setDownloadingId(null);
    }
  };

  const getPlanBadgeStyle = (plan: string) => {
    switch (plan?.toLowerCase()) {
      case "gold":
        return "bg-amber-100 text-amber-800 border-amber-300";
      case "silver":
        return "bg-slate-100 text-slate-800 border-slate-300";
      case "bronze":
        return "bg-orange-100 text-orange-800 border-orange-300";
      default:
        return "bg-gray-100 text-gray-800 border-gray-300";
    }
  };

  if (!user) {
    return (
      <div className="flex-1 min-h-[calc(100vh-56px)] bg-white p-6">
        <div className="max-w-xl mx-auto my-16 text-center space-y-4">
          <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mx-auto text-gray-600">
            <Download className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-bold">Keep track of your downloads</h1>
          <p className="text-gray-600">
            Sign in to view your downloaded video library and daily download quota.
          </p>
          <Button
            onClick={handlegooglesignin}
            className="bg-red-600 hover:bg-red-700 text-white font-medium px-6 py-2 rounded-full"
          >
            Sign In with Google
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-[calc(100vh-56px)] bg-white p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header & Quota Status Card */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <Download className="w-6 h-6 text-red-600" />
              Downloads
            </h1>
            <p className="text-sm text-gray-600 mt-1">
              Your offline video library and daily usage tracking
            </p>
          </div>

          {/* Plan Quota Card */}
          {quota && (
            <div className="bg-gradient-to-r from-gray-50 to-gray-100 border rounded-xl p-4 flex flex-wrap items-center gap-4 text-sm shadow-sm">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-gray-500 uppercase tracking-wider font-semibold">
                    Current Plan
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize border ${getPlanBadgeStyle(
                      quota.plan
                    )}`}
                  >
                    {quota.plan} Tier
                  </span>
                </div>
                <div className="font-medium text-gray-800">
                  <span className="text-red-600 font-bold">
                    {quota.usedToday}
                  </span>{" "}
                  of{" "}
                  <span className="font-bold">{quota.dailyLimit}</span> used
                  today ({quota.remainingToday} remaining)
                </div>
              </div>

              <div className="h-8 w-px bg-gray-300 hidden sm:block" />

              <div className="text-xs text-gray-500">
                Resets daily at <strong>00:00 UTC</strong>
              </div>

              <Link href="/premium">
                <Button
                  size="sm"
                  className="bg-amber-500 hover:bg-amber-600 text-white font-semibold flex items-center gap-1 shadow-sm"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Upgrade Plan
                </Button>
              </Link>
            </div>
          )}
        </div>

        {/* Content Area */}
        {loading ? (
          <div className="flex items-center justify-center py-24">
            <Loader2 className="w-8 h-8 animate-spin text-red-600" />
          </div>
        ) : downloads.length === 0 ? (
          <div className="text-center py-20 space-y-4">
            <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mx-auto text-gray-400">
              <Download className="w-8 h-8" />
            </div>
            <h2 className="text-xl font-semibold text-gray-800">
              No downloaded videos yet
            </h2>
            <p className="text-sm text-gray-500 max-w-md mx-auto">
              Videos you download will appear here. Free tier members get 1
              controlled video download per day.
            </p>
            <Link href="/">
              <Button className="rounded-full mt-2">Explore Videos</Button>
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-sm text-gray-500 font-medium">
              <span>{downloads.length} Downloaded Video(s)</span>
              <span>Note: Re-downloading counts toward your daily allowance</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {downloads.map((item) => {
                const targetVideoId = item.video?._id || (item as any).video;
                const videoSrc = getVideoThumbnailUrl(item.video?.filepath);

                const downloadTime = item.downloadedAt
                  ? formatDistanceToNow(new Date(item.downloadedAt), {
                      addSuffix: true,
                    })
                  : item.downloadDate;

                return (
                  <div
                    key={item._id}
                    className="border rounded-xl overflow-hidden hover:shadow-md transition-shadow bg-white flex flex-col justify-between"
                  >
                    <div>
                      {/* Video Preview */}
                      <Link href={`/watch/${targetVideoId}`}>
                        <div className="relative aspect-video bg-black flex items-center justify-center group cursor-pointer overflow-hidden">
                          {videoSrc ? (
                            <video
                              src={videoSrc}
                              preload="metadata"
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                            />
                          ) : (
                            <div className="text-gray-400 flex flex-col items-center">
                              <Play className="w-8 h-8 text-white" />
                            </div>
                          )}
                          <div className="absolute inset-0 bg-black/20 group-hover:bg-black/10 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100">
                            <div className="bg-red-600 text-white rounded-full p-3 shadow-lg">
                              <Play className="w-5 h-5 fill-white" />
                            </div>
                          </div>
                        </div>
                      </Link>

                      {/* Video Info */}
                      <div className="p-4 space-y-2">
                        <Link href={`/watch/${targetVideoId}`}>
                          <h3 className="font-semibold text-gray-900 line-clamp-2 hover:text-blue-600 cursor-pointer">
                            {item.videoTitle || item.video?.videotitle}
                          </h3>
                        </Link>

                        <p className="text-sm text-gray-600 font-medium">
                          {item.videoChannel || item.video?.videochanel}
                        </p>

                        <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500 pt-1">
                          <span className="flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            {downloadTime}
                          </span>
                          <span>•</span>
                          <span className="flex items-center gap-1">
                            <HardDrive className="w-3.5 h-3.5" />
                            {item.fileSize || item.video?.filesize || "Standard"}
                          </span>
                        </div>

                        <div className="pt-2">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-[11px] font-medium border uppercase tracking-wider ${getPlanBadgeStyle(
                              item.planAtDownload
                            )}`}
                          >
                            Downloaded via {item.planAtDownload} plan
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="px-4 pb-4 pt-2 border-t bg-gray-50/50 flex items-center justify-between gap-2">
                      <Link href={`/watch/${targetVideoId}`} className="flex-1">
                        <Button variant="outline" size="sm" className="w-full">
                          <Play className="w-3.5 h-3.5 mr-1.5" />
                          Watch
                        </Button>
                      </Link>

                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={downloadingId === item._id}
                        className="flex-1"
                        onClick={() => handleReDownload(item)}
                      >
                        {downloadingId === item._id ? (
                          <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5 mr-1.5" />
                        )}
                        Re-download
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default DownloadsPage;
