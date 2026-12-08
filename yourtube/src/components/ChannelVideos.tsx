import { useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import axiosInstance from "@/lib/axiosinstance";
import VideoCard from "./videocard";
import { Button } from "./ui/button";
import DeleteVideoDialog from "./DeleteVideoDialog";

interface ChannelVideosProps {
  videos: any[];
  isOwner?: boolean;
  onVideoDeleted?: (videoId: string) => void;
}

export default function ChannelVideos({
  videos,
  isOwner = false,
  onVideoDeleted,
}: ChannelVideosProps) {
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleConfirmDelete = async () => {
    if (!deleteTarget?._id || isDeleting) return;
    const targetId = deleteTarget._id;
    setIsDeleting(true);
    try {
      const res = await axiosInstance.delete(`/video/${targetId}`);
      toast.success(res.data?.message || "Video deleted successfully.");
      setDeleteTarget(null);
      onVideoDeleted?.(targetId);
    } catch (err: any) {
      toast.error(
        err.response?.data?.message || "Failed to delete video. Please try again."
      );
    } finally {
      setIsDeleting(false);
    }
  };

  if (videos.length === 0) {
    return (
      <div className="text-center py-12">
        <p className="text-gray-600">No videos uploaded yet.</p>
      </div>
    );
  }

  return (
    <div>
      <h2 className="text-xl font-semibold mb-4">Videos</h2>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {videos.map((video: any) => (
          <div key={video._id} className="flex flex-col">
            <VideoCard video={video} />
            {isOwner && (
              <div className="flex justify-end pt-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-xs text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700 gap-1"
                  onClick={() => setDeleteTarget(video)}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </Button>
              </div>
            )}
          </div>
        ))}
      </div>

      <DeleteVideoDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setDeleteTarget(null);
        }}
        videoTitle={deleteTarget?.videotitle}
        isDeleting={isDeleting}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
