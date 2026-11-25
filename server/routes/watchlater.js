import express from "express";
import {
  getallwatchlater,
  getwatchlaterstatus,
  handlewatchlater,
  deletewatchlater,
} from "../controllers/watchlater.js";
import { optionalAuth } from "../middleware/auth.js";

const routes = express.Router();

routes.get("/status/:videoId", optionalAuth, getwatchlaterstatus);
routes.get("/:userId", getallwatchlater);
routes.post("/:videoId", optionalAuth, handlewatchlater);
routes.delete("/:id", optionalAuth, deletewatchlater);

export default routes;
