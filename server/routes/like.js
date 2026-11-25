import express from "express";
import {
  handlelike,
  getallLikedVideo,
  getlikestatus,
  unlikevideo,
} from "../controllers/like.js";
import { optionalAuth } from "../middleware/auth.js";

const routes = express.Router();

routes.get("/status/:videoId", optionalAuth, getlikestatus);
routes.get("/:userId", getallLikedVideo);
routes.post("/:videoId", optionalAuth, handlelike);
routes.delete("/:videoId", optionalAuth, unlikevideo);

export default routes;
