import express from "express";
import { getMySubscription } from "../controllers/payment.js";
import {
  subscribeToChannel,
  unsubscribeFromChannel,
  getSubscriptionStatus,
  getCreatorSubscribers,
} from "../controllers/subscription.js";
import { verifyAuth, optionalAuth } from "../middleware/auth.js";

const routes = express.Router();

// Current user's Razorpay paid plan subscription
routes.get("/me", verifyAuth, getMySubscription);

// Creator's subscriber management (must precede /:channelId to avoid collision)
routes.get("/creator/subscribers", verifyAuth, getCreatorSubscribers);
routes.get("/status/:channelId", optionalAuth, getSubscriptionStatus);

// Subscribe & Unsubscribe to a creator
routes.post("/:channelId", verifyAuth, subscribeToChannel);
routes.delete("/:channelId", verifyAuth, unsubscribeFromChannel);

export default routes;
