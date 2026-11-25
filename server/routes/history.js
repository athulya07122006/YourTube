import express from "express";
import {
  getallhistoryVideo,
  handlehistory,
  handleview,
  deletehistory,
  clearallhistory,
} from "../controllers/history.js";
import { optionalAuth } from "../middleware/auth.js";

const routes = express.Router();

routes.get("/:userId", getallhistoryVideo);
routes.post("/views/:videoId", handleview);
routes.post("/:videoId", optionalAuth, handlehistory);
routes.delete("/clear/:userId", optionalAuth, clearallhistory);
routes.delete("/:id", optionalAuth, deletehistory);

export default routes;
