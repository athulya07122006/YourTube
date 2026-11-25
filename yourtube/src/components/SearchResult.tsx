import React, { useEffect, useState } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import axiosInstance from "@/lib/axiosinstance";
import { getVideoThumbnailUrl } from "@/lib/videoUrl";

const SearchResult = ({ query }: any) => {
  const [results, setResults] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";

  useEffect(() => {
    if (!query || !query.trim()) {
      setResults([]);
      setLoading(false);
      return;
    }

    const fetchSearchResults = async () => {
      setLoading(true);
      try {
        const res = await axiosInstance.get(`/video/search?q=${encodeURIComponent(query.trim())}`);
        if (Array.isArray(res.data)) {
          setResults(res.data);
        } else {
          // Fallback search over all videos
          const allRes = await axiosInstance.get("/video/getall");
          const filtered = (allRes.data || []).filter(
            (v: any) =>
              v.videotitle?.toLowerCase().includes(query.toLowerCase()) ||
              v.videochanel?.toLowerCase().includes(query.toLowerCase())
          );
          setResults(filtered);
        }
      } catch (error) {
        console.error("Error searching videos:", error);
        setResults([]);
      } finally {
        setLoading(false);
      }
    };

    fetchSearchResults();
  }, [query]);

  if (!query || !query.trim()) {
    return (
      <div className="text-center py-12">
        <p className="text-gray-600">Enter a search term to find videos and channels.</p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="text-center py-12">
        <div className="w-8 h-8 border-4 border-gray-200 border-t-red-600 rounded-full animate-spin mx-auto mb-3" />
        <p className="text-gray-500 text-sm">Searching for &quot;{query}&quot;...</p>
      </div>
    );
  }

  if (results.length === 0) {
    return (
      <div className="text-center py-12">
        <h2 className="text-xl font-semibold mb-2">No results found</h2>
        <p className="text-gray-600">
          Try different keywords or check for spelling errors.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        {results.map((video: any) => {
          const videoSrc = getVideoThumbnailUrl(video?.filepath);
          const timeAgo = video?.createdAt
            ? formatDistanceToNow(new Date(video.createdAt), { addSuffix: true })
            : "recently";

          return (
            <div key={video._id} className="flex flex-col sm:flex-row gap-4 group">
              <Link href={`/watch/${video._id}`} className="flex-shrink-0">
                <div className="relative w-full sm:w-80 aspect-video bg-gray-100 rounded-lg overflow-hidden">
                  <video
                    src={videoSrc}
                    preload="metadata"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                  />
                </div>
              </Link>

              <div className="flex-1 min-w-0 py-1">
                <Link href={`/watch/${video._id}`}>
                  <h3 className="font-medium text-lg line-clamp-2 group-hover:text-blue-600 mb-2">
                    {video.videotitle}
                  </h3>
                </Link>

                <div className="flex items-center gap-2 text-sm text-gray-600 mb-2">
                  <span>{(video.views || 0).toLocaleString()} views</span>
                  <span>•</span>
                  <span>{timeAgo}</span>
                </div>

                <Link
                  href={`/channel/${video.uploader?._id || video.uploader}`}
                  className="flex items-center gap-2 mb-2 hover:text-blue-600"
                >
                  <Avatar className="w-6 h-6">
                    <AvatarFallback className="text-xs">
                      {video.videochanel?.[0] || "C"}
                    </AvatarFallback>
                  </Avatar>
                  <span className="text-sm text-gray-600">{video.videochanel}</span>
                </Link>

                <p className="text-sm text-gray-500 line-clamp-2">
                  {video.videotitle} - Video size: {video.filesize || "Standard"}.
                </p>
              </div>
            </div>
          );
        })}
      </div>

      <div className="text-center py-6 border-t">
        <p className="text-sm text-gray-500">
          Showing {results.length} result{results.length === 1 ? "" : "s"} for &quot;{query}&quot;
        </p>
      </div>
    </div>
  );
};

export default SearchResult;
