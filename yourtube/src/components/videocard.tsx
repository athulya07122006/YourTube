"use client";
import Link from "next/link";
import { useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Avatar, AvatarFallback } from "./ui/avatar";
import { Play, Sparkles } from "lucide-react";
import { getVideoThumbnailUrl } from "@/lib/videoUrl";

export default function VideoCard({ video }: any) {
  const [hasError, setHasError] = useState(false);
  const videoSrc = getVideoThumbnailUrl(video?.filepath);
  const timeAgo = video?.createdAt
    ? formatDistanceToNow(new Date(video.createdAt), { addSuffix: true })
    : "recently";

  return (
    <Link href={`/watch/${video?._id}`} className="group">
      <div className="space-y-3">
        <div className="relative aspect-video rounded-lg overflow-hidden bg-gray-900 flex items-center justify-center">
          {videoSrc && !hasError ? (
            <video
              src={videoSrc}
              preload="metadata"
              onError={() => setHasError(true)}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center bg-gray-800 text-gray-400 group-hover:bg-gray-700 transition-colors">
              <div className="w-12 h-12 rounded-full bg-black/40 flex items-center justify-center mb-1">
                <Play className="w-6 h-6 text-white/80 fill-white/80 ml-0.5" />
              </div>
              <span className="text-xs text-gray-400">Play video</span>
            </div>
          )}

          {video?.isPremium && (
            <div className="absolute top-2 right-2 bg-amber-500/90 text-white text-[10px] font-bold px-2 py-0.5 rounded shadow flex items-center gap-1 backdrop-blur-sm">
              <Sparkles className="w-3 h-3 fill-white" />
              <span>PREMIUM</span>
            </div>
          )}
        </div>
        <div className="flex gap-3">
          <Avatar className="w-9 h-9 flex-shrink-0">
            <AvatarFallback>{video?.videochanel?.[0] || "C"}</AvatarFallback>
          </Avatar>
          <div className="flex-1 min-w-0">
            <h3 className="font-medium text-sm line-clamp-2 group-hover:text-blue-600">
              {video?.videotitle}
            </h3>
            <p className="text-sm text-gray-600 mt-1">{video?.videochanel}</p>
            <p className="text-sm text-gray-600">
              {(video?.views || 0).toLocaleString()} views • {timeAgo}
            </p>
          </div>
        </div>
      </div>
    </Link>
  );
}
