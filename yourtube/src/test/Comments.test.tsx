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

  let fetchMock: any;

  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    fetchMock = vi.fn();
    global.fetch = fetchMock;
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

  it("performs direct browser Google GTX translation and displays translated content", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => "application/json; charset=utf-8" },
      text: async () =>
        JSON.stringify([
          [["इस ट्यूटोरियल ने मुझे अवधारणाओं को अच्छी तरह से समझने में मदद की!", "This tutorial helped...", null, null, 1]],
          null,
          "en",
        ]),
    });

    render(<Comments videoId={videoId} />);

    await waitFor(() => {
      expect(screen.getByText("Sarah Jenkins")).toBeInTheDocument();
    });

    const translateBtns = screen.getAllByRole("button", { name: /translate/i });
    expect(translateBtns.length).toBeGreaterThan(0);

    fireEvent.click(translateBtns[0]);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q="),
        expect.objectContaining({
          method: "GET",
          credentials: "omit",
          referrerPolicy: "no-referrer",
        })
      );
      const fetchOpts = fetchMock.mock.calls[0][1];
      expect(fetchOpts.headers).toBeUndefined();
      expect(axiosInstance.post).not.toHaveBeenCalled();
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

  it("displays rate-limit message and clears loading state on GTX HTTP 429 without falling back to Render", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 429,
      headers: { get: () => "text/html" },
      text: async () => "<html>429 Too Many Requests</html>",
    });

    render(<Comments videoId={videoId} />);

    await waitFor(() => {
      expect(screen.getByText("Sarah Jenkins")).toBeInTheDocument();
    });

    const translateBtns = screen.getAllByRole("button", { name: /translate/i });
    fireEvent.click(translateBtns[0]);

    await waitFor(() => {
      expect(
        screen.getByText("Translation service is busy right now. Please try again in a moment.")
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
      expect(axiosInstance.post).not.toHaveBeenCalled();
      expect(translateBtns[0]).not.toBeDisabled();
    });
  });

  it("displays sanitized error message on network failure and clears loading state", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    render(<Comments videoId={videoId} />);

    await waitFor(() => {
      expect(screen.getByText("Sarah Jenkins")).toBeInTheDocument();
    });

    const translateBtns = screen.getAllByRole("button", { name: /translate/i });
    fireEvent.click(translateBtns[0]);

    await waitFor(() => {
      expect(screen.getByText("Translation failed. Please try again later.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
      expect(axiosInstance.post).not.toHaveBeenCalled();
      expect(translateBtns[0]).not.toBeDisabled();
    });
  });

  it("aborts and displays timeout message after 8 seconds when Google GTX stalls", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchMock.mockImplementation((_url: string, opts: any) =>
        new Promise((_resolve, reject) => {
          opts?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        })
      );

      render(<Comments videoId={videoId} />);

      await waitFor(() => {
        expect(screen.getByText("Sarah Jenkins")).toBeInTheDocument();
      });

      const translateBtns = screen.getAllByRole("button", { name: /translate/i });
      fireEvent.click(translateBtns[0]);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(8100);
      });

      await waitFor(() => {
        expect(
          screen.getByText("Translation request timed out. Please try again.")
        ).toBeInTheDocument();
        expect(translateBtns[0]).not.toBeDisabled();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears loading state if Google GTX returns empty translation payload", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      text: async () => JSON.stringify([[["   ", "hello"]], null, "en"]),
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

  it("uses pre-loaded MongoDB translations cleanly while bypassing stale editedAt and mock entries", async () => {
    const t0 = new Date(Date.now() - 10000).toISOString();
    const tNewerEdit = new Date(Date.now() - 2000).toISOString();

    (axiosInstance.get as any).mockResolvedValue({
      data: [
        {
          ...sampleComments[0],
          translations: {
            hi: {
              text: "MongoDB cached Hindi translation",
              provider: "google",
              translatedAt: t0,
            },
          },
        },
        {
          ...sampleComments[1],
          editedAt: tNewerEdit,
          translations: {
            hi: {
              text: "Outdated pre-edit Hindi translation",
              provider: "google",
              translatedAt: t0,
            },
          },
        },
      ],
    });

    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      text: async () =>
        JSON.stringify([[["Fresh Hindi translation after edit", "Excellent...", null, null, 1]], null, "en"]),
    });

    render(<Comments videoId={videoId} />);

    await waitFor(() => {
      expect(screen.getByText("Sarah Jenkins")).toBeInTheDocument();
    });

    const selects = screen.getAllByRole("combobox");
    // 1. Fresh MongoDB cache hit for comment_1 -> 0 fetch calls
    fireEvent.change(selects[0], { target: { value: "hi" } });
    fireEvent.click(screen.getAllByRole("button", { name: /translate/i })[0]);

    await waitFor(() => {
      expect(screen.getByText("MongoDB cached Hindi translation")).toBeInTheDocument();
    });
    expect(fetchMock).not.toHaveBeenCalled();

    // 2. Stale editedAt cache on comment_2 -> calls GTX fetch
    fireEvent.change(selects[1], { target: { value: "hi" } });
    fireEvent.click(screen.getAllByRole("button", { name: /translate/i })[0]);

    await waitFor(() => {
      expect(screen.getByText("Fresh Hindi translation after edit")).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("caches browser translations in sessionStorage across component remounts and supports all 10 languages", async () => {
    const all10 = ["en", "hi", "ml", "ta", "te", "kn", "es", "fr", "de", "ar"];
    fetchMock.mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      const tl = parsed.searchParams.get("tl") || "en";
      return {
        ok: true,
        status: 200,
        headers: { get: () => "application/json" },
        text: async () => JSON.stringify([[[`Translated_${tl}`, "orig"]], null, "en"]),
      };
    });

    const { unmount } = render(<Comments videoId={videoId} />);

    await waitFor(() => {
      expect(screen.getByText("Sarah Jenkins")).toBeInTheDocument();
    });

    for (const lang of all10) {
      const selects = screen.getAllByRole("combobox");
      fireEvent.change(selects[0], { target: { value: lang } });
      fireEvent.click(screen.getAllByRole("button", { name: /translate/i })[0]);

      await waitFor(() => {
        expect(screen.getByText(`Translated_${lang}`)).toBeInTheDocument();
      });

      // Return to original view so language select reappears for the next language
      fireEvent.click(screen.getAllByRole("button", { name: /show original/i })[0]);
    }

    expect(fetchMock).toHaveBeenCalledTimes(all10.length);

    // Remount and translate to "ml" -> served from sessionStorage with 0 new fetch calls
    unmount();
    render(<Comments videoId={videoId} />);

    await waitFor(() => {
      expect(screen.getByText("Sarah Jenkins")).toBeInTheDocument();
    });

    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "ml" } });
    fireEvent.click(screen.getAllByRole("button", { name: /translate/i })[0]);

    await waitFor(() => {
      expect(screen.getByText("Translated_ml")).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(all10.length);
  });
});
