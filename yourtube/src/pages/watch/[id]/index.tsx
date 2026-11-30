import Comments from "@/components/Comments";
import RelatedVideos from "@/components/RelatedVideos";
import VideoInfo from "@/components/VideoInfo";
import Videopplayer from "@/components/Videopplayer";
import AdBanner from "@/components/AdBanner";
import axiosInstance from "@/lib/axiosinstance";
import { useRouter } from "next/router";
import React, { useEffect, useState } from "react";

const WatchPage = () => {
  const router = useRouter();
  const { id } = router.query;
  const [currentVideo, setCurrentVideo] = useState<any>(null);
  const [allVideos, setAllVideos] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id || typeof id !== "string") return;

    const fetchVideoData = async () => {
      setLoading(true);
      setError(null);
      try {
        // Fetch specific video and related videos
        const [singleRes, allRes] = await Promise.allSettled([
          axiosInstance.get(`/video/get/${id}`),
          axiosInstance.get("/video/getall"),
        ]);

        let foundVideo = null;
        if (singleRes.status === "fulfilled" && singleRes.value.data) {
          foundVideo = singleRes.value.data;
        }

        let list: any[] = [];
        if (allRes.status === "fulfilled" && Array.isArray(allRes.value.data)) {
          list = allRes.value.data;
          if (!foundVideo) {
            foundVideo = list.find((v: any) => v._id === id);
          }
        }

        if (foundVideo) {
          setCurrentVideo(foundVideo);
          setAllVideos(list.filter((v: any) => v._id !== id));
        } else {
          setError("Video not found");
        }
      } catch (err: any) {
        console.error("Error fetching watch video:", err);
        setError("Failed to load video");
      } finally {
        setLoading(false);
      }
    };

    fetchVideoData();
  }, [id]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-foreground">
        <div className="text-center">
          <div className="w-10 h-10 border-4 border-muted border-t-red-600 rounded-full animate-spin mx-auto mb-4" />
          <p className="text-muted-foreground">Loading video...</p>
        </div>
      </div>
    );
  }

  if (error || !currentVideo) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-foreground">
        <div className="text-center p-8 max-w-md">
          <h2 className="text-2xl font-bold mb-2">Video Unavailable</h2>
          <p className="text-muted-foreground mb-4">
            {error || "This video is not available or has been removed."}
          </p>
          <button
            onClick={() => router.push("/")}
            className="px-4 py-2 bg-red-600 text-white rounded-md hover:bg-red-700 font-medium"
          >
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  const handleNextVideo = () => {
    if (allVideos && allVideos.length > 0) {
      router.push(`/watch/${allVideos[0]._id}`);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="max-w-7xl mx-auto px-0 py-2 sm:p-4">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-6">
          <div className="lg:col-span-2 space-y-4">
            {/* Edge-to-edge cinema container on mobile, rounded-xl on tablet/desktop */}
            <div className="w-full overflow-hidden sm:rounded-xl shadow-lg bg-black">
              <Videopplayer
                video={currentVideo}
                nextVideo={allVideos && allVideos.length > 0 ? allVideos[0] : null}
                onNextVideo={handleNextVideo}
              />
            </div>
            <div className="px-3 sm:px-0 space-y-4">
              <VideoInfo video={currentVideo} />
              <AdBanner />
              <Comments videoId={id} />
            </div>
          </div>
          <div className="px-3 sm:px-0 space-y-4">
            <h2 className="text-lg font-semibold tracking-tight">Related videos</h2>
            <RelatedVideos videos={allVideos} />
          </div>
        </div>
      </div>
    </div>
  );
};

export default WatchPage;
