"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { MoreVertical, X, Clock, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import axiosInstance from "@/lib/axiosinstance";
import { useUser } from "@/lib/AuthContext";
import { getVideoThumbnailUrl } from "@/lib/videoUrl";

export default function HistoryContent() {
  const [history, setHistory] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const { user } = useUser();
  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";

  useEffect(() => {
    if (user?._id) {
      loadHistory();
    } else {
      setLoading(false);
    }
  }, [user?._id]);

  const loadHistory = async () => {
    if (!user?._id) return;
    setLoading(true);
    try {
      const historyData = await axiosInstance.get(`/history/${user._id}`);
      if (Array.isArray(historyData.data)) {
        setHistory(historyData.data.filter((item) => item.videoid !== null));
      }
    } catch (error) {
      console.error("Error loading history:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleRemoveFromHistory = async (historyId: string) => {
    try {
      await axiosInstance.delete(`/history/${historyId}`);
      setHistory((prev) => prev.filter((item) => item._id !== historyId));
    } catch (error) {
      console.error("Error removing from history:", error);
    }
  };

  const handleClearAllHistory = async () => {
    if (!user?._id) return;
    if (!confirm("Are you sure you want to clear your entire watch history?")) return;
    try {
      await axiosInstance.delete(`/history/clear/${user._id}`);
      setHistory([]);
    } catch (error) {
      console.error("Error clearing history:", error);
    }
  };

  if (!user) {
    return (
      <div className="text-center py-12">
        <Clock className="w-16 h-16 mx-auto text-gray-400 mb-4" />
        <h2 className="text-xl font-semibold mb-2">Keep track of what you watch</h2>
        <p className="text-gray-600">Watch history isn&apos;t viewable when signed out.</p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="text-center py-12">
        <div className="w-8 h-8 border-4 border-gray-200 border-t-red-600 rounded-full animate-spin mx-auto mb-3" />
        <p className="text-gray-500">Loading history...</p>
      </div>
    );
  }

  if (history.length === 0) {
    return (
      <div className="text-center py-12">
        <Clock className="w-16 h-16 mx-auto text-gray-400 mb-4" />
        <h2 className="text-xl font-semibold mb-2">No watch history yet</h2>
        <p className="text-gray-600">Videos you watch will appear here.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center pb-2 border-b">
        <p className="text-sm font-medium text-gray-600">{history.length} video{history.length === 1 ? "" : "s"}</p>
        <Button
          variant="outline"
          size="sm"
          className="text-red-600 hover:text-red-700 hover:bg-red-50 flex items-center gap-1.5"
          onClick={handleClearAllHistory}
        >
          <Trash2 className="w-4 h-4" />
          Clear all watch history
        </Button>
      </div>

      <div className="space-y-4">
        {history.map((item) => {
          if (!item.videoid) return null;
          const videoSrc = getVideoThumbnailUrl(item.videoid.filepath);

          return (
            <div key={item._id} className="flex gap-4 group">
              <Link href={`/watch/${item.videoid._id}`} className="flex-shrink-0">
                <div className="relative w-40 aspect-video bg-gray-100 rounded overflow-hidden">
                  <video
                    src={videoSrc}
                    preload="metadata"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                  />
                </div>
              </Link>

              <div className="flex-1 min-w-0">
                <Link href={`/watch/${item.videoid._id}`}>
                  <h3 className="font-medium text-sm line-clamp-2 group-hover:text-blue-600 mb-1">
                    {item.videoid.videotitle}
                  </h3>
                </Link>
                <p className="text-sm text-gray-600">{item.videoid.videochanel}</p>
                <p className="text-sm text-gray-600">
                  {(item.videoid.views || 0).toLocaleString()} views •{" "}
                  {item.videoid.createdAt
                    ? formatDistanceToNow(new Date(item.videoid.createdAt), { addSuffix: true })
                    : ""}
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  Watched {item.watchedon || item.createdAt
                    ? formatDistanceToNow(new Date(item.watchedon || item.createdAt), { addSuffix: true })
                    : "recently"}
                </p>
              </div>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="opacity-0 group-hover:opacity-100"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => handleRemoveFromHistory(item._id)}>
                    <X className="w-4 h-4 mr-2" />
                    Remove from watch history
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        })}
      </div>
    </div>
  );
}
