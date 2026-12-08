import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import DeleteVideoDialog from "@/components/DeleteVideoDialog";
import ChannelVideos from "@/components/ChannelVideos";
import axiosInstance from "@/lib/axiosinstance";
import { toast } from "sonner";

vi.mock("@/lib/axiosinstance", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe("Owner Video Deletion UI", () => {
  const sampleVideos = [
    {
      _id: "vid_123",
      videotitle: "My Tutorial Upload",
      videochanel: "Owner Channel",
      filepath: "uploads/tutorial.mp4",
      views: 15,
      createdAt: new Date().toISOString(),
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("DeleteVideoDialog shows video title, handles cancel, and disables Delete while deleting", () => {
    const onOpenChange = vi.fn();
    const onConfirm = vi.fn();

    const { rerender } = render(
      <DeleteVideoDialog
        open={true}
        onOpenChange={onOpenChange}
        videoTitle="My Tutorial Upload"
        isDeleting={false}
        onConfirm={onConfirm}
      />
    );

    expect(screen.getByText(/My Tutorial Upload/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);

    const deleteBtn = screen.getByRole("button", { name: /delete video/i });
    expect(deleteBtn).not.toBeDisabled();
    fireEvent.click(deleteBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    rerender(
      <DeleteVideoDialog
        open={true}
        onOpenChange={onOpenChange}
        videoTitle="My Tutorial Upload"
        isDeleting={true}
        onConfirm={onConfirm}
      />
    );

    expect(screen.getByRole("button", { name: /deleting\.\.\./i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /cancel/i })).toBeDisabled();
  });

  it("ChannelVideos hides Delete button for non-owners", () => {
    render(<ChannelVideos videos={sampleVideos} isOwner={false} />);
    expect(screen.getByText("My Tutorial Upload")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /delete/i })).not.toBeInTheDocument();
  });

  it("ChannelVideos lets owner open dialog, cancel, or confirm deletion", async () => {
    (axiosInstance.delete as any).mockResolvedValue({
      data: { success: true, message: "Video deleted successfully." },
    });
    const onVideoDeleted = vi.fn();

    render(
      <ChannelVideos
        videos={sampleVideos}
        isOwner={true}
        onVideoDeleted={onVideoDeleted}
      />
    );

    // Open confirmation dialog
    fireEvent.click(screen.getByRole("button", { name: /^delete$/i }));
    expect(screen.getByText(/Delete Video Permanently\?/i)).toBeInTheDocument();

    // Cancel closes dialog without calling API
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    await waitFor(() => {
      expect(screen.queryByText(/Delete Video Permanently\?/i)).not.toBeInTheDocument();
    });
    expect(axiosInstance.delete).not.toHaveBeenCalled();

    // Open again and confirm delete
    fireEvent.click(screen.getByRole("button", { name: /^delete$/i }));
    fireEvent.click(screen.getByRole("button", { name: /delete video/i }));

    await waitFor(() => {
      expect(axiosInstance.delete).toHaveBeenCalledWith("/video/vid_123");
      expect(onVideoDeleted).toHaveBeenCalledWith("vid_123");
      expect(toast.success).toHaveBeenCalledWith("Video deleted successfully.");
    });
  });

  it("ChannelVideos shows error toast when deletion API fails", async () => {
    (axiosInstance.delete as any).mockRejectedValue({
      response: { data: { message: "Forbidden: You can only delete videos that you own." } },
    });

    render(<ChannelVideos videos={sampleVideos} isOwner={true} />);

    fireEvent.click(screen.getByRole("button", { name: /^delete$/i }));
    fireEvent.click(screen.getByRole("button", { name: /delete video/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Forbidden: You can only delete videos that you own."
      );
    });
  });
});
