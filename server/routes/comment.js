import express from "express";
import rateLimit from "express-rate-limit";
import {
  deletecomment,
  getallcomment,
  postcomment,
  editcomment,
  translatecomment,
  reactToComment,
  reportComment,
  getModerationQueue,
  reviewModerationDecision,
  getModerationLogs,
  getCreatorReportedComments,
  handleCreatorReportAction,
} from "../controllers/comment.js";
import { optionalAuth, verifyAuth, requireModerator } from "../middleware/auth.js";

const routes = express.Router();

const translateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: { message: "Too many translation requests. Please wait a moment." },
  standardHeaders: true,
  legacyHeaders: false,
});

const reportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { message: "Too many comment reports submitted. Please wait before reporting again." },
  standardHeaders: true,
  legacyHeaders: false,
});

// --- Creator Moderation Routes (for video owners) ---
routes.get("/creator/reported-comments", verifyAuth, getCreatorReportedComments);
routes.post("/creator/reports/:reportId/action", verifyAuth, handleCreatorReportAction);

// --- Moderator Routes (must precede /:videoid to avoid param collision) ---
routes.get("/moderation/queue", verifyAuth, requireModerator, getModerationQueue);
routes.get("/moderation/logs", verifyAuth, requireModerator, getModerationLogs);
routes.patch("/moderation/:id", verifyAuth, requireModerator, reviewModerationDecision);

// --- Comment Translation ---
routes.post("/:id/translate", translateLimiter, optionalAuth, translatecomment);

// --- Comment Reactions (Like / Dislike) & Reporting ---
routes.post("/:id/react", verifyAuth, reactToComment);
routes.post("/:id/report", reportLimiter, verifyAuth, reportComment);

// --- Standard Comment CRUD Routes ---
routes.get("/:videoid", optionalAuth, getallcomment);
routes.post("/postcomment", verifyAuth, postcomment);
routes.delete("/deletecomment/:id", verifyAuth, deletecomment);
routes.delete("/:id", verifyAuth, deletecomment);
routes.post("/editcomment/:id", verifyAuth, editcomment);
routes.patch("/:id", verifyAuth, editcomment);

export default routes;
