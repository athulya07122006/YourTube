import ChannelHeader from "@/components/ChannelHeader";
import Channeltabs from "@/components/Channeltabs";
import ChannelVideos from "@/components/ChannelVideos";
import VideoUploader from "@/components/VideoUploader";
import { useUser } from "@/lib/AuthContext";
import axiosInstance from "@/lib/axiosinstance";
import { useRouter } from "next/router";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Download,
  ExternalLink,
  Settings as SettingsIcon,
  Users,
  MessageSquareWarning,
  LayoutDashboard,
} from "lucide-react";

const ChannelPage = () => {
  const router = useRouter();
  const { id } = router.query;
  const { user } = useUser();

  const [channelData, setChannelData] = useState<any>(null);
  const [videos, setVideos] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("videos");

  const isOwner = user && id && (user._id === id || user.id === id);

  const fetchChannelInfo = async () => {
    if (!id || typeof id !== "string") return;
    setLoading(true);
    try {
      // 1. Fetch channel profile
      let fetchedChannel = null;
      if (isOwner) {
        fetchedChannel = user;
      } else {
        const userRes = await axiosInstance.get(`/user/${id}`);
        fetchedChannel = userRes.data;
      }
      setChannelData(fetchedChannel);

      // 2. Fetch videos uploaded by this channel
      const vidsRes = await axiosInstance.get(`/video/channel/${id}`);
      if (Array.isArray(vidsRes.data)) {
        setVideos(vidsRes.data);
      } else {
        // Fallback: fetch all videos and filter by uploader
        const allRes = await axiosInstance.get("/video/getall");
        const filtered = (allRes.data || []).filter(
          (v: any) => v.uploader === id || v.uploader?._id === id
        );
        setVideos(filtered);
      }
    } catch (error) {
      console.error("Error fetching channel details:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchChannelInfo();
  }, [id, user]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white">
        <div className="w-8 h-8 border-4 border-gray-200 border-t-red-600 rounded-full animate-spin" />
      </div>
    );
  }

  const effectiveChannel = channelData || (isOwner ? user : { channelname: "Channel", _id: id });

  return (
    <div className="flex-1 min-h-screen bg-background text-foreground">
      <div className="max-w-full mx-auto">
        <ChannelHeader
          channel={effectiveChannel}
          user={user}
          onUpdate={fetchChannelInfo}
        />
        <Channeltabs
          activeTab={activeTab}
          onTabChange={setActiveTab}
          isOwner={!!isOwner}
        />

        {/* Settings Tab View for Channel Owner */}
        {isOwner && activeTab === "settings" ? (
          <div className="px-4 py-8 text-center max-w-lg mx-auto space-y-4">
            <div className="w-14 h-14 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto">
              <SettingsIcon className="w-7 h-7" />
            </div>
            <h3 className="text-xl font-bold text-gray-900 dark:text-gray-100">Appearance & Security Settings</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              Customize your Indian Standard Time (IST) automatic theme, manage trusted devices, and review recent login sessions.
            </p>
            <Link href="/settings">
              <Button className="rounded-full bg-red-600 hover:bg-red-700 text-white">
                Open Account Settings
                <ExternalLink className="w-4 h-4 ml-2" />
              </Button>
            </Link>
          </div>
        ) : isOwner && activeTab === "subscribers" ? (
          <div className="px-4 py-8 text-center max-w-lg mx-auto space-y-4">
            <div className="w-14 h-14 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto">
              <Users className="w-7 h-7" />
            </div>
            <h3 className="text-xl font-bold text-gray-900 dark:text-gray-100">Channel Subscribers</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              View the complete list of accounts who subscribed to your channel, their subscribe dates, and public profile links.
            </p>
            <Link href="/studio?tab=subscribers">
              <Button className="rounded-full bg-red-600 hover:bg-red-700 text-white">
                Manage Subscribers in Studio
                <ExternalLink className="w-4 h-4 ml-2" />
              </Button>
            </Link>
          </div>
        ) : isOwner && activeTab === "reported-comments" ? (
          <div className="px-4 py-8 text-center max-w-lg mx-auto space-y-4">
            <div className="w-14 h-14 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto">
              <MessageSquareWarning className="w-7 h-7" />
            </div>
            <h3 className="text-xl font-bold text-gray-900 dark:text-gray-100">Reported Comments Moderation</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              Review comments reported under your uploaded videos, inspect reporter reasons, and delete or dismiss them.
            </p>
            <Link href="/studio?tab=reports">
              <Button className="rounded-full bg-red-600 hover:bg-red-700 text-white">
                Open Moderation Dashboard
                <ExternalLink className="w-4 h-4 ml-2" />
              </Button>
            </Link>
          </div>
        ) : isOwner && activeTab === "downloads" ? (
          <div className="px-4 py-8 text-center max-w-lg mx-auto space-y-4">
            <div className="w-14 h-14 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto">
              <Download className="w-7 h-7" />
            </div>
            <h3 className="text-xl font-bold text-gray-900">Your Downloaded Videos</h3>
            <p className="text-sm text-gray-600">
              Manage all videos downloaded to your offline library, track daily quota, and view download history.
            </p>
            <Link href="/downloads">
              <Button className="rounded-full bg-red-600 hover:bg-red-700 text-white">
                Go to Downloads Library
                <ExternalLink className="w-4 h-4 ml-2" />
              </Button>
            </Link>
          </div>
        ) : (
          <>
            {/* Video Uploader only visible to channel owner */}
            {isOwner && (
              <div className="px-4 pb-8">
                <VideoUploader
                  channelId={id}
                  channelName={effectiveChannel?.channelname || effectiveChannel?.name}
                  onUploadSuccess={fetchChannelInfo}
                />
              </div>
            )}

            <div className="px-4 pb-8">
              <ChannelVideos
                videos={videos}
                isOwner={!!isOwner}
                onVideoDeleted={(deletedId: string) =>
                  setVideos((prev) => prev.filter((v) => v._id !== deletedId))
                }
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default ChannelPage;
