import express from "express";
import { getMySubscription } from "../controllers/payment.js";
import { verifyAuth } from "../middleware/auth.js";

const routes = express.Router();

routes.get("/me", verifyAuth, getMySubscription);

export default routes;
