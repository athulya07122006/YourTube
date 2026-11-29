import express from "express";
import { getAdDecision, recordAdImpression } from "../controllers/advertisement.js";
import { AD_INVENTORY, AD_CONFIG } from "../config/ads.js";
import { optionalAuth } from "../middleware/auth.js";

const routes = express.Router();

// Decision endpoint for a video
routes.get("/decision/:id", optionalAuth, getAdDecision);
routes.get("/eligibility/:id", optionalAuth, getAdDecision);
routes.post("/impression/:id", optionalAuth, recordAdImpression);

// Public inventory / configuration catalog
routes.get("/inventory", (req, res) => {
  res.json({
    inventory: AD_INVENTORY,
    config: AD_CONFIG,
  });
});

export default routes;
