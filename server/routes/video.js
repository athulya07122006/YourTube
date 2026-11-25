import express from "express";
import {
  getallvideo,
  getvideobyid,
  getchannelvideos,
  searchvideo,
  uploadvideo,
  recordWatchHeartbeat,
} from "../controllers/video.js";
import upload from "../filehelper/filehelper.js";
import { verifyAuth, optionalAuth } from "../middleware/auth.js";

const routes = express.Router();

routes.get("/getall", getallvideo);
routes.get("/search", searchvideo);
routes.get("/channel/:channelId", getchannelvideos);
routes.get("/get/:id", getvideobyid);
routes.post("/upload", optionalAuth, upload.single("file"), uploadvideo);
routes.post("/:id/watch-heartbeat", optionalAuth, recordWatchHeartbeat);

export default routes;
