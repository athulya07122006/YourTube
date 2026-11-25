import express from "express";
import rateLimit from "express-rate-limit";
import {
  createPaymentOrder,
  verifyPayment,
  getPaymentHistory,
  getInvoicePdf,
  resendInvoiceEmail,
} from "../controllers/payment.js";
import { verifyAuth } from "../middleware/auth.js";

const routes = express.Router();

const orderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { message: "Too many payment order attempts. Please try again later." },
  standardHeaders: true,
  legacyHeaders: false,
});

const resendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { message: "Too many email resend requests. Please try again later." },
  standardHeaders: true,
  legacyHeaders: false,
});

routes.post("/create-order", verifyAuth, orderLimiter, createPaymentOrder);
routes.post("/verify", verifyAuth, orderLimiter, verifyPayment);
routes.get("/history", verifyAuth, getPaymentHistory);
routes.get("/invoice/:paymentId", verifyAuth, getInvoicePdf);
routes.post("/:paymentId/resend-email", verifyAuth, resendLimiter, resendInvoiceEmail);

export default routes;
