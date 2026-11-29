import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";
import { Button } from "./ui/button";
import Channeldialogue from "./channeldialogue";
import { useUser } from "@/lib/AuthContext";
import axiosInstance from "@/lib/axiosinstance";
import { toast } from "sonner";
import {
  CheckCircle,
  LayoutDashboard,
  Loader2,
  Settings as SettingsIcon,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

const ChannelHeader = ({ channel, user, onUpdate }: any) => {
  const { handlegooglesignin } = useUser();
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [subscriberCount, setSubscriberCount] = useState<number>(0);
  const [isSubscriptionLoading, setIsSubscriptionLoading] = useState(false);
  const [isUnsubDialogOpen, setIsUnsubDialogOpen] = useState(false);
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  const channelId = channel?._id || channel?.id;
  const displayName = channel?.channelname || channel?.name || "Channel";
  const initial = displayName.charAt(0).toUpperCase();
  const handle = displayName.toLowerCase().replace(/\s+/g, "");
  const isOwner =
    user && channelId && (user._id === channelId || user.id === channelId);

  // Fetch authoritative subscription status and live count
  useEffect(() => {
    if (!channelId) return;

    let isMounted = true;
    const fetchSubStatus = async () => {
      try {
        const res = await axiosInstance.get(`/subscription/status/${channelId}`);
        if (isMounted && res.data) {
          setIsSubscribed(!!res.data.isSubscribed);
          setSubscriberCount(res.data.subscriberCount || 0);
        }
      } catch (err) {
        console.error("Error fetching channel subscription status:", err);
      }
    };

    fetchSubStatus();
    return () => {
      isMounted = false;
    };
  }, [channelId, user?._id]);

  const handleSubscribeClick = async () => {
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

    if (isOwner) {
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
        toast.success(`Subscribed to ${displayName}!`);
        if (onUpdate) onUpdate();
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
        toast.info(`Unsubscribed from ${displayName}.`);
        if (onUpdate) onUpdate();
      }
    } catch (err: any) {
      console.error("Unsubscribe error:", err);
      toast.error(err.response?.data?.message || "Failed to unsubscribe.");
    } finally {
      setIsSubscriptionLoading(false);
    }
  };

  return (
    <div className="w-full">
      {/* Banner */}
      <div className="relative h-32 md:h-48 lg:h-64 bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-600 overflow-hidden" />

      {/* Channel Info */}
      <div className="px-4 py-6">
        <div className="flex flex-col md:flex-row gap-6 items-start">
          <Avatar className="w-20 h-20 md:w-32 md:h-32 border-4 border-white shadow-md">
            <AvatarImage src={channel?.image || ""} />
            <AvatarFallback className="text-2xl font-bold bg-blue-100 text-blue-700">
              {initial}
            </AvatarFallback>
          </Avatar>

          <div className="flex-1 space-y-2">
            <h1 className="text-2xl md:text-4xl font-bold">{displayName}</h1>
            <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600">
              <span>@{handle}</span>
              <span>•</span>
              <span className="font-semibold text-gray-800 dark:text-gray-200">
                {subscriberCount.toLocaleString()}{" "}
                {subscriberCount === 1 ? "subscriber" : "subscribers"}
              </span>
              <span>•</span>
              <span>Joined YourTube</span>
            </div>
            {channel?.description && (
              <p className="text-sm text-gray-700 dark:text-gray-300 max-w-2xl mt-1">
                {channel.description}
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {isOwner ? (
              <>
                <Link href="/studio">
                  <Button
                    className="bg-red-600 hover:bg-red-700 text-white font-medium gap-1.5 shadow-sm"
                  >
                    <LayoutDashboard className="w-4 h-4" />
                    Creator Studio
                  </Button>
                </Link>
                <Button
                  variant="outline"
                  onClick={() => setIsDialogOpen(true)}
                  className="border-gray-300 gap-1.5"
                >
                  <SettingsIcon className="w-4 h-4 text-gray-500" />
                  Customize Channel
                </Button>
              </>
            ) : (
              <Button
                disabled={isSubscriptionLoading}
                onClick={handleSubscribeClick}
                variant={isSubscribed ? "outline" : "default"}
                className={`font-medium transition-all ${
                  isSubscribed
                    ? "bg-gray-100 dark:bg-gray-800 text-gray-800 dark:text-gray-200 border-gray-300 hover:bg-gray-200"
                    : "bg-red-600 hover:bg-red-700 text-white shadow-sm"
                }`}
              >
                {isSubscriptionLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                ) : isSubscribed ? (
                  <CheckCircle className="w-4 h-4 mr-1.5 text-green-600" />
                ) : null}
                {isSubscribed ? "Subscribed" : "Subscribe"}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Edit Profile Modal */}
      <Channeldialogue
        isopen={isDialogOpen}
        onclose={() => {
          setIsDialogOpen(false);
          if (onUpdate) onUpdate();
        }}
        channeldata={channel}
        mode="edit"
      />

      {/* Unsubscribe Confirmation Modal */}
      <Dialog open={isUnsubDialogOpen} onOpenChange={setIsUnsubDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Unsubscribe from {displayName}?</DialogTitle>
            <DialogDescription>
              You will no longer receive notifications or updates from this channel.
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
    </div>
  );
};

export default ChannelHeader;
