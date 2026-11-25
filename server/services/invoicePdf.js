import PDFDocument from "pdfkit";
import { PLANS } from "../config/plans.js";

/**
 * Generates a clean, professional PDF invoice for a subscription payment.
 * Returns a Promise that resolves to a Buffer.
 */
export const generateInvoicePdfBuffer = (payment, user) => {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50, size: "A4" });
      const buffers = [];

      doc.on("data", (chunk) => buffers.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(buffers)));
      doc.on("error", (err) => reject(err));

      const planKey = payment.plan?.toLowerCase() || "bronze";
      const planConfig = PLANS[planKey] || PLANS.bronze;
      const amountINR = (payment.amount / 100).toFixed(2);
      const invoiceNumber = payment.invoiceNumber || "YT-INV-DRAFT";
      const paymentDate = payment.paidAt
        ? new Date(payment.paidAt).toLocaleDateString("en-IN", {
            year: "numeric",
            month: "short",
            day: "numeric",
          })
        : new Date().toLocaleDateString("en-IN");

      const startDate = payment.planStartedAt
        ? new Date(payment.planStartedAt).toLocaleDateString("en-IN")
        : paymentDate;
      const expiryDate = payment.planExpiresAt
        ? new Date(payment.planExpiresAt).toLocaleDateString("en-IN")
        : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toLocaleDateString("en-IN");

      // --- HEADER ---
      doc.rect(0, 0, doc.page.width, 10).fill("#dc2626"); // Red top border accent

      doc.moveDown(1);
      doc
        .fontSize(24)
        .font("Helvetica-Bold")
        .fillColor("#dc2626")
        .text("YourTube", 50, 40)
        .fontSize(10)
        .font("Helvetica")
        .fillColor("#6b7280")
        .text("YourTube Media & Streaming Private Limited", 50, 68)
        .text("support@yourtube.com | www.yourtube.com", 50, 80);

      doc
        .fontSize(20)
        .font("Helvetica-Bold")
        .fillColor("#111827")
        .text("TAX INVOICE", 380, 40, { align: "right" })
        .fontSize(10)
        .font("Helvetica")
        .fillColor("#4b5563")
        .text(`Invoice No: ${invoiceNumber}`, 380, 66, { align: "right" })
        .text(`Invoice Date: ${paymentDate}`, 380, 80, { align: "right" })
        .text(`Status: PAID`, 380, 94, { align: "right" });

      doc.moveTo(50, 115).lineTo(545, 115).strokeColor("#e5e7eb").stroke();

      // --- BILL TO & SUBSCRIPTION DATES ---
      const billY = 130;
      doc
        .fontSize(11)
        .font("Helvetica-Bold")
        .fillColor("#111827")
        .text("Billed To:", 50, billY);

      doc
        .fontSize(10)
        .font("Helvetica")
        .fillColor("#374151")
        .text(user?.name || user?.channelname || "Subscriber", 50, billY + 16)
        .text(user?.email || "subscriber@yourtube.com", 50, billY + 30)
        .text(user?.channelname ? `Channel: ${user.channelname}` : "", 50, billY + 44);

      doc
        .fontSize(11)
        .font("Helvetica-Bold")
        .fillColor("#111827")
        .text("Subscription Period:", 350, billY);

      doc
        .fontSize(10)
        .font("Helvetica")
        .fillColor("#374151")
        .text(`Start Date: ${startDate}`, 350, billY + 16)
        .text(`Expiry Date: ${expiryDate}`, 350, billY + 30)
        .text(`Duration: 30 Days`, 350, billY + 44);

      doc.moveTo(50, 200).lineTo(545, 200).strokeColor("#e5e7eb").stroke();

      // --- ITEM TABLE ---
      const tableTop = 215;
      doc
        .rect(50, tableTop, 495, 24)
        .fillColor("#f3f4f6")
        .fill();

      doc
        .fontSize(10)
        .font("Helvetica-Bold")
        .fillColor("#111827")
        .text("Description", 60, tableTop + 7)
        .text("Qty", 340, tableTop + 7)
        .text("Rate", 410, tableTop + 7)
        .text("Amount (INR)", 470, tableTop + 7, { align: "right" });

      const rowY = tableTop + 32;
      doc
        .fontSize(10)
        .font("Helvetica-Bold")
        .fillColor("#1f2937")
        .text(`YourTube Premium - ${planConfig.name} Plan`, 60, rowY)
        .font("Helvetica")
        .fontSize(9)
        .fillColor("#6b7280")
        .text(
          `30 Days Access (${planConfig.downloadsPerDay} downloads/day, ${
            planConfig.watchLimitMinutes ? planConfig.watchLimitMinutes + "m premium watch limit" : "unlimited watch time"
          }, ${planConfig.adFree ? "Ad-Free" : "Standard ads"})`,
          60,
          rowY + 14
        );

      doc
        .fontSize(10)
        .font("Helvetica")
        .fillColor("#111827")
        .text("1", 345, rowY)
        .text(`Rs. ${amountINR}`, 410, rowY)
        .text(`Rs. ${amountINR}`, 470, rowY, { align: "right" });

      doc.moveTo(50, rowY + 40).lineTo(545, rowY + 40).strokeColor("#e5e7eb").stroke();

      // --- TOTALS ---
      const totalY = rowY + 50;
      doc
        .fontSize(10)
        .font("Helvetica")
        .fillColor("#4b5563")
        .text("Subtotal:", 380, totalY)
        .text(`Rs. ${amountINR}`, 470, totalY, { align: "right" })
        .text("GST (18% inclusive):", 380, totalY + 16)
        .text(`Rs. ${(parseFloat(amountINR) * 0.18).toFixed(2)}`, 470, totalY + 16, { align: "right" });

      doc.moveTo(380, totalY + 32).lineTo(545, totalY + 32).strokeColor("#d1d5db").stroke();

      doc
        .fontSize(12)
        .font("Helvetica-Bold")
        .fillColor("#111827")
        .text("Total Paid:", 380, totalY + 40)
        .fillColor("#dc2626")
        .text(`Rs. ${amountINR}`, 470, totalY + 40, { align: "right" });

      // --- PAYMENT METADATA BOX ---
      const metaY = totalY + 80;
      doc
        .rect(50, metaY, 495, 80)
        .fillColor("#f9fafb")
        .strokeColor("#e5e7eb")
        .fillAndStroke();

      doc
        .fontSize(10)
        .font("Helvetica-Bold")
        .fillColor("#111827")
        .text("Payment Verification Details", 60, metaY + 10);

      doc
        .fontSize(9)
        .font("Helvetica")
        .fillColor("#4b5563")
        .text(`Payment Gateway: Razorpay (Test / Live)`, 60, metaY + 28)
        .text(`Razorpay Payment ID: ${payment.razorpayPaymentId || "N/A"}`, 60, metaY + 42)
        .text(`Razorpay Order ID: ${payment.razorpayOrderId || "N/A"}`, 60, metaY + 56)
        .text(`Payment Method: ${(payment.method || "card").toUpperCase()}`, 320, metaY + 28)
        .text(`Status: SUCCESS (Captured)`, 320, metaY + 42)
        .text(`Currency: INR`, 320, metaY + 56);

      // --- FOOTER ---
      doc
        .fontSize(9)
        .font("Helvetica")
        .fillColor("#9ca3af")
        .text(
          "This is an electronically generated receipt for your YourTube subscription. No signature required.",
          50,
          730,
          { align: "center", width: 495 }
        )
        .text("Thank you for being a valued YourTube Creator & Subscriber!", 50, 744, {
          align: "center",
          width: 495,
        });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
};
