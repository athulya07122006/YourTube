import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { getVideoThumbnailUrl } from "@/lib/videoUrl";

interface RelatedVideosProps {
  videos: Array<{
    _id: string;
    videotitle: string;
    videochanel: string;
    views: number;
    filepath?: string;
    createdAt: string;
  }>;
}

export default function RelatedVideos({ videos }: RelatedVideosProps) {
  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";

  if (!videos || videos.length === 0) {
    return <p className="text-sm text-gray-500">No related videos available.</p>;
  }

  return (
    <div className="space-y-2">
      {videos.map((video) => {
        const videoSrc = getVideoThumbnailUrl(video?.filepath);
        const timeAgo = video.createdAt
          ? formatDistanceToNow(new Date(video.createdAt), { addSuffix: true })
          : "recently";

        return (
          <Link
            key={video._id}
            href={`/watch/${video._id}`}
            className="flex gap-2 group"
          >
            <div className="relative w-40 aspect-video bg-gray-100 rounded overflow-hidden flex-shrink-0">
              <video
                src={videoSrc}
                preload="metadata"
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
              />
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="font-medium text-sm line-clamp-2 group-hover:text-blue-600">
                {video.videotitle}
              </h3>
              <p className="text-xs text-gray-600 mt-1">{video.videochanel}</p>
              <p className="text-xs text-gray-600">
                {(video.views || 0).toLocaleString()} views • {timeAgo}
              </p>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
