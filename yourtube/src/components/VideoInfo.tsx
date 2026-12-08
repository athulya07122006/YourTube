import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";
import { Button } from "./ui/button";
import {
  Clock,
  Download,
  MoreHorizontal,
  Share,
  ThumbsDown,
  ThumbsUp,
  Sparkles,
  Loader2,
  CheckCircle,
  Users,
  Trash2,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { useUser } from "@/lib/AuthContext";
import axiosInstance from "@/lib/axiosinstance";
import { toast } from "sonner";
import { useRouter } from "next/router";
import DeleteVideoDialog from "./DeleteVideoDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

interface QuotaStatus {
  plan: string;
  dailyLimit: number;
  usedToday: number;
  remainingToday: number;
  resetsAt: string;
}

const VideoInfo = ({ video }: any) => {
  const [likes, setLikes] = useState(video?.Like || 0);
  const [downloadCount, setDownloadCount] = useState(video?.downloadCount || 0);
  const [isLiked, setIsLiked] = useState(false);
  const [isDisliked, setIsDisliked] = useState(false);
  const [isWatchLater, setIsWatchLater] = useState(false);
  const [showFullDescription, setShowFullDescription] = useState(false);
  const [quota, setQuota] = useState<QuotaStatus | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [isCreatingParty, setIsCreatingParty] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isDeletingVideo, setIsDeletingVideo] = useState(false);

  // Subscription state
  const channelId =
    typeof video?.uploader === "object"
      ? video?.uploader?._id
      : video?.uploader;
  const channelName =
    video?.videochanel ||
    (typeof video?.uploader === "object"
      ? video?.uploader?.channelname || video?.uploader?.name
      : null) ||
    "Creator Channel";

  const [isSubscribed, setIsSubscribed] = useState(false);
  const [subscriberCount, setSubscriberCount] = useState<number>(0);
  const [isSubscriptionLoading, setIsSubscriptionLoading] = useState(false);
  const [isUnsubDialogOpen, setIsUnsubDialogOpen] = useState(false);

  const { user, handlegooglesignin } = useUser();
  const router = useRouter();

  // Reset and sync with incoming video
  useEffect(() => {
    setLikes(video?.Like || 0);
    setDownloadCount(video?.downloadCount || 0);
  }, [video?.Like, video?.downloadCount]);

  // Fetch subscription status for this channel
  useEffect(() => {
    if (!channelId) return;

    let isMounted = true;
    const fetchSubStatus = async () => {
      try {
        const res = await axiosInstance.get(
          `/subscription/status/${channelId}`
        );
        if (isMounted && res.data) {
          setIsSubscribed(!!res.data.isSubscribed);
          setSubscriberCount(res.data.subscriberCount || 0);
        }
      } catch (err) {
        console.error("Error fetching subscription status:", err);
      }
    };

    fetchSubStatus();
    return () => {
      isMounted = false;
    };
  }, [channelId, user?._id]);

  const handleSubscribeToggle = async () => {
    if (!user?._id) {
      toast.info("Please sign in to subscribe to this channel.", {
        action: {
          label: "Sign In",
          onClick: () => handlegooglesignin(),
        },
      });
      return;
    }

    if (!channelId) return;

    if (user._id === channelId) {
      toast.info("You cannot subscribe to your own channel.");
      return;
    }

    if (isSubscribed) {
      setIsUnsubDialogOpen(true);
      return;
    }

    setIsSubscriptionLoading(true);
    try {
      const res = await axiosInstance.post(`/subscription/${channelId}`);
      if (res.data?.success) {
        setIsSubscribed(true);
        setSubscriberCount(res.data.subscriberCount);
        toast.success(`Subscribed to ${channelName}!`);
      }
    } catch (err: any) {
      console.error("Subscribe error:", err);
      toast.error(err.response?.data?.message || "Failed to subscribe.");
    } finally {
      setIsSubscriptionLoading(false);
    }
  };

  const confirmUnsubscribe = async () => {
    setIsUnsubDialogOpen(false);
    if (!channelId) return;

    setIsSubscriptionLoading(true);
    try {
      const res = await axiosInstance.delete(`/subscription/${channelId}`);
      if (res.data?.success) {
        setIsSubscribed(false);
        setSubscriberCount(res.data.subscriberCount);
        toast.info(`Unsubscribed from ${channelName}.`);
      }
    } catch (err: any) {
      console.error("Unsubscribe error:", err);
      toast.error(err.response?.data?.message || "Failed to unsubscribe.");
    } finally {
      setIsSubscriptionLoading(false);
    }
  };

  // Fetch download quota status for logged-in user
  const fetchQuotaStatus = async () => {
    if (!user?._id) return;
    try {
      const res = await axiosInstance.get("/download/status");
      if (res.data) {
        setQuota(res.data);
      }
    } catch (err) {
      console.error("Error fetching download quota status:", err);
    }
  };

  useEffect(() => {
    if (user?._id) {
      fetchQuotaStatus();
    } else {
      setQuota(null);
    }
  }, [user?._id]);

  // Check initial like and watch-later statuses for logged-in user
  useEffect(() => {
    if (!video?._id) return;

    const checkStatuses = async () => {
      if (user?._id) {
        try {
          const [likeRes, watchRes] = await Promise.allSettled([
            axiosInstance.get(`/like/status/${video._id}?userId=${user._id}`),
            axiosInstance.get(`/watch/status/${video._id}?userId=${user._id}`),
          ]);

          if (likeRes.status === "fulfilled") {
            setIsLiked(!!likeRes.value.data?.liked);
          }
          if (watchRes.status === "fulfilled") {
            setIsWatchLater(!!watchRes.value.data?.watchlater);
          }
        } catch (e) {
          console.error("Error fetching user interaction statuses:", e);
        }
      } else {
        setIsLiked(false);
        setIsWatchLater(false);
      }
    };

    checkStatuses();
  }, [video?._id, user?._id]);

  // Record views and history
  useEffect(() => {
    if (!video?._id) return;

    const recordView = async () => {
      try {
        if (user?._id) {
          await axiosInstance.post(`/history/${video._id}`, {
            userId: user._id,
          });
        } else {
          await axiosInstance.post(`/history/views/${video._id}`);
        }
      } catch (error) {
        console.error("Error recording view/history:", error);
      }
    };

    recordView();
  }, [video?._id, user?._id]);

  const handleLike = async () => {
    if (!user?._id) {
      toast.info("Please sign in to like this video.");
      return;
    }

    try {
      const res = await axiosInstance.post(`/like/${video._id}`, {
        userId: user._id,
      });

      if (res.data?.liked) {
        setLikes((prev: number) => prev + 1);
        setIsLiked(true);
        setIsDisliked(false);
      } else {
        setLikes((prev: number) => Math.max(0, prev - 1));
        setIsLiked(false);
      }
    } catch (error) {
      console.error("Error updating like:", error);
    }
  };

  const handleDislike = () => {
    if (!user?._id) {
      toast.info("Please sign in to dislike this video.");
      return;
    }
    if (isDisliked) {
      setIsDisliked(false);
    } else {
      setIsDisliked(true);
      if (isLiked) {
        setLikes((prev: number) => Math.max(0, prev - 1));
        setIsLiked(false);
        axiosInstance
          .delete(`/like/${video._id}`, { data: { userId: user._id } })
          .catch(console.error);
      }
    }
  };

  const handleWatchLater = async () => {
    if (!user?._id) {
      toast.info("Please sign in to save videos to Watch Later.");
      return;
    }

    try {
      const res = await axiosInstance.post(`/watch/${video._id}`, {
        userId: user._id,
      });
      setIsWatchLater(!!res.data?.watchlater);
      toast.success(
        res.data?.watchlater
          ? "Added to Watch Later."
          : "Removed from Watch Later."
      );
    } catch (error) {
      console.error("Error toggling watch later:", error);
      toast.error("Failed to update Watch Later.");
    }
  };

  const handleDownloadClick = async () => {
    if (!user?._id) {
      toast.info("Please sign in to download videos.", {
        action: {
          label: "Sign In",
          onClick: () => handlegooglesignin(),
        },
      });
      return;
    }

    // Check if user has already hit their daily limit
    if (quota && quota.remainingToday <= 0) {
      setIsUpgradeModalOpen(true);
      return;
    }

    setIsDownloading(true);
    try {
      const res = await axiosInstance.post(`/download/${video._id}`);
      const data = res.data;

      if (data?.success && data?.downloadUrl) {
        // Trigger safe attachment download
        const backendBase =
          process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";
        const downloadFileUrl = `${backendBase}${data.downloadUrl}`;

        const link = document.createElement("a");
        link.href = downloadFileUrl;
        link.setAttribute(
          "download",
          data.filename || `${video.videotitle || "video"}.mp4`
        );
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        // Update quota and video download count
        setQuota((prev) =>
          prev
            ? {
                ...prev,
                usedToday: data.usedToday,
                remainingToday: data.remainingToday,
              }
            : null
        );
        setDownloadCount((prev: number) => prev + 1);

        toast.success(
          `Download started! (${data.remainingToday} download${
            data.remainingToday === 1 ? "" : "s"
          } remaining today)`
        );
      }
    } catch (error: any) {
      console.error("Download request failed:", error);
      if (error.response?.status === 429) {
        // Daily limit reached
        if (error.response?.data) {
          setQuota((prev) => ({
            ...(prev || {
              plan: "free",
              dailyLimit: 1,
              resetsAt: new Date().toISOString(),
            }),
            ...error.response.data,
            remainingToday: 0,
          }));
        }
        setIsUpgradeModalOpen(true);
      } else {
        toast.error(
          error.response?.data?.message ||
            "Failed to initiate download. Please try again."
        );
      }
    } finally {
      setIsDownloading(false);
    }
  };

  const handleCreateWatchParty = async () => {
    if (!user?._id) {
      toast.info("Please sign in to start a watch party.", {
        action: {
          label: "Sign In",
          onClick: () => handlegooglesignin(),
        },
      });
      return;
    }

    if (!video?._id) return;

    setIsCreatingParty(true);
    try {
      const res = await axiosInstance.post("/watch-party/create", {
        videoId: video._id,
        title: `${video.videotitle || "Video"} Watch Party`,
      });

      if (res.data?.success && res.data?.party?.partyId) {
        toast.success("Watch Party created! Entering room...");
        router.push(`/watch-party/${res.data.party.partyId}`);
      }
    } catch (err: any) {
      console.error("Error creating watch party:", err);
      toast.error(
        err.response?.data?.message ||
          "Failed to create watch party. Please try again."
      );
    } finally {
      setIsCreatingParty(false);
    }
  };

  const handleConfirmDeleteVideo = async () => {
    if (!video?._id || isDeletingVideo) return;
    setIsDeletingVideo(true);
    try {
      const res = await axiosInstance.delete(`/video/${video._id}`);
      toast.success(res.data?.message || "Video deleted successfully.");
      setIsDeleteDialogOpen(false);
      router.push("/studio?tab=videos");
    } catch (err: any) {
      toast.error(
        err.response?.data?.message || "Failed to delete video. Please try again."
      );
    } finally {
      setIsDeletingVideo(false);
    }
  };

  const timeAgo = video?.createdAt
    ? formatDistanceToNow(new Date(video.createdAt), { addSuffix: true })
    : "recently";

  // Label for download button showing remaining count
  const remainingLabel = quota
    ? `(${quota.remainingToday}/${quota.dailyLimit} left)`
    : user
    ? "(1/day)"
    : "";

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{video?.videotitle}</h1>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Link href={channelId ? `/channel/${channelId}` : "#"}>
            <Avatar className="w-10 h-10 cursor-pointer hover:opacity-90 transition-opacity">
              {typeof video?.uploader === "object" && video?.uploader?.image && (
                <AvatarImage src={video.uploader.image} />
              )}
              <AvatarFallback className="bg-red-100 text-red-700 font-bold">
                {channelName?.[0]?.toUpperCase() || "C"}
              </AvatarFallback>
            </Avatar>
          </Link>
          <div>
            <Link href={channelId ? `/channel/${channelId}` : "#"}>
              <h3 className="font-medium hover:underline cursor-pointer">
                {channelName}
              </h3>
            </Link>
            <p className="text-xs text-gray-500">
              {subscriberCount.toLocaleString()}{" "}
              {subscriberCount === 1 ? "subscriber" : "subscribers"}
            </p>
          </div>

          {/* Interactive Subscribe Button with Real-time Count & Persistence */}
          {user?._id && channelId && String(user._id) === String(channelId) ? (
            <div className="flex items-center gap-2 ml-2">
              <Link href={`/channel/${channelId}`}>
                <Button
                  size="sm"
                  variant="outline"
                  className="rounded-full text-xs text-gray-600 border-gray-300"
                >
                  Your Channel
                </Button>
              </Link>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isDeletingVideo}
                onClick={() => setIsDeleteDialogOpen(true)}
                className="rounded-full text-xs text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700 gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              disabled={isSubscriptionLoading}
              onClick={handleSubscribeToggle}
              variant={isSubscribed ? "outline" : "default"}
              className={`ml-2 rounded-full font-medium transition-all text-xs px-4 ${
                isSubscribed
                  ? "bg-gray-100 dark:bg-gray-800 text-gray-800 dark:text-gray-200 border-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700"
                  : "bg-red-600 hover:bg-red-700 text-white shadow-sm"
              }`}
            >
              {isSubscriptionLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
              ) : isSubscribed ? (
                <CheckCircle className="w-3.5 h-3.5 mr-1 text-green-600" />
              ) : null}
              {isSubscribed ? "Subscribed" : "Subscribe"}
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Like / Dislike */}
          <div className="flex items-center bg-gray-100 rounded-full">
            <Button
              variant="ghost"
              size="sm"
              className={`rounded-l-full ${
                isLiked ? "text-blue-600 font-semibold" : ""
              }`}
              onClick={handleLike}
            >
              <ThumbsUp
                className={`w-5 h-5 mr-2 ${
                  isLiked ? "fill-blue-600 text-blue-600" : ""
                }`}
              />
              {likes.toLocaleString()}
            </Button>
            <div className="w-px h-6 bg-gray-300" />
            <Button
              variant="ghost"
              size="sm"
              className={`rounded-r-full ${
                isDisliked ? "text-black font-semibold" : ""
              }`}
              onClick={handleDislike}
            >
              <ThumbsDown
                className={`w-5 h-5 mr-1 ${
                  isDisliked ? "fill-black text-black" : ""
                }`}
              />
            </Button>
          </div>

          {/* Controlled Download Button */}
          <Button
            variant="ghost"
            size="sm"
            disabled={isDownloading}
            className={`rounded-full transition-colors ${
              quota && quota.remainingToday === 0
                ? "bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100"
                : "bg-gray-100 hover:bg-gray-200 text-gray-800"
            }`}
            onClick={handleDownloadClick}
          >
            {isDownloading ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin text-gray-600" />
            ) : (
              <Download className="w-4 h-4 mr-2 text-gray-700" />
            )}
            <span>
              {isDownloading
                ? "Preparing..."
                : `Download ${remainingLabel}`}
            </span>
          </Button>

          {/* Watch Later */}
          <Button
            variant="ghost"
            size="sm"
            className={`bg-gray-100 rounded-full ${
              isWatchLater ? "text-blue-600 font-semibold" : ""
            }`}
            onClick={handleWatchLater}
          >
            <Clock
              className={`w-5 h-5 mr-2 ${isWatchLater ? "text-blue-600" : ""}`}
            />
            {isWatchLater ? "Saved" : "Watch Later"}
          </Button>

          {/* Share */}
          <Button
            variant="ghost"
            size="sm"
            className="bg-gray-100 rounded-full"
            onClick={() => {
              if (typeof window !== "undefined") {
                navigator.clipboard?.writeText(window.location.href);
                toast.success("Video link copied to clipboard!");
              }
            }}
          >
            <Share className="w-5 h-5 mr-2" />
            Share
          </Button>

          {/* Watch Party */}
          <Button
            variant="ghost"
            size="sm"
            disabled={isCreatingParty}
            className="bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-700 hover:to-rose-700 text-white rounded-full font-medium shadow-sm transition-all"
            onClick={handleCreateWatchParty}
          >
            {isCreatingParty ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin text-white" />
            ) : (
              <Users className="w-4 h-4 mr-2 text-white" />
            )}
            <span>{isCreatingParty ? "Starting..." : "Watch Party"}</span>
          </Button>
        </div>
      </div>

      {/* Video Description Box */}
      <div className="bg-gray-100 rounded-lg p-4">
        <div className="flex flex-wrap gap-4 text-sm font-medium mb-2 text-gray-700">
          <span>{(video?.views || 0).toLocaleString()} views</span>
          <span>•</span>
          <span>{(downloadCount || 0).toLocaleString()} downloads</span>
          <span>•</span>
          <span>{timeAgo}</span>
        </div>
        <div
          className={`text-sm text-gray-800 ${
            showFullDescription ? "" : "line-clamp-3"
          }`}
        >
          <p>
            {video?.videotitle} - Uploaded by {video?.videochanel}. File size:{" "}
            {video?.filesize || "Standard"}.
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="mt-2 p-0 h-auto font-medium text-gray-600 hover:text-black"
          onClick={() => setShowFullDescription(!showFullDescription)}
        >
          {showFullDescription ? "Show less" : "Show more"}
        </Button>
      </div>

      {/* Upgrade to Premium Dialog when Daily Limit is Reached */}
      <Dialog open={isUpgradeModalOpen} onOpenChange={setIsUpgradeModalOpen}>
        <DialogContent className="sm:max-w-md bg-white">
          <DialogHeader>
            <div className="mx-auto w-12 h-12 rounded-full bg-amber-100 flex items-center justify-center mb-2">
              <Sparkles className="w-6 h-6 text-amber-600" />
            </div>
            <DialogTitle className="text-center text-xl font-bold">
              Daily Download Limit Reached
            </DialogTitle>
            <DialogDescription className="text-center text-gray-600 mt-2">
              You have used all of your daily downloads (
              {quota?.usedToday || 1}/{quota?.dailyLimit || 1}) on the{" "}
              <span className="font-semibold capitalize text-gray-900">
                {quota?.plan || "Free"}
              </span>{" "}
              plan.
            </DialogDescription>
          </DialogHeader>

          <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 my-2 text-sm text-amber-900 space-y-2">
            <div className="flex items-center justify-between font-medium">
              <span>Your Daily Limit:</span>
              <span>{quota?.dailyLimit || 1} video / day</span>
            </div>
            <div className="flex items-center justify-between text-xs text-amber-700">
              <span>Daily Quota Resets:</span>
              <span>Midnight (00:00 UTC)</span>
            </div>
            <div className="pt-2 border-t border-amber-200 text-xs">
              💡 <strong>Upgrade to Premium</strong> to unlock up to 25 downloads
              every day and high-speed streaming.
            </div>
          </div>

          <DialogFooter className="flex flex-col sm:flex-row gap-2 mt-4">
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => setIsUpgradeModalOpen(false)}
            >
              Maybe Later
            </Button>
            <Button
              className="flex-1 bg-gradient-to-r from-amber-500 to-yellow-600 hover:from-amber-600 hover:to-yellow-700 text-white font-medium"
              onClick={() => {
                setIsUpgradeModalOpen(false);
                router.push("/premium");
              }}
            >
              <Sparkles className="w-4 h-4 mr-2" />
              Upgrade to Premium
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Unsubscribe Confirmation Dialog */}
      <Dialog open={isUnsubDialogOpen} onOpenChange={setIsUnsubDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Unsubscribe from {channelName}?</DialogTitle>
            <DialogDescription>
              You will no longer receive updates or see this channel in your subscriptions feed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex gap-2 justify-end pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsUnsubDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={confirmUnsubscribe}
            >
              Unsubscribe
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* Delete Video Confirmation Dialog (Owner only) */}
      <DeleteVideoDialog
        open={isDeleteDialogOpen}
        onOpenChange={(open) => {
          if (!open && !isDeletingVideo) setIsDeleteDialogOpen(false);
        }}
        videoTitle={video?.videotitle}
        isDeleting={isDeletingVideo}
        onConfirm={handleConfirmDeleteVideo}
      />
    </div>
  );
};

export default VideoInfo;
