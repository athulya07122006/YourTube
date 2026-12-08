import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import Comments from "@/components/Comments";
import axiosInstance from "@/lib/axiosinstance";

let mockCurrentUser: any = {
  _id: "user_current",
  name: "Current User",
  email: "current@test.com",
  image: "https://example.com/avatar.png",
  role: "user",
  isModerator: false,
};

// Mock AuthContext
vi.mock("@/lib/AuthContext", () => ({
  useUser: () => ({
    user: mockCurrentUser,
    loading: false,
    login: vi.fn(),
    logout: vi.fn(),
    handlegooglesignin: vi.fn(),
  }),
}));

// Mock axiosInstance
vi.mock("@/lib/axiosinstance", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

describe("Comments Component", () => {
  const videoId = "vid_test_100";

  const sampleComments = [
    {
      _id: "comment_1",
      videoid: videoId,
      userid: "user_author_1",
      usercommented: "Sarah Jenkins",
      userimage: "https://example.com/sarah.jpg",
      commentbody: "This tutorial helped me understand the concepts thoroughly!",
      commentedon: new Date(Date.now() - 3600000).toISOString(),
      createdAt: new Date(Date.now() - 3600000).toISOString(),
      likesCount: 12,
      dislikesCount: 1,
      userReaction: null,
      userReported: false,
      originalLanguage: "en",
    },
    {
      _id: "comment_2",
      videoid: videoId,
      userid: "user_author_2",
      usercommented: "David Miller",
      userimage: "https://example.com/david.jpg",
      commentbody: "Excellent video quality and audio fidelity.",
      commentedon: new Date(Date.now() - 7200000).toISOString(),
      createdAt: new Date(Date.now() - 7200000).toISOString(),
      likesCount: 4,
      dislikesCount: 0,
      userReaction: null,
      userReported: false,
      originalLanguage: "en",
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockCurrentUser = {
      _id: "user_current",
      name: "Current User",
      email: "current@test.com",
      image: "https://example.com/avatar.png",
      role: "user",
      isModerator: false,
    };

    (axiosInstance.get as any).mockResolvedValue({
      data: sampleComments,
    });
  });

  it("renders loading spinner initially and then renders comments with author and text", async () => {
    render(<Comments videoId={videoId} />);

    // Shows loading indicator initially
    expect(screen.getByText(/loading discussion.../i)).toBeInTheDocument();

    // After API resolves
    await waitFor(() => {
      expect(screen.getByText("Sarah Jenkins")).toBeInTheDocument();
      expect(screen.getByText("David Miller")).toBeInTheDocument();
      expect(
        screen.getByText("This tutorial helped me understand the concepts thoroughly!")
      ).toBeInTheDocument();
    });

    expect(axiosInstance.get).toHaveBeenCalledWith(`/comment/${videoId}`);
  });

  it("validates that empty or whitespace comments cannot be submitted and button remains disabled", async () => {
    render(<Comments videoId={videoId} />);

    await waitFor(() => {
      expect(screen.getByText("Sarah Jenkins")).toBeInTheDocument();
    });

    const commentBtn = screen.getByRole("button", { name: /^comment$/i });
    expect(commentBtn).toBeInTheDocument();
    expect(commentBtn).toBeDisabled();

    // Type whitespace
    const textarea = screen.getByPlaceholderText(/add a comment.../i);
    fireEvent.change(textarea, { target: { value: "    " } });
    expect(commentBtn).toBeDisabled();

    // Type valid text -> enables button
    fireEvent.change(textarea, { target: { value: "Valid comment text" } });
    expect(commentBtn).not.toBeDisabled();

    // Clear back to empty -> disables button
    fireEvent.change(textarea, { target: { value: "" } });
    expect(commentBtn).toBeDisabled();

    expect(axiosInstance.post).not.toHaveBeenCalled();
  });

  it("submits a new comment successfully and updates the list", async () => {
    const newCreatedComment = {
      _id: "comment_new_99",
      videoid: videoId,
      userid: "user_current",
      usercommented: "Current User",
      commentbody: "Great work on this video series!",
      commentedon: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      likesCount: 0,
      dislikesCount: 0,
      originalLanguage: "en",
    };

    (axiosInstance.post as any).mockResolvedValue({
      data: {
        comment: true,
        data: newCreatedComment,
      },
    });

    render(<Comments videoId={videoId} />);

    await waitFor(() => {
      expect(screen.getByText("Sarah Jenkins")).toBeInTheDocument();
    });

    const textarea = screen.getByPlaceholderText(/add a comment.../i);
    fireEvent.change(textarea, { target: { value: "Great work on this video series!" } });

    const commentBtn = screen.getByRole("button", { name: /^comment$/i });
    fireEvent.click(commentBtn);

    await waitFor(() => {
      expect(axiosInstance.post).toHaveBeenCalledWith(
        "/comment/postcomment",
        expect.objectContaining({
          videoid: videoId,
          commentbody: "Great work on this video series!",
        })
      );
      expect(screen.getByText("Great work on this video series!")).toBeInTheDocument();
    });
  });

  it("performs translation action and displays translated content", async () => {
    (axiosInstance.post as any).mockResolvedValue({
      data: {
        translatedText: "इस ट्यूटोरियल ने मुझे अवधारणाओं को अच्छी तरह से समझने में मदद की!",
        originalLanguage: "en",
      },
    });

    render(<Comments videoId={videoId} />);

    await waitFor(() => {
      expect(screen.getByText("Sarah Jenkins")).toBeInTheDocument();
    });

    // Find translate button for the first comment
    const translateBtns = screen.getAllByRole("button", { name: /translate/i });
    expect(translateBtns.length).toBeGreaterThan(0);

    fireEvent.click(translateBtns[0]);

    await waitFor(() => {
      expect(axiosInstance.post).toHaveBeenCalledWith(
        "/comment/comment_1/translate",
        expect.objectContaining({ targetLang: "en" })
      );
      expect(
        screen.getByText("इस ट्यूटोरियल ने मुझे अवधारणाओं को अच्छी तरह से समझने में मदद की!")
      ).toBeInTheDocument();
    });
  });

  it("handles like and dislike interactions with optimistic updates and API call", async () => {
    (axiosInstance.post as any).mockResolvedValue({
      data: {
        success: true,
        reaction: "like",
        likesCount: 13,
        dislikesCount: 1,
      },
    });

    render(<Comments videoId={videoId} />);

    await waitFor(() => {
      expect(screen.getByText("Sarah Jenkins")).toBeInTheDocument();
      expect(screen.getByText("12")).toBeInTheDocument(); // initial likes for comment_1
    });

    // Find the like button for comment_1 containing "12"
    const likeButton = screen.getByText("12").closest("button");
    expect(likeButton).toBeInTheDocument();

    if (likeButton) {
      fireEvent.click(likeButton);
    }

    await waitFor(() => {
      expect(axiosInstance.post).toHaveBeenCalledWith(
        "/comment/comment_1/react",
        { reactionType: "like" }
      );
      expect(screen.getByText("13")).toBeInTheDocument();
    });
  });

  it("opens report dialog and submits report successfully", async () => {
    (axiosInstance.post as any).mockResolvedValue({
      data: {
        success: true,
        message: "Comment reported to moderators successfully.",
      },
    });

    render(<Comments videoId={videoId} />);

    await waitFor(() => {
      expect(screen.getByText("Sarah Jenkins")).toBeInTheDocument();
    });

    // Find more dropdown triggers (three dots button)
    const moreTriggers = document.querySelectorAll("[data-slot='dropdown-menu-trigger']");
    expect(moreTriggers.length).toBeGreaterThan(0);

    // Radix UI dropdown trigger responds to pointerDown
    fireEvent.pointerDown(moreTriggers[1], { button: 0 });

    // Click Report menu item
    await waitFor(() => {
      expect(screen.getByText("Report")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Report"));

    // Report dialog header
    await waitFor(() => {
      expect(screen.getByText(/report comment/i)).toBeInTheDocument();
    });

    // Submit report inside dialog
    const submitReportBtn = screen.getByRole("button", { name: /submit report/i });
    fireEvent.click(submitReportBtn);

    await waitFor(() => {
      expect(axiosInstance.post).toHaveBeenCalledWith(
        "/comment/comment_1/report",
        expect.objectContaining({
          reason: "harassment_bullying",
        })
      );
    });
  });

  it("handles API error when loading comments gracefully", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    (axiosInstance.get as any).mockRejectedValue(new Error("Network Error"));

    render(<Comments videoId={videoId} />);

    await waitFor(() => {
      // Loader finishes and empty state or zero comments header appears
      expect(screen.queryByText(/loading discussion.../i)).not.toBeInTheDocument();
      expect(screen.getByText("0 Comments")).toBeInTheDocument();
    });

    consoleSpy.mockRestore();
  });

  it("displays sanitized translation error message and clears loading state on API failure", async () => {
    (axiosInstance.post as any).mockRejectedValue({
      response: {
        data: {
          message: "Translation failed. Please try again later.",
        },
      },
    });

    render(<Comments videoId={videoId} />);

    await waitFor(() => {
      expect(screen.getByText("Sarah Jenkins")).toBeInTheDocument();
    });

    const translateBtns = screen.getAllByRole("button", { name: /translate/i });
    fireEvent.click(translateBtns[0]);

    await waitFor(() => {
      expect(screen.getByText("Translation failed. Please try again later.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
      expect(translateBtns[0]).not.toBeDisabled();
    });
  });

  it("clears loading state if translation API returns empty payload", async () => {
    (axiosInstance.post as any).mockResolvedValue({
      data: {
        translatedText: "",
      },
    });

    render(<Comments videoId={videoId} />);

    await waitFor(() => {
      expect(screen.getByText("Sarah Jenkins")).toBeInTheDocument();
    });

    const translateBtns = screen.getAllByRole("button", { name: /translate/i });
    fireEvent.click(translateBtns[0]);

    await waitFor(() => {
      expect(screen.getByText("Translation failed. Please try again later.")).toBeInTheDocument();
      expect(translateBtns[0]).not.toBeDisabled();
    });
  });
});
