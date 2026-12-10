import React, { useEffect, useState, useMemo } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";
import { Textarea } from "./ui/textarea";
import { Input } from "./ui/input";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "./ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { formatDistanceToNow } from "date-fns";
import { useUser } from "@/lib/AuthContext";
import axiosInstance from "@/lib/axiosinstance";
import {
  ThumbsUp,
  ThumbsDown,
  Flag,
  Languages,
  MapPin,
  RotateCcw,
  Edit2,
  Trash2,
  Shield,
  AlertTriangle,
  CheckCircle2,
  MoreVertical,
  ChevronDown,
  Loader2,
  X,
} from "lucide-react";

interface CachedMongoTranslation {
  text?: string;
  provider?: string;
  translatedAt?: string | Date;
}

interface Comment {
  _id: string;
  videoid: string;
  userid: string;
  commentbody: string;
  usercommented: string;
  userimage?: string;
  commentedon: string;
  createdAt?: string;
  editedAt?: string;
  originalLanguage?: string;
  translations?: Record<string, CachedMongoTranslation>;
  moderationStatus?: "visible" | "pending" | "flagged" | "hidden" | "removed";
  moderationFlags?: string[];
  locationDisplayEnabled?: boolean;
  publicLocation?: string;
  likesCount?: number;
  dislikesCount?: number;
  reportsCount?: number;
  userReaction?: "like" | "dislike" | null;
  userReported?: boolean;
}

interface ModerationQueueItem extends Comment {
  videoid: any;
  reports?: Array<{
    _id: string;
    reason: string;
    details: string;
    reporterId?: { name: string; email: string };
    createdAt: string;
  }>;
}

const SUPPORTED_LANGUAGES = [
  { code: "en", name: "English" },
  { code: "hi", name: "Hindi (हिन्दी)" },
  { code: "ml", name: "Malayalam (മലയാളം)" },
  { code: "ta", name: "Tamil (தமிழ்)" },
  { code: "te", name: "Telugu (తెలుగు)" },
  { code: "kn", name: "Kannada (ಕನ್ನಡ)" },
  { code: "es", name: "Spanish (Español)" },
  { code: "fr", name: "French (Français)" },
  { code: "de", name: "German (Deutsch)" },
  { code: "ar", name: "Arabic (العربية)" },
];

const LANGUAGE_LABELS: Record<string, string> = {
  en: "English",
  hi: "Hindi",
  ml: "Malayalam",
  ta: "Tamil",
  te: "Telugu",
  kn: "Kannada",
  es: "Spanish",
  fr: "French",
  de: "German",
  ar: "Arabic",
  ru: "Russian",
  zh: "Chinese",
  ja: "Japanese",
  ko: "Korean",
};

const REPORT_REASONS = [
  { id: "harassment_bullying", label: "Harassment or bullying" },
  { id: "hate_speech", label: "Hate speech" },
  { id: "abusive_language", label: "Abusive or offensive language" },
  { id: "spam_misleading", label: "Spam or misleading content" },
  { id: "sexual_inappropriate", label: "Sexual or inappropriate content" },
  { id: "threats_violence", label: "Threats or violence" },
  { id: "other", label: "Other" },
];

const GTX_TIMEOUT_MS = 8000;

const decodeHtmlEntities = (str: string): string => {
  if (!str) return str;
  return str
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
};

const isStaleMockText = (text: string, provider?: string): boolean =>
  provider === "mock" || /^\[.*?\]\s/.test(text);

const getSessionTranslationKey = (
  commentId: string,
  targetLang: string,
  editedAt?: string
): string => {
  const version = editedAt ? String(editedAt) : "unmodified";
  return `yourtube:comment-translation:${commentId}:${targetLang}:${version}`;
};

const readSessionTranslation = (
  commentId: string,
  targetLang: string,
  editedAt?: string
): { translatedText: string; originalLang: string } | null => {
  if (typeof window === "undefined" || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(
      getSessionTranslationKey(commentId, targetLang, editedAt)
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.translatedText === "string" &&
      parsed.translatedText.trim() &&
      !isStaleMockText(parsed.translatedText)
    ) {
      return {
        translatedText: parsed.translatedText,
        originalLang: typeof parsed.originalLang === "string" ? parsed.originalLang : "en",
      };
    }
  } catch {
    // Ignore storage read errors in restricted browser contexts
  }
  return null;
};

const writeSessionTranslation = (
  commentId: string,
  targetLang: string,
  editedAt: string | undefined,
  value: { translatedText: string; originalLang: string }
) => {
  if (typeof window === "undefined" || !window.sessionStorage) return;
  try {
    window.sessionStorage.setItem(
      getSessionTranslationKey(commentId, targetLang, editedAt),
      JSON.stringify(value)
    );
  } catch {
    // Ignore quota / private mode storage errors
  }
};

const getValidMongoTranslation = (
  comment: Comment,
  targetLang: string
): { translatedText: string; originalLang: string } | null => {
  const entry = comment.translations?.[targetLang];
  if (!entry || typeof entry.text !== "string" || !entry.text.trim()) {
    return null;
  }
  if (isStaleMockText(entry.text, entry.provider)) {
    return null;
  }
  if (comment.editedAt) {
    const editedMs = new Date(comment.editedAt).getTime();
    const translatedMs = entry.translatedAt ? new Date(entry.translatedAt).getTime() : NaN;
    if (Number.isNaN(translatedMs) || Number.isNaN(editedMs) || editedMs > translatedMs) {
      return null;
    }
  }
  return {
    translatedText: entry.text,
    originalLang: comment.originalLanguage || "en",
  };
};

const Comments = ({ videoId }: any) => {
  const { user } = useUser();

  // State: Comments list
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortBy, setSortBy] = useState<"top" | "newest">("newest");

  // State: Composer
  const [newComment, setNewComment] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [showLocationInput, setShowLocationInput] = useState(false);
  const [userLocation, setUserLocation] = useState("");

  // State: Edit
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [isEditingSaving, setIsEditingSaving] = useState(false);
  const [editLocationEnabled, setEditLocationEnabled] = useState(false);
  const [editLocationText, setEditLocationText] = useState("");

  // State: Translation (Key: commentId -> { translatedText, targetLang, originalLang, showingOriginal, loading, error, editedAt })
  const [translations, setTranslations] = useState<
    Record<
      string,
      {
        translatedText: string;
        targetLang: string;
        originalLang: string;
        showingOriginal: boolean;
        loading: boolean;
        error?: string | null;
        editedAt?: string;
      }
    >
  >({});
  const [selectedTargetLangs, setSelectedTargetLangs] = useState<Record<string, string>>({});

  // State: Report Dialog
  const [reportingCommentId, setReportingCommentId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState("harassment_bullying");
  const [reportDetails, setReportDetails] = useState("");
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const [reportSuccessMessage, setReportSuccessMessage] = useState<string | null>(null);
  const [reportErrorMessage, setReportErrorMessage] = useState<string | null>(null);

  // State: Moderator Review Queue
  const [isModeratorModalOpen, setIsModeratorModalOpen] = useState(false);
  const [modQueue, setModQueue] = useState<ModerationQueueItem[]>([]);
  const [loadingModQueue, setLoadingModQueue] = useState(false);
  const [modActionReason, setModActionReason] = useState("");
  const [actionInProgressId, setActionInProgressId] = useState<string | null>(null);

  const isUserModerator = Boolean(
    user?.isModerator === true || user?.role === "moderator" || user?.role === "admin"
  );

  // Load comments
  const loadComments = async () => {
    if (!videoId) return;
    setLoading(true);
    try {
      const res = await axiosInstance.get(`/comment/${videoId}`);
      if (Array.isArray(res.data)) {
        setComments(res.data);
      }
    } catch (error) {
      console.error("Error loading comments:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadComments();
  }, [videoId, user?._id]);

  // Sorted Comments
  const sortedComments = useMemo(() => {
    return [...comments].sort((a, b) => {
      if (sortBy === "top") {
        const scoreA = (a.likesCount || 0) - (a.dislikesCount || 0);
        const scoreB = (b.likesCount || 0) - (b.dislikesCount || 0);
        return scoreB - scoreA;
      }
      const timeA = new Date(a.createdAt || a.commentedon).getTime();
      const timeB = new Date(b.createdAt || b.commentedon).getTime();
      return timeB - timeA;
    });
  }, [comments, sortBy]);

  // 1. Submit New Comment
  const handleSubmitComment = async () => {
    if (!user) {
      setComposerError("Please sign in to post a comment.");
      return;
    }

    const trimmed = newComment.trim();
    if (!trimmed) {
      setComposerError("Comment text cannot be empty.");
      return;
    }

    if (trimmed.length > 1000) {
      setComposerError("Comment cannot exceed 1000 characters.");
      return;
    }

    setIsSubmitting(true);
    setComposerError(null);

    try {
      const payload = {
        videoid: videoId,
        commentbody: trimmed,
        locationDisplayEnabled: showLocationInput && Boolean(userLocation.trim()),
        publicLocation: showLocationInput ? userLocation.trim() : "",
      };

      const res = await axiosInstance.post("/comment/postcomment", payload);

      if (res.data?.comment && res.data.data) {
        const created: Comment = res.data.data;
        setComments((prev) => [created, ...prev]);
        setNewComment("");
        setUserLocation("");
        setShowLocationInput(false);
      }
    } catch (error: any) {
      const msg =
        error.response?.data?.message ||
        "Failed to post comment. Please check community guidelines.";
      setComposerError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  // 2. Edit Comment
  const handleStartEdit = (comment: Comment) => {
    setEditingCommentId(comment._id);
    setEditText(comment.commentbody);
    setEditError(null);
    setEditLocationEnabled(Boolean(comment.locationDisplayEnabled));
    setEditLocationText(comment.publicLocation || "");
  };

  const handleUpdateComment = async () => {
    if (!editText.trim() || !editingCommentId) return;

    setIsEditingSaving(true);
    setEditError(null);

    try {
      const res = await axiosInstance.patch(`/comment/${editingCommentId}`, {
        commentbody: editText.trim(),
        locationDisplayEnabled: editLocationEnabled && Boolean(editLocationText.trim()),
        publicLocation: editLocationEnabled ? editLocationText.trim() : "",
      });

      if (res.data) {
        setComments((prev) =>
          prev.map((c) =>
            c._id === editingCommentId
              ? {
                  ...c,
                  commentbody: res.data.commentbody,
                  originalLanguage: res.data.originalLanguage,
                  editedAt: res.data.editedAt,
                  moderationStatus: res.data.moderationStatus,
                  locationDisplayEnabled: res.data.locationDisplayEnabled,
                  publicLocation: res.data.publicLocation,
                }
              : c
          )
        );
        setEditingCommentId(null);
        setEditText("");
        setEditLocationText("");
        setEditLocationEnabled(false);
      }
    } catch (error: any) {
      const msg = error.response?.data?.message || "Failed to update comment.";
      setEditError(msg);
    } finally {
      setIsEditingSaving(false);
    }
  };

  // 3. Delete Comment
  const handleDeleteComment = async (id: string) => {
    if (!confirm("Are you sure you want to delete this comment?")) return;
    try {
      const res = await axiosInstance.delete(`/comment/${id}`);
      if (res.data?.comment) {
        setComments((prev) => prev.filter((c) => c._id !== id));
      }
    } catch (error) {
      console.error("Error deleting comment:", error);
    }
  };

  // 4. Reactions (Like / Dislike)
  const handleReaction = async (commentId: string, reactionType: "like" | "dislike") => {
    if (!user) {
      alert("Please sign in to react to comments.");
      return;
    }

    // Optimistic UI update
    setComments((prev) =>
      prev.map((c) => {
        if (c._id !== commentId) return c;
        const currentReaction = c.userReaction;
        let newReaction: "like" | "dislike" | null = reactionType;
        let likesCount = c.likesCount || 0;
        let dislikesCount = c.dislikesCount || 0;

        if (currentReaction === reactionType) {
          // Toggle off
          newReaction = null;
          if (reactionType === "like") likesCount = Math.max(0, likesCount - 1);
          else dislikesCount = Math.max(0, dislikesCount - 1);
        } else if (currentReaction) {
          // Switch reaction
          if (reactionType === "like") {
            likesCount += 1;
            dislikesCount = Math.max(0, dislikesCount - 1);
          } else {
            dislikesCount += 1;
            likesCount = Math.max(0, likesCount - 1);
          }
        } else {
          // First reaction
          if (reactionType === "like") likesCount += 1;
          else dislikesCount += 1;
        }

        return { ...c, userReaction: newReaction, likesCount, dislikesCount };
      })
    );

    try {
      const res = await axiosInstance.post(`/comment/${commentId}/react`, { reactionType });
      if (res.data?.success) {
        setComments((prev) =>
          prev.map((c) =>
            c._id === commentId
              ? {
                  ...c,
                  userReaction: res.data.reaction,
                  likesCount: res.data.likesCount,
                  dislikesCount: res.data.dislikesCount,
                }
              : c
          )
        );
      }
    } catch (error) {
      console.error("Error reacting to comment:", error);
      loadComments(); // Re-sync on failure
    }
  };

  // 5. Translation (Browser-side Google GTX + MongoDB/sessionStorage caching)
  const handleTranslate = async (comment: Comment) => {
    const targetLang = (selectedTargetLangs[comment._id] || "en").toLowerCase().trim();
    const editedVersion = comment.editedAt ? String(comment.editedAt) : "";

    // Tier 1: Local component state (invalidated if comment was edited)
    const currentTrans = translations[comment._id];
    if (
      currentTrans &&
      currentTrans.targetLang === targetLang &&
      currentTrans.translatedText &&
      (currentTrans.editedAt || "") === editedVersion
    ) {
      setTranslations((prev) => ({
        ...prev,
        [comment._id]: { ...currentTrans, showingOriginal: false, error: null },
      }));
      return;
    }

    // Tier 2: sessionStorage cache (keyed by commentId, targetLang, and editedAt)
    const sessionCached = readSessionTranslation(comment._id, targetLang, comment.editedAt);
    if (sessionCached) {
      setTranslations((prev) => ({
        ...prev,
        [comment._id]: {
          translatedText: sessionCached.translatedText,
          targetLang,
          originalLang: sessionCached.originalLang || comment.originalLanguage || "en",
          showingOriginal: false,
          loading: false,
          error: null,
          editedAt: editedVersion,
        },
      }));
      return;
    }

    // Tier 3: Pre-loaded MongoDB cached translation (respecting editedAt and stale mock checks)
    const mongoCached = getValidMongoTranslation(comment, targetLang);
    if (mongoCached) {
      writeSessionTranslation(comment._id, targetLang, comment.editedAt, mongoCached);
      setTranslations((prev) => ({
        ...prev,
        [comment._id]: {
          translatedText: mongoCached.translatedText,
          targetLang,
          originalLang: mongoCached.originalLang,
          showingOriginal: false,
          loading: false,
          error: null,
          editedAt: editedVersion,
        },
      }));
      return;
    }

    if (!comment.commentbody || !comment.commentbody.trim()) {
      setTranslations((prev) => ({
        ...prev,
        [comment._id]: {
          translatedText: "",
          targetLang,
          originalLang: comment.originalLanguage || "en",
          showingOriginal: true,
          loading: false,
          error: "Translation failed. Please try again later.",
          editedAt: editedVersion,
        },
      }));
      return;
    }

    setTranslations((prev) => ({
      ...prev,
      [comment._id]: {
        translatedText: "",
        targetLang,
        originalLang: comment.originalLanguage || "en",
        showingOriginal: false,
        loading: true,
        error: null,
        editedAt: editedVersion,
      },
    }));

    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    try {
      const gtxUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
        targetLang
      )}&dt=t&q=${encodeURIComponent(comment.commentbody)}`;

      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort();
          reject(new Error("TRANSLATION_TIMEOUT"));
        }, GTX_TIMEOUT_MS);
      });

      const response = await Promise.race([
        fetch(gtxUrl, {
          method: "GET",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          signal: controller.signal,
        }),
        timeoutPromise,
      ]);

      if (response.status === 429) {
        throw new Error("TRANSLATION_RATE_LIMITED");
      }
      if (!response.ok) {
        throw new Error("TRANSLATION_HTTP_ERROR");
      }

      const contentType = response.headers?.get?.("content-type") || "";
      const rawText = await response.text();
      const trimmedLower = rawText.trim().toLowerCase();
      if (
        contentType.toLowerCase().includes("text/html") ||
        trimmedLower.startsWith("<!doctype") ||
        trimmedLower.startsWith("<html")
      ) {
        throw new Error("TRANSLATION_HTML_RESPONSE");
      }

      const data = JSON.parse(rawText);
      if (!Array.isArray(data) || !Array.isArray(data[0])) {
        throw new Error("TRANSLATION_INVALID_STRUCTURE");
      }

      const combinedText = data[0]
        .filter((segment: unknown) => Array.isArray(segment) && typeof segment[0] === "string")
        .map((segment: unknown[]) => segment[0] as string)
        .join("");

      if (!combinedText.trim()) {
        throw new Error("TRANSLATION_EMPTY");
      }

      const translatedText = decodeHtmlEntities(combinedText);
      const originalLang =
        typeof data[2] === "string" && data[2].trim()
          ? data[2]
          : comment.originalLanguage || "en";

      writeSessionTranslation(comment._id, targetLang, comment.editedAt, {
        translatedText,
        originalLang,
      });

      setTranslations((prev) => ({
        ...prev,
        [comment._id]: {
          translatedText,
          targetLang,
          originalLang,
          showingOriginal: false,
          loading: false,
          error: null,
          editedAt: editedVersion,
        },
      }));
    } catch (error: any) {
      let errMsg = "Translation failed. Please try again later.";
      if (error?.message === "TRANSLATION_RATE_LIMITED") {
        errMsg = "Translation service is busy right now. Please try again in a moment.";
      } else if (error?.name === "AbortError" || error?.message === "TRANSLATION_TIMEOUT") {
        errMsg = "Translation request timed out. Please try again.";
      }

      setTranslations((prev) => ({
        ...prev,
        [comment._id]: {
          translatedText: "",
          targetLang,
          originalLang: comment.originalLanguage || "en",
          showingOriginal: true,
          loading: false,
          error: errMsg,
          editedAt: editedVersion,
        },
      }));
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
    }
  };

  const handleToggleOriginal = (commentId: string) => {
    setTranslations((prev) => {
      const item = prev[commentId];
      if (!item) return prev;
      return {
        ...prev,
        [commentId]: { ...item, showingOriginal: !item.showingOriginal },
      };
    });
  };

  // 6. Report Submission
  const handleOpenReportModal = (commentId: string) => {
    if (!user) {
      alert("Please sign in to report a comment.");
      return;
    }
    setReportingCommentId(commentId);
    setReportReason("harassment_bullying");
    setReportDetails("");
    setReportSuccessMessage(null);
    setReportErrorMessage(null);
  };

  const handleSubmitReport = async () => {
    if (!reportingCommentId) return;

    setIsSubmittingReport(true);
    setReportErrorMessage(null);
    setReportSuccessMessage(null);

    try {
      const res = await axiosInstance.post(`/comment/${reportingCommentId}/report`, {
        reason: reportReason,
        details: reportDetails,
      });

      if (res.data?.success) {
        setReportSuccessMessage(res.data.message || "Comment reported successfully.");
        setComments((prev) =>
          prev.map((c) =>
            c._id === reportingCommentId ? { ...c, userReported: true } : c
          )
        );
        setTimeout(() => {
          setReportingCommentId(null);
          setReportSuccessMessage(null);
        }, 1500);
      }
    } catch (error: any) {
      setReportErrorMessage(error.response?.data?.message || "Failed to submit report.");
    } finally {
      setIsSubmittingReport(false);
    }
  };

  // 7. Moderator Queue Functions
  const handleOpenModeratorModal = async () => {
    setIsModeratorModalOpen(true);
    setLoadingModQueue(true);
    try {
      const res = await axiosInstance.get("/comment/moderation/queue");
      if (res.data?.queue) {
        setModQueue(res.data.queue);
      }
    } catch (error) {
      console.error("Error loading moderator queue:", error);
    } finally {
      setLoadingModQueue(false);
    }
  };

  const handleModeratorAction = async (
    commentId: string,
    action: "dismiss_report" | "hide_comment" | "remove_comment" | "restore_comment"
  ) => {
    setActionInProgressId(commentId);
    try {
      const res = await axiosInstance.patch(`/comment/moderation/${commentId}`, {
        action,
        reason: modActionReason.trim() || "Reviewed by moderator",
      });

      if (res.data?.success) {
        // Update local mod queue
        setModQueue((prev) => prev.filter((item) => item._id !== commentId));
        setModActionReason("");
        // Reload comments on main page to reflect status changes
        loadComments();
      }
    } catch (error) {
      console.error("Error executing moderator action:", error);
    } finally {
      setActionInProgressId(null);
    }
  };

  if (loading) {
    return (
      <div className="py-8 flex items-center justify-center text-gray-500">
        <Loader2 className="w-6 h-6 animate-spin mr-2" />
        <span>Loading discussion...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6 pt-6 border-t mt-6">
      {/* 1. Header Bar: Count, Sorting & Moderator Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <h2 className="text-xl font-bold text-gray-900">
            {comments.length} Comment{comments.length === 1 ? "" : "s"}
          </h2>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="flex items-center gap-1 font-medium">
                Sort by: {sortBy === "newest" ? "Newest first" : "Top comments"}
                <ChevronDown className="w-4 h-4 ml-1" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onClick={() => setSortBy("newest")}>
                Newest first
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setSortBy("top")}>
                Top comments
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Moderator Queue Badge / Button (Visible ONLY to verified moderators) */}
        {isUserModerator && (
          <Button
            variant="outline"
            size="sm"
            onClick={handleOpenModeratorModal}
            className="border-amber-400 text-amber-700 hover:bg-amber-50 flex items-center gap-1.5"
          >
            <Shield className="w-4 h-4 text-amber-600" />
            <span>Moderation Queue</span>
          </Button>
        )}
      </div>

      {/* 2. Comment Composer */}
      {user ? (
        <div className="flex gap-4 p-4 rounded-xl bg-gray-50 border border-gray-100">
          <Avatar className="w-10 h-10 shadow-sm border border-white flex-shrink-0">
            <AvatarImage src={user.image || ""} />
            <AvatarFallback className="bg-blue-100 text-blue-700 font-bold">
              {user.name?.[0] || "U"}
            </AvatarFallback>
          </Avatar>

          <div className="flex-1 space-y-3">
            <Textarea
              placeholder="Add a comment... (Supports English, हिन्दी, മലയാളം, தமிழ், etc.)"
              value={newComment}
              maxLength={1000}
              onChange={(e) => {
                setNewComment(e.target.value);
                if (composerError) setComposerError(null);
              }}
              className="min-h-[85px] resize-none bg-white border-gray-200 focus-visible:ring-1 focus-visible:ring-red-600 rounded-lg text-sm"
            />

            {/* Privacy & Location Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-gray-500">
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showLocationInput}
                    onChange={(e) => setShowLocationInput(e.target.checked)}
                    className="rounded border-gray-300 text-red-600 focus:ring-red-500"
                  />
                  <span>Display broad location (Optional)</span>
                </label>
                {showLocationInput && (
                  <Input
                    placeholder="e.g. Kerala, India"
                    value={userLocation}
                    maxLength={100}
                    onChange={(e) => setUserLocation(e.target.value)}
                    className="h-7 w-44 text-xs bg-white border-gray-200"
                  />
                )}
              </div>

              {/* Character counter */}
              <span className={newComment.length > 900 ? "text-amber-600 font-medium" : "text-gray-400"}>
                {newComment.length} / 1000
              </span>
            </div>

            {/* Validation / Moderation Error Banner */}
            {composerError && (
              <div className="p-2.5 rounded-md bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0 text-red-600" />
                <span>{composerError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setNewComment("");
                  setComposerError(null);
                  setShowLocationInput(false);
                  setUserLocation("");
                }}
                disabled={!newComment.trim() || isSubmitting}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="bg-red-600 hover:bg-red-700 text-white"
                onClick={handleSubmitComment}
                disabled={!newComment.trim() || isSubmitting || newComment.length > 1000}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                    Posting...
                  </>
                ) : (
                  "Comment"
                )}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="p-4 rounded-xl bg-gray-50 border border-gray-200 text-sm text-gray-600 flex items-center justify-between">
          <span>Sign in to participate in the multilingual discussion and leave a comment.</span>
        </div>
      )}

      {/* 3. Comments List */}
      <div className="space-y-6">
        {sortedComments.length === 0 ? (
          <div className="text-center py-12 text-gray-500">
            <p className="text-base font-medium">No comments yet.</p>
            <p className="text-sm">Be the first to share your thoughts!</p>
          </div>
        ) : (
          sortedComments.map((comment) => {
            const isOwner = user && (comment.userid === user._id || comment.userid === user.id);
            const translationInfo = translations[comment._id];
            const targetLang = selectedTargetLangs[comment._id] || "en";
            const originalLangName =
              LANGUAGE_LABELS[comment.originalLanguage || "en"] ||
              comment.originalLanguage?.toUpperCase() ||
              "EN";

            const isFlagged = comment.moderationStatus === "flagged";
            const isHidden = comment.moderationStatus === "hidden";

            return (
              <div
                key={comment._id}
                className={`flex gap-3 p-3 rounded-lg transition-colors ${
                  isFlagged ? "bg-amber-50/50 border border-amber-200" : "hover:bg-gray-50/60"
                }`}
              >
                {/* Commenter Avatar */}
                <Avatar className="w-10 h-10 flex-shrink-0 mt-0.5">
                  <AvatarImage src={comment.userimage || ""} />
                  <AvatarFallback className="bg-gray-200 text-gray-700 font-bold">
                    {comment.usercommented?.[0] || "U"}
                  </AvatarFallback>
                </Avatar>

                <div className="flex-1 min-w-0 space-y-1.5">
                  {/* Meta Bar: Name, Badges, Time, Privacy Location */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-gray-900 text-sm">
                      {comment.usercommented}
                    </span>

                    {/* Original Language Badge */}
                    <span className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 font-mono text-[11px] border border-gray-200">
                      {originalLangName}
                    </span>

                    {/* Optional Broad Location Badge (Privacy Protected) */}
                    {comment.locationDisplayEnabled && comment.publicLocation && (
                      <span className="flex items-center gap-1 text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full text-[11px]">
                        <MapPin className="w-3 h-3 text-red-500" />
                        {comment.publicLocation}
                      </span>
                    )}

                    {/* Relative Timestamp with exact date tooltip */}
                    <span
                      className="text-gray-400"
                      title={new Date(comment.createdAt || comment.commentedon).toLocaleString()}
                    >
                      {formatDistanceToNow(new Date(comment.createdAt || comment.commentedon), {
                        addSuffix: true,
                      })}
                    </span>

                    {/* Edited Badge */}
                    {comment.editedAt && (
                      <span className="text-gray-400 italic">• edited</span>
                    )}

                    {/* Moderation Warning (if flagged) */}
                    {isFlagged && (
                      <span className="text-amber-700 bg-amber-100 px-2 py-0.5 rounded text-[11px] font-medium flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 text-amber-600" />
                        Under review
                      </span>
                    )}
                  </div>

                  {/* Comment Body / Inline Edit Mode */}
                  {editingCommentId === comment._id ? (
                    <div className="space-y-2 pt-1">
                      <Textarea
                        value={editText}
                        maxLength={1000}
                        onChange={(e) => setEditText(e.target.value)}
                        className="min-h-[70px] text-sm bg-white"
                      />
                      {/* Optional Location Setting on Edit */}
                      <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500 pt-0.5">
                        <label className="flex items-center gap-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={editLocationEnabled}
                            onChange={(e) => setEditLocationEnabled(e.target.checked)}
                            className="rounded border-gray-300 text-red-600 focus:ring-red-500"
                          />
                          <span>Display broad location</span>
                        </label>
                        {editLocationEnabled && (
                          <Input
                            placeholder="e.g. Kerala, India"
                            value={editLocationText}
                            maxLength={100}
                            onChange={(e) => setEditLocationText(e.target.value)}
                            className="h-6 w-44 text-xs bg-white border-gray-200"
                          />
                        )}
                      </div>
                      {editError && (
                        <p className="text-xs text-red-600 font-medium">{editError}</p>
                      )}
                      <div className="flex gap-2 justify-end">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditingCommentId(null);
                            setEditText("");
                            setEditLocationText("");
                            setEditLocationEnabled(false);
                            setEditError(null);
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          className="bg-red-600 hover:bg-red-700 text-white"
                          disabled={!editText.trim() || isEditingSaving}
                          onClick={handleUpdateComment}
                        >
                          {isEditingSaving ? "Saving..." : "Save"}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Original Comment Text */}
                      {(!translationInfo || translationInfo.showingOriginal) && (
                        <p className="text-sm text-gray-800 whitespace-pre-wrap break-words leading-relaxed">
                          {comment.commentbody}
                        </p>
                      )}

                      {/* Translated Text Container */}
                      {translationInfo && !translationInfo.showingOriginal && translationInfo.translatedText && (
                        <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-lg space-y-1.5 text-sm my-1">
                          <div className="flex items-center justify-between text-xs text-blue-700 font-medium">
                            <span className="flex items-center gap-1">
                              <Languages className="w-3.5 h-3.5" />
                              Translated to{" "}
                              {LANGUAGE_LABELS[translationInfo.targetLang] || translationInfo.targetLang}
                            </span>
                            <button
                              onClick={() => handleToggleOriginal(comment._id)}
                              className="text-blue-600 hover:underline flex items-center gap-1"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Show original
                            </button>
                          </div>
                          <p className="text-gray-900 whitespace-pre-wrap break-words">
                            {translationInfo.translatedText}
                          </p>
                        </div>
                      )}

                      {/* Translation Error / Unavailable notice */}
                      {translationInfo?.error && (
                        <div className="text-xs text-amber-700 bg-amber-50 p-2 rounded border border-amber-200 mt-1 flex items-center justify-between">
                          <span>{translationInfo.error}</span>
                          <button
                            onClick={() => handleTranslate(comment)}
                            className="font-medium underline ml-2 hover:text-amber-900"
                          >
                            Retry
                          </button>
                        </div>
                      )}

                      {/* Translation Bar: Language Dropdown & Translate Action */}
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                        {translationInfo && !translationInfo.showingOriginal ? (
                          <button
                            onClick={() => handleToggleOriginal(comment._id)}
                            className="text-blue-600 hover:underline font-medium"
                          >
                            Show original
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <select
                              value={targetLang}
                              onChange={(e) =>
                                setSelectedTargetLangs((prev) => ({
                                  ...prev,
                                  [comment._id]: e.target.value,
                                }))
                              }
                              className="text-[11px] bg-white border border-gray-300 rounded px-1.5 py-0.5 text-gray-700"
                            >
                              {SUPPORTED_LANGUAGES.map((lang) => (
                                <option key={lang.code} value={lang.code}>
                                  {lang.name}
                                </option>
                              ))}
                            </select>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-6 px-2 text-xs text-gray-600 hover:text-black flex items-center gap-1"
                              onClick={() => handleTranslate(comment)}
                              disabled={translationInfo?.loading}
                            >
                              {translationInfo?.loading ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Languages className="w-3 h-3" />
                              )}
                              <span>Translate</span>
                            </Button>
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {/* Reaction & Action Toolbar */}
                  <div className="flex items-center gap-1 pt-1.5">
                    {/* Like Button */}
                    <Button
                      variant="ghost"
                      size="sm"
                      className={`h-8 px-2 rounded-full flex items-center gap-1.5 text-xs ${
                        comment.userReaction === "like"
                          ? "text-blue-600 font-semibold bg-blue-50"
                          : "text-gray-600 hover:text-black"
                      }`}
                      onClick={() => handleReaction(comment._id, "like")}
                    >
                      <ThumbsUp
                        className={`w-3.5 h-3.5 ${
                          comment.userReaction === "like" ? "fill-blue-600" : ""
                        }`}
                      />
                      <span>{(comment.likesCount || 0).toLocaleString()}</span>
                    </Button>

                    {/* Dislike Button (Business Rule: Dislikes NEVER delete comment) */}
                    <Button
                      variant="ghost"
                      size="sm"
                      className={`h-8 px-2 rounded-full flex items-center gap-1.5 text-xs ${
                        comment.userReaction === "dislike"
                          ? "text-red-600 font-semibold bg-red-50"
                          : "text-gray-600 hover:text-black"
                      }`}
                      onClick={() => handleReaction(comment._id, "dislike")}
                    >
                      <ThumbsDown
                        className={`w-3.5 h-3.5 ${
                          comment.userReaction === "dislike" ? "fill-red-600" : ""
                        }`}
                      />
                      <span>{(comment.dislikesCount || 0).toLocaleString()}</span>
                    </Button>

                    {/* Action Dropdown Menu: Edit, Delete, Report */}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 rounded-full text-gray-400 hover:text-gray-700 ml-auto"
                        >
                          <MoreVertical className="w-3.5 h-3.5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {isOwner && (
                          <>
                            <DropdownMenuItem
                              onClick={() => handleStartEdit(comment)}
                              className="flex items-center gap-2 text-xs"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              Edit
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => handleDeleteComment(comment._id)}
                              className="flex items-center gap-2 text-xs text-red-600 focus:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </DropdownMenuItem>
                          </>
                        )}

                        {!isOwner && (
                          <DropdownMenuItem
                            onClick={() => handleOpenReportModal(comment._id)}
                            disabled={comment.userReported}
                            className="flex items-center gap-2 text-xs text-gray-700"
                          >
                            <Flag className="w-3.5 h-3.5 text-amber-600" />
                            {comment.userReported ? "Reported" : "Report"}
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 4. Report Dialog */}
      <Dialog open={Boolean(reportingCommentId)} onOpenChange={() => setReportingCommentId(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <Flag className="w-5 h-5" />
              Report Comment
            </DialogTitle>
            <DialogDescription>
              Help us keep the community safe. Tell us why you are reporting this comment.
            </DialogDescription>
          </DialogHeader>

          {reportSuccessMessage ? (
            <div className="py-6 text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-green-600 mx-auto" />
              <p className="text-sm font-medium text-gray-800">{reportSuccessMessage}</p>
            </div>
          ) : (
            <div className="space-y-4 py-2">
              {reportErrorMessage && (
                <div className="p-2.5 bg-red-50 text-red-700 text-xs rounded border border-red-200">
                  {reportErrorMessage}
                </div>
              )}

              <div className="space-y-2">
                <label className="text-xs font-semibold text-gray-700">Reason</label>
                <div className="space-y-2">
                  {REPORT_REASONS.map((r) => (
                    <label
                      key={r.id}
                      className="flex items-center gap-2.5 text-xs text-gray-800 p-2 rounded hover:bg-gray-50 border border-transparent hover:border-gray-200 cursor-pointer"
                    >
                      <input
                        type="radio"
                        name="reportReason"
                        value={r.id}
                        checked={reportReason === r.id}
                        onChange={(e) => setReportReason(e.target.value)}
                        className="text-red-600 focus:ring-red-500"
                      />
                      <span>{r.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-gray-700">
                  Additional Details (Optional)
                </label>
                <Textarea
                  placeholder="Provide any additional context for the moderators..."
                  value={reportDetails}
                  maxLength={500}
                  onChange={(e) => setReportDetails(e.target.value)}
                  className="text-xs min-h-[60px]"
                />
              </div>

              <DialogFooter className="flex justify-between sm:justify-between pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setReportingCommentId(null)}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  className="bg-red-600 hover:bg-red-700 text-white"
                  onClick={handleSubmitReport}
                  disabled={isSubmittingReport}
                >
                  {isSubmittingReport ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                      Submitting...
                    </>
                  ) : (
                    "Submit Report"
                  )}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 5. Moderator Review Queue Dialog (Visible to verified moderators only) */}
      {isUserModerator && (
        <Dialog open={isModeratorModalOpen} onOpenChange={setIsModeratorModalOpen}>
          <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-amber-700">
                <Shield className="w-5 h-5 text-amber-600" />
                Moderator Review Queue
              </DialogTitle>
              <DialogDescription>
                Review reported and flagged comments. Decisions are permanently logged in the audit trail.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2">
              {loadingModQueue ? (
                <div className="py-12 text-center text-gray-500">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2" />
                  <span>Loading review queue...</span>
                </div>
              ) : modQueue.length === 0 ? (
                <div className="py-12 text-center text-gray-500">
                  <CheckCircle2 className="w-10 h-10 text-green-500 mx-auto mb-2" />
                  <p className="font-medium text-gray-800">Review Queue is Clean!</p>
                  <p className="text-xs">No comments are currently pending or flagged for review.</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {modQueue.map((item) => (
                    <div
                      key={item._id}
                      className="p-4 border rounded-xl bg-gray-50 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-sm text-gray-900">
                              {item.usercommented}
                            </span>
                            <span className="text-xs text-gray-500">
                              Status:{" "}
                              <strong className="uppercase text-amber-700">
                                {item.moderationStatus}
                              </strong>
                            </span>
                            <span className="text-xs text-red-600 font-medium">
                              • {item.reportsCount || item.reports?.length || 0} report(s)
                            </span>
                          </div>
                          <p className="text-xs text-gray-500 mt-0.5">
                            {typeof item.videoid === "object" && item.videoid?.videotitle && (
                              <span className="font-medium text-gray-700 mr-2">
                                Video: &quot;{item.videoid.videotitle}&quot; •
                              </span>
                            )}
                            Language: {item.originalLanguage} | Posted:{" "}
                            {formatDistanceToNow(new Date(item.createdAt || item.commentedon), {
                              addSuffix: true,
                            })}
                          </p>
                        </div>
                      </div>

                      {/* Comment Body */}
                      <div className="p-3 bg-white border rounded text-sm text-gray-800 font-mono">
                        {item.commentbody}
                      </div>

                      {/* Attached Reports Details */}
                      {item.reports && item.reports.length > 0 && (
                        <div className="p-2.5 bg-red-50 border border-red-200 rounded text-xs space-y-1">
                          <p className="font-semibold text-red-800">User Report Reasons:</p>
                          <ul className="list-disc list-inside text-red-700 space-y-0.5">
                            {item.reports.map((r, idx) => (
                              <li key={idx}>
                                <strong>{r.reason.replace(/_/g, " ")}</strong>
                                {r.details ? `: "${r.details}"` : ""}
                                {r.createdAt && (
                                  <span className="text-gray-500 ml-1.5 text-[11px]">
                                    ({formatDistanceToNow(new Date(r.createdAt), { addSuffix: true })})
                                  </span>
                                )}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* Action Controls */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t">
                        <Input
                          placeholder="Moderator reasoning / notes..."
                          value={modActionReason}
                          onChange={(e) => setModActionReason(e.target.value)}
                          className="h-8 text-xs max-w-xs bg-white"
                        />
                        <div className="flex items-center gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            className="text-xs text-green-700 hover:bg-green-50"
                            disabled={actionInProgressId === item._id}
                            onClick={() => handleModeratorAction(item._id, "dismiss_report")}
                          >
                            Dismiss Report
                          </Button>
                          {item.moderationStatus === "hidden" ? (
                            <Button
                              variant="outline"
                              size="sm"
                              className="text-xs text-blue-700 border-blue-300 hover:bg-blue-50"
                              disabled={actionInProgressId === item._id}
                              onClick={() => handleModeratorAction(item._id, "restore_comment")}
                            >
                              Restore Comment
                            </Button>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              className="text-xs text-amber-700 hover:bg-amber-50"
                              disabled={actionInProgressId === item._id}
                              onClick={() => handleModeratorAction(item._id, "hide_comment")}
                            >
                              Hide Comment
                            </Button>
                          )}
                          <Button
                            size="sm"
                            className="text-xs bg-red-600 hover:bg-red-700 text-white"
                            disabled={actionInProgressId === item._id}
                            onClick={() => handleModeratorAction(item._id, "remove_comment")}
                          >
                            Remove
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setIsModeratorModalOpen(false)}>
                Close Queue
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
};

export default Comments;
