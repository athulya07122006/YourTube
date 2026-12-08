import express from "express";
import {
  getallvideo,
  getvideobyid,
  getchannelvideos,
  searchvideo,
  uploadvideo,
  deletevideo,
  recordWatchHeartbeat,
  streamVideoById,
  streamVideoByKey,
} from "../controllers/video.js";
import {
  getAdDecision,
  recordAdImpression,
} from "../controllers/advertisement.js";
import upload from "../filehelper/filehelper.js";
import { verifyAuth, optionalAuth } from "../middleware/auth.js";

const routes = express.Router();

routes.get("/getall", getallvideo);
routes.get("/search", searchvideo);
routes.get("/channel/:channelId", getchannelvideos);
routes.get("/get/:id", getvideobyid);
routes.get("/stream/:id", streamVideoById);
routes.get("/stream-key/:key", streamVideoByKey);
routes.get("/:id/ad-decision", optionalAuth, getAdDecision);
routes.get("/:id/ad-eligibility", optionalAuth, getAdDecision);
routes.post("/:id/ad-impression", optionalAuth, recordAdImpression);
routes.post("/upload", verifyAuth, upload.single("file"), uploadvideo);
routes.post("/:id/watch-heartbeat", optionalAuth, recordWatchHeartbeat);
routes.delete("/:id", verifyAuth, deletevideo);

export default routes;
