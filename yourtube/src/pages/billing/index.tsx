import React, { useEffect, useState } from "react";
import { useUser } from "@/lib/AuthContext";
import axiosInstance from "@/lib/axiosinstance";
import { Button } from "@/components/ui/button";
import {
  FileText,
  Mail,
  Download,
  CheckCircle2,
  XCircle,
  Clock,
  ArrowRight,
  ShieldCheck,
  RefreshCw,
  Sparkles,
  Loader2,
  AlertCircle,
} from "lucide-react";
import { toast } from "sonner";
import Link from "next/link";
import { format } from "date-fns";

interface PaymentRecord {
  _id: string;
  invoiceNumber: string;
  planId: string;
  planName: string;
  amount: number;
  amountRupees: number;
  currency: string;
  status: "created" | "paid" | "failed" | "refunded";
  method: string;
  razorpayPaymentId?: string;
  emailSent: boolean;
  emailStatus?: "pending" | "sent" | "failed" | "not_configured";
  emailProviderResponse?: string;
  emailMessageId?: string;
  recipientEmail: string;
  paidAt?: string;
  createdAt: string;
}

interface SubscriptionDetails {
  plan: string;
  effectivePlan: string;
  planStartedAt: string | null;
  planExpiresAt: string | null;
  isExpired: boolean;
  daysRemaining: number | null;
  limits: {
    dailyDownloadLimit: number;
    watchLimitMinutes: number | null;
    adFree: boolean;
    rank: number;
  };
}

export default function BillingPage() {
  const { user, handlegooglesignin } = useUser();
  const [subscription, setSubscription] = useState<SubscriptionDetails | null>(null);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);

  const fetchData = async () => {
    if (!user?._id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [subRes, histRes] = await Promise.allSettled([
        axiosInstance.get("/subscription/me"),
        axiosInstance.get("/payment/history"),
      ]);

      if (subRes.status === "fulfilled" && subRes.value.data) {
        setSubscription(subRes.value.data);
      }
      if (histRes.status === "fulfilled" && Array.isArray(histRes.value.data?.payments)) {
        setPayments(histRes.value.data.payments);
      }
    } catch (err) {
      console.error("Error fetching billing data:", err);
      toast.error("Could not load billing history.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [user?._id]);

  const handleDownloadInvoice = async (payment: PaymentRecord) => {
    setDownloadingId(payment._id);
    try {
      const res = await axiosInstance.get(`/payment/invoice/${payment._id}`, {
        responseType: "blob",
      });

      // Create browser blob download link
      const blob = new Blob([res.data], { type: "application/pdf" });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Invoice-${payment.invoiceNumber || payment._id}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
      toast.success("Invoice PDF downloaded successfully.");
    } catch (err: any) {
      console.error("Download invoice error:", err);
      toast.error("Failed to download invoice PDF.");
    } finally {
      setDownloadingId(null);
    }
  };

  const handleResendEmail = async (paymentId: string) => {
    setResendingId(paymentId);
    try {
      const res = await axiosInstance.post(`/payment/${paymentId}/resend-email`);
      if (res.data?.success) {
        toast.success(`Invoice email accepted by SMTP provider for ${res.data.recipientEmail}. Please check your inbox and spam folder.`);
        // Refresh payment history to show updated emailSent status
        fetchData();
      } else {
        toast.error(res.data?.message || "Failed to resend invoice email.");
      }
    } catch (err: any) {
      console.error("Resend email error:", err);
      toast.error(err.response?.data?.message || "Failed to send invoice email.");
    } finally {
      setResendingId(null);
    }
  };

  if (!user?._id) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white p-8 rounded-2xl border max-w-md w-full text-center space-y-4">
          <ShieldCheck className="w-12 h-12 text-red-600 mx-auto" />
          <h2 className="text-xl font-bold text-gray-900">Sign in to View Billing</h2>
          <p className="text-xs text-gray-500">
            Please sign in with your YourTube account to inspect your subscription status and official tax invoices.
          </p>
          <Button onClick={handlegooglesignin} className="w-full bg-red-600 hover:bg-red-700">
            Sign In
          </Button>
        </div>
      </div>
    );
  }

  const effectivePlan = subscription?.effectivePlan || user?.plan || "free";
  const isActivePaid = subscription && !subscription.isExpired && effectivePlan !== "free";

  return (
    <div className="min-h-screen bg-gray-50/50 py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl mx-auto space-y-8">
        {/* Page Title */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">Billing & Invoices</h1>
            <p className="text-xs text-gray-500 mt-1">
              Manage your active subscription, payment receipts, and GST invoices.
            </p>
          </div>
          <Button asChild className="bg-red-600 hover:bg-red-700 text-xs gap-1.5 self-start sm:self-auto">
            <Link href="/premium">
              <Sparkles className="w-3.5 h-3.5" /> View Premium Plans
            </Link>
          </Button>
        </div>

        {/* Current Subscription Card */}
        <div className="bg-white rounded-2xl border border-gray-200/80 p-6 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center font-bold">
                {effectivePlan.charAt(0).toUpperCase()}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-lg text-gray-900 capitalize">
                    {effectivePlan} Plan
                  </h3>
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-full uppercase ${
                      isActivePaid
                        ? "bg-green-100 text-green-800"
                        : "bg-gray-100 text-gray-600"
                    }`}
                  >
                    {isActivePaid ? "Active" : "Default / Expired"}
                  </span>
                </div>
                <p className="text-xs text-gray-500">
                  Account: {user.email}
                </p>
              </div>
            </div>

            <Button asChild variant="outline" size="sm" className="text-xs">
              <Link href="/premium">
                {isActivePaid ? "Renew / Upgrade Tier" : "Upgrade to Paid Plan"}
              </Link>
            </Button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-1 text-xs">
            <div>
              <span className="text-gray-400 block">Daily Downloads</span>
              <span className="font-semibold text-gray-900">
                {subscription?.limits?.dailyDownloadLimit ?? 1} videos/day
              </span>
            </div>
            <div>
              <span className="text-gray-400 block">Watch Limit</span>
              <span className="font-semibold text-gray-900">
                {subscription?.limits?.watchLimitMinutes === null
                  ? "Unlimited"
                  : `${subscription?.limits?.watchLimitMinutes ?? 5} mins / video`}
              </span>
            </div>
            <div>
              <span className="text-gray-400 block">Ad-Free Experience</span>
              <span className={`font-semibold ${subscription?.limits?.adFree ? "text-green-600" : "text-gray-700"}`}>
                {subscription?.limits?.adFree ? "Enabled (No Ads)" : "Disabled (Ads Shown)"}
              </span>
            </div>
            <div>
              <span className="text-gray-400 block">Plan Expiry</span>
              <span className="font-semibold text-gray-900">
                {subscription?.planExpiresAt
                  ? format(new Date(subscription.planExpiresAt), "dd MMM yyyy")
                  : "Never (Free)"}
              </span>
            </div>
          </div>
        </div>

        {/* Invoices and Payment History */}
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-sm">
          <div className="p-6 border-b border-gray-100 flex items-center justify-between">
            <div>
              <h3 className="font-bold text-base text-gray-900">Payment & Tax Invoices</h3>
              <p className="text-xs text-gray-500">
                Official GST-compliant receipts generated for every subscription transaction.
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={fetchData}
              disabled={loading}
              className="text-xs gap-1 text-gray-600"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </Button>
          </div>

          {payments.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <FileText className="w-10 h-10 text-gray-300 mx-auto" />
              <p className="font-medium text-sm text-gray-700">No payment invoices found</p>
              <p className="text-xs text-gray-400 max-w-sm mx-auto">
                Once you upgrade to a Bronze, Silver, or Gold plan using Razorpay, your official invoices and download links will appear here.
              </p>
              <div className="pt-2">
                <Button asChild size="sm" className="text-xs bg-red-600 hover:bg-red-700">
                  <Link href="/premium">Explore Plans</Link>
                </Button>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-gray-50 text-gray-500 uppercase text-[11px] border-b">
                  <tr>
                    <th className="py-3 px-6">Invoice #</th>
                    <th className="py-3 px-6">Date</th>
                    <th className="py-3 px-6">Plan</th>
                    <th className="py-3 px-6">Amount</th>
                    <th className="py-3 px-6">Status</th>
                    <th className="py-3 px-6">Email Delivery</th>
                    <th className="py-3 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {payments.map((p) => {
                    const isPaid = p.status === "paid";
                    const isFailed = p.status === "failed";
                    const isDownloading = downloadingId === p._id;
                    const isResending = resendingId === p._id;

                    return (
                      <tr key={p._id} className="hover:bg-gray-50/50">
                        <td className="py-4 px-6 font-mono font-medium text-gray-900">
                          {p.invoiceNumber || p._id.slice(-8).toUpperCase()}
                        </td>
                        <td className="py-4 px-6 text-gray-600">
                          {format(new Date(p.createdAt), "dd MMM yyyy, h:mm a")}
                        </td>
                        <td className="py-4 px-6 font-medium text-gray-900 capitalize">
                          {p.planName || p.planId}
                        </td>
                        <td className="py-4 px-6 font-semibold text-gray-900">
                          ₹{p.amountRupees ?? Math.round(p.amount / 100)}
                        </td>
                        <td className="py-4 px-6">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                              isPaid
                                ? "bg-green-100 text-green-800"
                                : isFailed
                                ? "bg-red-100 text-red-800"
                                : "bg-yellow-100 text-yellow-800"
                            }`}
                          >
                            {isPaid && <CheckCircle2 className="w-3 h-3" />}
                            {isFailed && <XCircle className="w-3 h-3" />}
                            {!isPaid && !isFailed && <Clock className="w-3 h-3" />}
                            <span className="capitalize">{p.status}</span>
                          </span>
                        </td>
                        <td className="py-4 px-6">
                          {!isPaid ? (
                            <span className="text-gray-400 text-[11px]">—</span>
                          ) : p.emailStatus === "sent" ? (
                            <span
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800"
                              title={`Message ID: ${p.emailMessageId || "Accepted by SMTP"}`}
                            >
                              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                              Accepted by Provider
                            </span>
                          ) : p.emailStatus === "not_configured" ? (
                            <span
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-gray-100 text-gray-700"
                              title="SMTP credentials not configured in server/.env"
                            >
                              <AlertCircle className="w-3 h-3 text-gray-500" />
                              Not Configured
                            </span>
                          ) : p.emailStatus === "failed" ? (
                            <span
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-100 text-rose-800"
                              title={p.emailProviderResponse || "Email delivery failed"}
                            >
                              <XCircle className="w-3 h-3 text-rose-600" />
                              Delivery Failed
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800">
                              <Clock className="w-3 h-3 text-amber-600" />
                              Pending
                            </span>
                          )}
                        </td>
                        <td className="py-4 px-6 text-right space-x-2">
                          {isPaid ? (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleDownloadInvoice(p)}
                                disabled={isDownloading}
                                className="text-xs h-7 gap-1"
                              >
                                {isDownloading ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Download className="w-3 h-3" />
                                )}
                                PDF
                              </Button>

                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleResendEmail(p._id)}
                                disabled={isResending}
                                className="text-xs h-7 gap-1 text-gray-600"
                                title="Resend invoice PDF to your email"
                              >
                                {isResending ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Mail className="w-3 h-3" />
                                )}
                                Resend Email
                              </Button>
                            </>
                          ) : (
                            <span className="text-gray-400 text-[11px] italic">
                              No invoice for {p.status}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
