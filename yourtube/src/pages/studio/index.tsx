import React, { useEffect, useState } from "react";
import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useUser } from "@/lib/AuthContext";
import axiosInstance from "@/lib/axiosinstance";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import VideoUploader from "@/components/VideoUploader";
import DeleteVideoDialog from "@/components/DeleteVideoDialog";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import {
  LayoutDashboard,
  Video,
  Users,
  MessageSquareWarning,
  Eye,
  ThumbsUp,
  Trash2,
  CheckCircle,
  XCircle,
  ShieldCheck,
  AlertTriangle,
  Loader2,
  ExternalLink,
  RefreshCw,
  Clock,
  Search,
  Check,
  Upload,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface SubscriberItem {
  subscriptionId: string;
  subscribedAt: string;
  subscriber: {
    _id: string;
    name: string;
    channelname?: string;
    image?: string;
    description?: string;
    joinedon?: string;
  };
}

interface ReportedCommentItem {
  _id: string;
  commentId: string;
  commentText: string;
  commentAuthor: {
    _id?: string;
    name: string;
    image?: string;
  };
  reporter: {
    _id?: string;
    name: string;
    image?: string;
  };
  videoId: string;
  videoTitle: string;
  reason: string;
  details?: string;
  status: "pending" | "reviewed" | "resolved" | "dismissed";
  actionTaken?: string;
  actionNote?: string;
  createdAt: string;
  isCommentActive?: boolean;
}

const REASON_LABELS: Record<string, { label: string; color: string }> = {
  harassment_bullying: {
    label: "Harassment or bullying",
    color: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300 border-red-200",
  },
  hate_speech: {
    label: "Hate speech",
    color: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300 border-red-200",
  },
  abusive_language: {
    label: "Abusive or offensive language",
    color: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border-amber-200",
  },
  spam_misleading: {
    label: "Spam or misleading content",
    color: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300 border-orange-200",
  },
  sexual_inappropriate: {
    label: "Sexual or inappropriate content",
    color: "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 border-purple-200",
  },
  threats_violence: {
    label: "Threats or violence",
    color: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border-rose-200",
  },
  other: {
    label: "Other",
    color: "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300 border-gray-200",
  },
};

export default function CreatorStudioPage() {
  const router = useRouter();
  const { user, handlegooglesignin } = useUser();

  // Active tab: 'dashboard' | 'videos' | 'subscribers' | 'reports'
  const [activeTab, setActiveTab] = useState<
    "dashboard" | "videos" | "subscribers" | "reports"
  >("dashboard");

  // Sync tab with URL query parameter
  useEffect(() => {
    if (router.query.tab) {
      const qTab = router.query.tab as string;
      if (["dashboard", "videos", "subscribers", "reports"].includes(qTab)) {
        setActiveTab(qTab as any);
      }
    }
  }, [router.query.tab]);

  // Data states
  const [videos, setVideos] = useState<any[]>([]);
  const [subscribers, setSubscribers] = useState<SubscriberItem[]>([]);
  const [totalSubscribers, setTotalSubscribers] = useState(0);
  const [reports, setReports] = useState<ReportedCommentItem[]>([]);
  const [totalReports, setTotalReports] = useState(0);

  // Filter & search states
  const [reportFilter, setReportFilter] = useState<string>("all");
  const [subscriberSearch, setSubscriberSearch] = useState("");
  const [videoSearch, setVideoSearch] = useState("");

  // Loading states
  const [loadingVideos, setLoadingVideos] = useState(false);
  const [loadingSubscribers, setLoadingSubscribers] = useState(false);
  const [loadingReports, setLoadingReports] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

  // Delete modal state
  const [deleteTargetReport, setDeleteTargetReport] =
    useState<ReportedCommentItem | null>(null);
  const [deleteTargetVideo, setDeleteTargetVideo] = useState<any | null>(null);
  const [deletingVideoId, setDeletingVideoId] = useState<string | null>(null);

  // 1. Fetch Creator's Uploaded Videos
  const fetchVideos = async () => {
    if (!user?._id) return;
    setLoadingVideos(true);
    try {
      const res = await axiosInstance.get(`/video/channel/${user._id}`);
      if (Array.isArray(res.data)) {
        setVideos(res.data);
      } else {
        const allRes = await axiosInstance.get("/video/getall");
        const userVids = (allRes.data || []).filter(
          (v: any) => v.uploader === user._id || v.uploader?._id === user._id
        );
        setVideos(userVids);
      }
    } catch (err) {
      console.error("Failed to load creator videos:", err);
    } finally {
      setLoadingVideos(false);
    }
  };

  // 2. Fetch Creator's Subscribers List
  const fetchSubscribers = async () => {
    if (!user?._id) return;
    setLoadingSubscribers(true);
    try {
      const res = await axiosInstance.get("/subscription/creator/subscribers");
      if (res.data?.success) {
        setSubscribers(res.data.subscribers || []);
        setTotalSubscribers(res.data.totalSubscribers || 0);
      }
    } catch (err) {
      console.error("Failed to load subscribers:", err);
    } finally {
      setLoadingSubscribers(false);
    }
  };

  // 3. Fetch Creator's Reported Comments
  const fetchReports = async () => {
    if (!user?._id) return;
    setLoadingReports(true);
    try {
      const queryParam =
        reportFilter !== "all" ? `?status=${reportFilter}` : "";
      const res = await axiosInstance.get(
        `/comment/creator/reported-comments${queryParam}`
      );
      if (res.data?.success) {
        setReports(res.data.reports || []);
        setTotalReports(res.data.totalReports || 0);
      }
    } catch (err) {
      console.error("Failed to load reported comments:", err);
    } finally {
      setLoadingReports(false);
    }
  };

  useEffect(() => {
    if (user?._id) {
      fetchVideos();
      fetchSubscribers();
      fetchReports();
    }
  }, [user?._id]);

  useEffect(() => {
    if (user?._id) {
      fetchReports();
    }
  }, [reportFilter]);

  // Handle Moderation Actions
  const handleReportAction = async (
    reportId: string,
    action: "delete_comment" | "dismiss_report" | "mark_reviewed"
  ) => {
    setActionLoadingId(reportId);
    try {
      const res = await axiosInstance.post(
        `/comment/creator/reports/${reportId}/action`,
        { action }
      );
      if (res.data?.success) {
        toast.success(res.data.message);
        // Refresh reports list
        fetchReports();
      }
    } catch (err: any) {
      console.error("Moderation action failed:", err);
      toast.error(err.response?.data?.message || "Failed to perform action.");
    } finally {
      setActionLoadingId(null);
      setDeleteTargetReport(null);
    }
  };

  const handleConfirmDeleteVideo = async () => {
    if (!deleteTargetVideo?._id || deletingVideoId) return;
    const targetId = deleteTargetVideo._id;
    setDeletingVideoId(targetId);
    try {
      const res = await axiosInstance.delete(`/video/${targetId}`);
      setVideos((prev) => prev.filter((v) => v._id !== targetId));
      setDeleteTargetVideo(null);
      toast.success(res.data?.message || "Video deleted successfully.");
    } catch (err: any) {
      toast.error(
        err.response?.data?.message || "Failed to delete video. Please try again."
      );
    } finally {
      setDeletingVideoId(null);
    }
  };

  if (!user) {
    return (
      <div className="min-h-[80vh] flex flex-col items-center justify-center p-6 text-center space-y-4">
        <div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto">
          <LayoutDashboard className="w-8 h-8" />
        </div>
        <h2 className="text-2xl font-bold">Sign in to access Creator Studio</h2>
        <p className="text-sm text-gray-500 max-w-md">
          Creator Studio allows you to manage your uploaded videos, monitor subscribers, and moderate reported comments.
        </p>
        <Button
          onClick={handlegooglesignin}
          className="bg-red-600 hover:bg-red-700 text-white font-medium px-6 rounded-full"
        >
          Sign In with Google
        </Button>
      </div>
    );
  }

  // Aggregate stats
  const totalViews = videos.reduce((acc, v) => acc + (v.views || 0), 0);
  const pendingReportsCount = reports.filter(
    (r) => r.status === "pending"
  ).length;

  const filteredSubscribers = subscribers.filter((s) => {
    const q = subscriberSearch.toLowerCase();
    const name = s.subscriber?.name?.toLowerCase() || "";
    const channel = s.subscriber?.channelname?.toLowerCase() || "";
    return name.includes(q) || channel.includes(q);
  });

  const filteredVideos = videos.filter((v) =>
    (v.videotitle || "").toLowerCase().includes(videoSearch.toLowerCase())
  );

  return (
    <>
      <Head>
        <title>Creator Studio – YourTube</title>
      </Head>

      <div className="min-h-screen bg-gray-50/50 dark:bg-background text-foreground pb-12">
        {/* Studio Top Banner & Channel Profile */}
        <div className="bg-white dark:bg-card border-b border-border px-4 sm:px-6 py-6">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <Avatar className="w-16 h-16 border-2 border-red-500 shadow-sm">
                <AvatarImage src={user.image} />
                <AvatarFallback className="text-xl font-bold bg-red-100 text-red-700">
                  {user.name?.[0]?.toUpperCase() || "C"}
                </AvatarFallback>
              </Avatar>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-2xl font-bold tracking-tight">
                    {user.channelname || user.name || "Creator Studio"}
                  </h1>
                  <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300">
                    Creator Studio
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-gray-500">
                  @{user.channelname?.toLowerCase().replace(/\s+/g, "") || "channel"} •{" "}
                  {totalSubscribers.toLocaleString()}{" "}
                  {totalSubscribers === 1 ? "subscriber" : "subscribers"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Link href={`/channel/${user._id}`}>
                <Button variant="outline" size="sm" className="gap-1.5 text-xs">
                  <ExternalLink className="w-3.5 h-3.5" />
                  View Public Channel
                </Button>
              </Link>
              <Button
                size="sm"
                onClick={() => {
                  fetchVideos();
                  fetchSubscribers();
                  fetchReports();
                  toast.success("Studio data refreshed!");
                }}
                variant="ghost"
                className="text-xs gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh
              </Button>
            </div>
          </div>

          {/* Studio Navigation Tabs */}
          <div className="max-w-7xl mx-auto mt-6 flex gap-2 border-b border-gray-200 dark:border-border overflow-x-auto pb-px">
            <button
              onClick={() => setActiveTab("dashboard")}
              className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-all whitespace-nowrap ${
                activeTab === "dashboard"
                  ? "border-red-600 text-red-600 font-semibold"
                  : "border-transparent text-gray-600 hover:text-gray-900 dark:text-gray-400"
              }`}
            >
              <LayoutDashboard className="w-4 h-4" />
              Dashboard
            </button>
            <button
              onClick={() => setActiveTab("videos")}
              className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-all whitespace-nowrap ${
                activeTab === "videos"
                  ? "border-red-600 text-red-600 font-semibold"
                  : "border-transparent text-gray-600 hover:text-gray-900 dark:text-gray-400"
              }`}
            >
              <Video className="w-4 h-4" />
              My Videos
              <span className="ml-1 text-xs px-1.5 py-0.2 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-600">
                {videos.length}
              </span>
            </button>
            <button
              onClick={() => setActiveTab("subscribers")}
              className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-all whitespace-nowrap ${
                activeTab === "subscribers"
                  ? "border-red-600 text-red-600 font-semibold"
                  : "border-transparent text-gray-600 hover:text-gray-900 dark:text-gray-400"
              }`}
            >
              <Users className="w-4 h-4" />
              Subscribers
              <span className="ml-1 text-xs px-1.5 py-0.2 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-600">
                {totalSubscribers}
              </span>
            </button>
            <button
              onClick={() => setActiveTab("reports")}
              className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-all whitespace-nowrap ${
                activeTab === "reports"
                  ? "border-red-600 text-red-600 font-semibold"
                  : "border-transparent text-gray-600 hover:text-gray-900 dark:text-gray-400"
              }`}
            >
              <MessageSquareWarning className="w-4 h-4" />
              Reported Comments
              {pendingReportsCount > 0 && (
                <span className="ml-1 text-xs px-2 py-0.5 rounded-full bg-red-600 text-white font-bold animate-pulse">
                  {pendingReportsCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Tab Content Body */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
          {/* TAB 1: DASHBOARD OVERVIEW */}
          {activeTab === "dashboard" && (
            <div className="space-y-6">
              {/* Stat Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white dark:bg-card p-5 rounded-xl border border-border shadow-sm flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wider text-gray-500">
                      Total Subscribers
                    </p>
                    <h3 className="text-2xl font-bold mt-1 text-gray-900 dark:text-gray-100">
                      {totalSubscribers.toLocaleString()}
                    </h3>
                    <p className="text-xs text-gray-400 mt-1">Live active subscriptions</p>
                  </div>
                  <div className="p-3 bg-red-50 dark:bg-red-950/40 text-red-600 rounded-lg">
                    <Users className="w-6 h-6" />
                  </div>
                </div>

                <div className="bg-white dark:bg-card p-5 rounded-xl border border-border shadow-sm flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wider text-gray-500">
                      Uploaded Videos
                    </p>
                    <h3 className="text-2xl font-bold mt-1 text-gray-900 dark:text-gray-100">
                      {videos.length.toLocaleString()}
                    </h3>
                    <p className="text-xs text-gray-400 mt-1">Total public uploads</p>
                  </div>
                  <div className="p-3 bg-blue-50 dark:bg-blue-950/40 text-blue-600 rounded-lg">
                    <Video className="w-6 h-6" />
                  </div>
                </div>

                <div className="bg-white dark:bg-card p-5 rounded-xl border border-border shadow-sm flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wider text-gray-500">
                      Total Channel Views
                    </p>
                    <h3 className="text-2xl font-bold mt-1 text-gray-900 dark:text-gray-100">
                      {totalViews.toLocaleString()}
                    </h3>
                    <p className="text-xs text-gray-400 mt-1">Across all uploaded videos</p>
                  </div>
                  <div className="p-3 bg-green-50 dark:bg-green-950/40 text-green-600 rounded-lg">
                    <Eye className="w-6 h-6" />
                  </div>
                </div>

                <div className="bg-white dark:bg-card p-5 rounded-xl border border-border shadow-sm flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wider text-gray-500">
                      Reported Comments
                    </p>
                    <h3 className="text-2xl font-bold mt-1 text-gray-900 dark:text-gray-100">
                      {totalReports.toLocaleString()}
                    </h3>
                    <p className="text-xs text-red-600 font-medium mt-1">
                      {pendingReportsCount} pending moderation
                    </p>
                  </div>
                  <div className="p-3 bg-amber-50 dark:bg-amber-950/40 text-amber-600 rounded-lg">
                    <MessageSquareWarning className="w-6 h-6" />
                  </div>
                </div>
              </div>

              {/* Quick Actions & Recent Uploads Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Left 2 Cols: Recent Videos */}
                <div className="lg:col-span-2 bg-white dark:bg-card p-5 rounded-xl border border-border shadow-sm">
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="font-semibold text-base">Recent Video Uploads</h3>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setActiveTab("videos")}
                      className="text-xs text-red-600"
                    >
                      View All
                    </Button>
                  </div>

                  {videos.length === 0 ? (
                    <div className="text-center py-8 text-gray-500">
                      <Video className="w-10 h-10 mx-auto text-gray-300 mb-2" />
                      <p className="text-sm font-medium">No videos uploaded yet</p>
                      <Button
                        size="sm"
                        onClick={() => setActiveTab("videos")}
                        className="mt-3 bg-red-600 text-white rounded-full text-xs"
                      >
                        Upload First Video
                      </Button>
                    </div>
                  ) : (
                    <div className="divide-y divide-gray-100 dark:divide-border">
                      {videos.slice(0, 4).map((v) => (
                        <div
                          key={v._id}
                          className="py-3 flex items-center justify-between gap-3 hover:bg-gray-50 dark:hover:bg-gray-800/40 px-2 rounded-lg transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-16 h-10 bg-gray-200 dark:bg-gray-800 rounded overflow-hidden flex-shrink-0 flex items-center justify-center">
                              <Video className="w-5 h-5 text-gray-400" />
                            </div>
                            <div className="min-w-0">
                              <Link
                                href={`/watch/${v._id}`}
                                className="font-medium text-sm hover:underline line-clamp-1"
                              >
                                {v.videotitle}
                              </Link>
                              <p className="text-xs text-gray-500">
                                {v.views || 0} views •{" "}
                                {v.createdAt
                                  ? formatDistanceToNow(new Date(v.createdAt), {
                                      addSuffix: true,
                                    })
                                  : "recently"}
                              </p>
                            </div>
                          </div>
                          <Link href={`/watch/${v._id}`}>
                            <Button variant="outline" size="sm" className="text-xs">
                              Watch
                            </Button>
                          </Link>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Right Col: Moderation & Subscribers Summary */}
                <div className="space-y-6">
                  {/* Reported Comments Alert Box */}
                  <div className="bg-white dark:bg-card p-5 rounded-xl border border-border shadow-sm">
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-5 h-5 text-red-600" />
                        <h3 className="font-semibold text-sm">Comment Moderation</h3>
                      </div>
                      {pendingReportsCount > 0 && (
                        <span className="text-xs px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-bold">
                          {pendingReportsCount} Needs Action
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
                      View reports submitted by viewers against abusive or harmful comments on your videos. You can review, dismiss, or delete the comments.
                    </p>
                    <Button
                      onClick={() => setActiveTab("reports")}
                      className="w-full mt-4 bg-red-600 hover:bg-red-700 text-white text-xs rounded-lg"
                    >
                      Open Reported Comments ({totalReports})
                    </Button>
                  </div>

                  {/* Subscribers Shortcut */}
                  <div className="bg-white dark:bg-card p-5 rounded-xl border border-border shadow-sm">
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <Users className="w-5 h-5 text-blue-600" />
                        <h3 className="font-semibold text-sm">Audience</h3>
                      </div>
                      <span className="text-xs font-semibold text-gray-700">
                        {totalSubscribers} Subscribers
                      </span>
                    </div>
                    <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
                      See who subscribed to your channel, their subscribe timestamps, and links to their public profiles.
                    </p>
                    <Button
                      variant="outline"
                      onClick={() => setActiveTab("subscribers")}
                      className="w-full mt-4 text-xs rounded-lg"
                    >
                      View Subscriber List
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: MY VIDEOS */}
          {activeTab === "videos" && (
            <div className="space-y-6">
              {/* Uploader Section */}
              <div className="bg-white dark:bg-card p-5 rounded-xl border border-border shadow-sm">
                <h3 className="font-bold text-base mb-3 flex items-center gap-2">
                  <Upload className="w-5 h-5 text-red-600" />
                  Upload a New Video
                </h3>
                <VideoUploader
                  channelId={user._id}
                  channelName={user.channelname || user.name}
                  onUploadSuccess={fetchVideos}
                />
              </div>

              {/* Videos List */}
              <div className="bg-white dark:bg-card p-5 rounded-xl border border-border shadow-sm space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <h3 className="font-bold text-base">
                    Your Uploaded Videos ({videos.length})
                  </h3>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-4 h-4 absolute left-3 top-2.5 text-gray-400" />
                    <input
                      type="text"
                      placeholder="Search your videos..."
                      value={videoSearch}
                      onChange={(e) => setVideoSearch(e.target.value)}
                      className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-gray-300 dark:border-border bg-transparent focus:outline-none focus:ring-1 focus:ring-red-500"
                    />
                  </div>
                </div>

                {loadingVideos ? (
                  <div className="text-center py-12">
                    <Loader2 className="w-8 h-8 animate-spin mx-auto text-red-600" />
                    <p className="text-xs text-gray-500 mt-2">Loading videos...</p>
                  </div>
                ) : filteredVideos.length === 0 ? (
                  <div className="text-center py-12 text-gray-500">
                    <Video className="w-12 h-12 mx-auto text-gray-300 mb-2" />
                    <p className="text-sm font-semibold">No videos found</p>
                    <p className="text-xs text-gray-400">
                      {videoSearch
                        ? "Try clearing your search query."
                        : "Upload a video using the form above."}
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-gray-50 dark:bg-gray-800/60 uppercase font-semibold text-gray-500">
                        <tr>
                          <th className="p-3">Video</th>
                          <th className="p-3">Views</th>
                          <th className="p-3">Likes</th>
                          <th className="p-3">Date</th>
                          <th className="p-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 dark:divide-border">
                        {filteredVideos.map((v) => (
                          <tr key={v._id} className="hover:bg-gray-50/50 dark:hover:bg-gray-800/20">
                            <td className="p-3">
                              <div className="flex items-center gap-3">
                                <div className="w-16 h-10 bg-gray-200 dark:bg-gray-800 rounded flex-shrink-0 flex items-center justify-center">
                                  <Video className="w-5 h-5 text-gray-400" />
                                </div>
                                <div className="min-w-0 max-w-sm">
                                  <Link
                                    href={`/watch/${v._id}`}
                                    className="font-medium text-sm hover:underline line-clamp-1"
                                  >
                                    {v.videotitle}
                                  </Link>
                                  <span className="text-[11px] text-gray-400">
                                    {v.filesize || "MP4 Video"}
                                  </span>
                                </div>
                              </div>
                            </td>
                            <td className="p-3 font-mono">{v.views || 0}</td>
                            <td className="p-3 font-mono">{v.Like || 0}</td>
                            <td className="p-3 text-gray-500 whitespace-nowrap">
                              {v.createdAt
                                ? new Date(v.createdAt).toLocaleDateString()
                                : "N/A"}
                            </td>
                            <td className="p-3 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <Link href={`/watch/${v._id}`}>
                                  <Button size="sm" variant="outline" className="text-xs gap-1">
                                    <ExternalLink className="w-3.5 h-3.5" />
                                    Watch
                                  </Button>
                                </Link>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="destructive"
                                  className="text-xs gap-1"
                                  disabled={deletingVideoId === v._id}
                                  onClick={() => setDeleteTargetVideo(v)}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Delete
                                </Button>
                              </div>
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

          {/* TAB 3: SUBSCRIBERS */}
          {activeTab === "subscribers" && (
            <div className="bg-white dark:bg-card p-5 rounded-xl border border-border shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-gray-100 dark:border-border">
                <div>
                  <h3 className="font-bold text-lg flex items-center gap-2">
                    <Users className="w-5 h-5 text-red-600" />
                    Channel Subscribers
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Total: <strong>{totalSubscribers.toLocaleString()}</strong> accounts currently subscribed to your channel
                  </p>
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 absolute left-3 top-2.5 text-gray-400" />
                  <input
                    type="text"
                    placeholder="Search subscribers..."
                    value={subscriberSearch}
                    onChange={(e) => setSubscriberSearch(e.target.value)}
                    className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-gray-300 dark:border-border bg-transparent focus:outline-none focus:ring-1 focus:ring-red-500"
                  />
                </div>
              </div>

              {loadingSubscribers ? (
                <div className="text-center py-16">
                  <Loader2 className="w-8 h-8 animate-spin mx-auto text-red-600" />
                  <p className="text-xs text-gray-500 mt-2">Loading subscribers...</p>
                </div>
              ) : filteredSubscribers.length === 0 ? (
                <div className="text-center py-16 text-gray-500 space-y-3">
                  <Users className="w-14 h-14 mx-auto text-gray-300" />
                  <h4 className="font-semibold text-base">No subscribers found</h4>
                  <p className="text-xs text-gray-400 max-w-sm mx-auto">
                    {subscriberSearch
                      ? "No subscribers matched your search."
                      : "When viewers subscribe to your channel, their profiles and subscription dates will appear here."}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredSubscribers.map((item) => {
                    const sub = item.subscriber;
                    return (
                      <div
                        key={item.subscriptionId}
                        className="p-4 rounded-xl border border-gray-200 dark:border-border hover:shadow-sm transition-all flex items-center justify-between gap-3 bg-white dark:bg-card"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar className="w-11 h-11 border border-gray-200 flex-shrink-0">
                            <AvatarImage src={sub.image} />
                            <AvatarFallback className="font-bold bg-blue-100 text-blue-700">
                              {sub.name?.[0]?.toUpperCase() || "U"}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <h4 className="font-semibold text-sm truncate">
                              {sub.channelname || sub.name}
                            </h4>
                            <p className="text-xs text-gray-400 truncate">
                              @{sub.name?.toLowerCase().replace(/\s+/g, "") || "user"}
                            </p>
                            <p className="text-[11px] text-gray-500 mt-1 flex items-center gap-1">
                              <Clock className="w-3 h-3 text-gray-400" />
                              Subscribed{" "}
                              {item.subscribedAt
                                ? formatDistanceToNow(new Date(item.subscribedAt), {
                                    addSuffix: true,
                                  })
                                : "recently"}
                            </p>
                          </div>
                        </div>

                        <Link href={`/channel/${sub._id}`}>
                          <Button size="sm" variant="outline" className="text-xs flex-shrink-0 gap-1">
                            <span>View</span>
                            <ExternalLink className="w-3 h-3" />
                          </Button>
                        </Link>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: REPORTED COMMENTS (CREATOR MODERATION) */}
          {activeTab === "reports" && (
            <div className="bg-white dark:bg-card p-5 rounded-xl border border-border shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-gray-100 dark:border-border">
                <div>
                  <h3 className="font-bold text-lg flex items-center gap-2">
                    <MessageSquareWarning className="w-5 h-5 text-red-600" />
                    Reported Comments Dashboard
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Review and moderate comments reported by viewers under your uploaded videos.
                  </p>
                </div>

                {/* Filter buttons */}
                <div className="flex items-center gap-1 bg-gray-100 dark:bg-gray-800 p-1 rounded-lg text-xs overflow-x-auto">
                  {["all", "pending", "reviewed", "resolved", "dismissed"].map(
                    (filter) => (
                      <button
                        key={filter}
                        onClick={() => setReportFilter(filter)}
                        className={`capitalize px-3 py-1 rounded-md font-medium transition-colors ${
                          reportFilter === filter
                            ? "bg-white dark:bg-card text-gray-900 dark:text-gray-100 shadow-sm"
                            : "text-gray-600 dark:text-gray-400 hover:text-gray-900"
                        }`}
                      >
                        {filter}
                      </button>
                    )
                  )}
                </div>
              </div>

              {loadingReports ? (
                <div className="text-center py-16">
                  <Loader2 className="w-8 h-8 animate-spin mx-auto text-red-600" />
                  <p className="text-xs text-gray-500 mt-2">Loading reported comments...</p>
                </div>
              ) : reports.length === 0 ? (
                <div className="text-center py-16 text-gray-500 space-y-3">
                  <ShieldCheck className="w-14 h-14 mx-auto text-green-500/70" />
                  <h4 className="font-semibold text-base text-gray-800 dark:text-gray-200">
                    No reported comments found
                  </h4>
                  <p className="text-xs text-gray-400 max-w-sm mx-auto">
                    {reportFilter !== "all"
                      ? `There are no reports with status "${reportFilter}".`
                      : "Great news! None of your video comments have active reports pending review."}
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {reports.map((report) => {
                    const reasonConfig =
                      REASON_LABELS[report.reason] || REASON_LABELS.other;

                    return (
                      <div
                        key={report._id}
                        className={`p-4 sm:p-5 rounded-xl border transition-all ${
                          report.status === "pending"
                            ? "bg-amber-50/20 border-amber-300 dark:border-amber-900/50"
                            : report.status === "resolved"
                            ? "bg-gray-50/50 border-gray-200 dark:border-gray-800 opacity-80"
                            : "bg-white dark:bg-card border-border"
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          {/* Top Meta info */}
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${reasonConfig.color}`}
                            >
                              {reasonConfig.label}
                            </span>
                            <span
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                                report.status === "pending"
                                  ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                                  : report.status === "resolved"
                                  ? "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300"
                                  : report.status === "dismissed"
                                  ? "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300"
                                  : "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300"
                              }`}
                            >
                              {report.status}
                            </span>

                            {report.actionTaken && report.actionTaken !== "none" && (
                              <span className="text-[11px] text-gray-500 italic">
                                Action: {report.actionTaken.replace("_", " ")}
                              </span>
                            )}
                          </div>

                          {/* Associated Video */}
                          <div className="flex items-center gap-1.5 text-xs text-gray-600">
                            <Video className="w-3.5 h-3.5 text-red-500" />
                            <span className="text-gray-400">Under:</span>
                            <Link
                              href={`/watch/${report.videoId}`}
                              className="font-medium text-gray-900 dark:text-gray-100 hover:underline line-clamp-1 max-w-xs"
                            >
                              {report.videoTitle}
                            </Link>
                          </div>
                        </div>

                        {/* Reported Comment Box */}
                        <div className="mt-3 p-3 bg-gray-50 dark:bg-gray-900/60 rounded-lg border border-gray-200 dark:border-border">
                          <p className="text-xs text-gray-400 font-mono mb-1">
                            Reported Comment:
                          </p>
                          <blockquote className="text-sm font-medium text-gray-900 dark:text-gray-100 italic">
                            "{report.commentText}"
                          </blockquote>
                          <div className="flex items-center gap-2 mt-2 text-xs text-gray-500">
                            <span>Author:</span>
                            <strong className="text-gray-700 dark:text-gray-300">
                              {report.commentAuthor.name}
                            </strong>
                          </div>
                        </div>

                        {/* Reporter & Details */}
                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-gray-600 dark:text-gray-400">
                          <div>
                            <span className="font-semibold text-gray-700 dark:text-gray-300">
                              Reported By:
                            </span>{" "}
                            {report.reporter.name} (
                            {report.createdAt
                              ? formatDistanceToNow(new Date(report.createdAt), {
                                  addSuffix: true,
                                })
                              : "recently"}
                            )
                          </div>
                          {report.details && (
                            <div>
                              <span className="font-semibold text-gray-700 dark:text-gray-300">
                                Explanation:
                              </span>{" "}
                              "{report.details}"
                            </div>
                          )}
                        </div>

                        {/* Action Buttons for Creator */}
                        <div className="mt-4 pt-3 border-t border-gray-100 dark:border-border flex flex-wrap items-center justify-end gap-2">
                          {report.status !== "resolved" && (
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={actionLoadingId === report._id}
                              onClick={() => setDeleteTargetReport(report)}
                              className="text-xs gap-1.5"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete Comment
                            </Button>
                          )}

                          {report.status === "pending" && (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={actionLoadingId === report._id}
                                onClick={() =>
                                  handleReportAction(report._id, "dismiss_report")
                                }
                                className="text-xs gap-1.5"
                              >
                                <XCircle className="w-3.5 h-3.5 text-gray-500" />
                                Dismiss Report
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={actionLoadingId === report._id}
                                onClick={() =>
                                  handleReportAction(report._id, "mark_reviewed")
                                }
                                className="text-xs gap-1.5"
                              >
                                <CheckCircle className="w-3.5 h-3.5 text-blue-600" />
                                Mark as Reviewed
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Delete Confirmation Dialog */}
        <Dialog
          open={!!deleteTargetReport}
          onOpenChange={(open) => {
            if (!open) setDeleteTargetReport(null);
          }}
        >
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-red-600">
                <AlertTriangle className="w-5 h-5" />
                Delete Reported Comment?
              </DialogTitle>
              <DialogDescription className="space-y-2 pt-2">
                <span>
                  Are you sure you want to delete this comment? It will be immediately removed from the video's comment section and this report will be marked as <strong>Resolved</strong>.
                </span>
                {deleteTargetReport && (
                  <div className="p-3 bg-gray-100 dark:bg-gray-800 rounded text-xs italic mt-2">
                    "{deleteTargetReport.commentText}"
                  </div>
                )}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="flex gap-2 justify-end pt-3">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDeleteTargetReport(null)}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={actionLoadingId === deleteTargetReport?._id}
                onClick={() => {
                  if (deleteTargetReport) {
                    handleReportAction(deleteTargetReport._id, "delete_comment");
                  }
                }}
              >
                {actionLoadingId === deleteTargetReport?._id ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                    Deleting...
                  </>
                ) : (
                  "Delete Comment"
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {/* Video Deletion Confirmation Dialog */}
        <DeleteVideoDialog
          open={!!deleteTargetVideo}
          onOpenChange={(open) => {
            if (!open && !deletingVideoId) setDeleteTargetVideo(null);
          }}
          videoTitle={deleteTargetVideo?.videotitle}
          isDeleting={Boolean(deletingVideoId)}
          onConfirm={handleConfirmDeleteVideo}
        />
      </div>
    </>
  );
}
