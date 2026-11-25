import React, { useEffect, useState } from "react";
import { useUser } from "@/lib/AuthContext";
import axiosInstance from "@/lib/axiosinstance";
import { Button } from "@/components/ui/button";
import {
  Sparkles,
  Check,
  Download,
  Zap,
  ShieldCheck,
  Star,
  Clock,
  Loader2,
  ReceiptText,
  AlertCircle,
  ExternalLink,
} from "lucide-react";
import { toast } from "sonner";
import Link from "next/link";
import { formatDistanceToNow, format } from "date-fns";

interface PlanItem {
  id: string;
  name: string;
  pricePaise: number;
  priceRupees: number;
  durationDays: number;
  dailyDownloadLimit: number;
  watchLimitMinutes: number | null;
  adFree: boolean;
  rank: number;
  features: string[];
}

interface SubscriptionInfo {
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

export default function PremiumPage() {
  const { user, handlegooglesignin, refreshUser } = useUser();
  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [subscription, setSubscription] = useState<SubscriptionInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [processingPlanId, setProcessingPlanId] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<{
    invoiceNumber: string;
    emailSent: boolean;
    emailStatus: string;
    recipientEmail?: string;
    emailError?: string;
    planName: string;
  } | null>(null);

  // Dynamic Razorpay checkout script loader
  const loadRazorpayScript = (): Promise<boolean> => {
    return new Promise((resolve) => {
      if (typeof window !== "undefined" && (window as any).Razorpay) {
        resolve(true);
        return;
      }
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      script.onload = () => resolve(true);
      script.onerror = () => {
        console.error("Failed to load Razorpay SDK");
        resolve(false);
      };
      document.body.appendChild(script);
    });
  };

  const fetchData = async () => {
    setLoading(true);
    try {
      const [plansRes, subRes] = await Promise.allSettled([
        axiosInstance.get("/plans"),
        axiosInstance.get("/subscription/me"),
      ]);

      if (plansRes.status === "fulfilled" && plansRes.value.data?.plans) {
        setPlans(plansRes.value.data.plans);
      }

      if (subRes.status === "fulfilled" && subRes.value.data) {
        setSubscription(subRes.value.data);
      }
    } catch (err) {
      console.error("Error loading plans:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [user?._id]);

  const handleSelectPlan = async (plan: PlanItem) => {
    if (!user?._id) {
      toast.info("Please sign in to upgrade your subscription.");
      handlegooglesignin();
      return;
    }

    if (plan.id === "free") {
      toast.info("You already have access to the Free plan.");
      return;
    }

    const currentRank = subscription?.limits?.rank ?? 0;
    if (subscription && !subscription.isExpired && plan.rank < currentRank) {
      toast.error(`You are currently on the higher tier (${subscription.effectivePlan.toUpperCase()}). You cannot downgrade until your current plan expires.`);
      return;
    }

    const scriptLoaded = await loadRazorpayScript();
    if (!scriptLoaded) {
      toast.error("Could not initialize Razorpay checkout. Please check your internet connection.");
      return;
    }

    setProcessingPlanId(plan.id);

    try {
      // 1. Create order on backend (Server verifies prices strictly)
      const orderRes = await axiosInstance.post("/payment/create-order", {
        planId: plan.id,
      });

      const { orderId, amount, currency, keyId } = orderRes.data;

      // 2. Open Razorpay Checkout modal
      const options = {
        key: keyId,
        amount: amount,
        currency: currency || "INR",
        name: "YourTube Premium",
        description: `Upgrade to ${plan.name} Plan (30 Days)`,
        order_id: orderId,
        prefill: {
          name: user.name || "",
          email: user.email || "",
        },
        theme: {
          color: "#DC2626",
        },
        handler: async function (response: any) {
          try {
            toast.loading("Verifying payment and generating invoice...", { id: "verify-tx" });
            const verifyRes = await axiosInstance.post("/payment/verify", {
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });

            if (verifyRes.data?.success) {
              const invoiceNo = verifyRes.data.invoiceNumber || verifyRes.data.payment?.invoiceNumber;
              const emailStatus = verifyRes.data.emailStatus || (verifyRes.data.emailSent ? "sent" : "not_configured");
              const recipientEmail = verifyRes.data.recipientEmail || user?.email;
              const emailError = verifyRes.data.emailError;

              setSuccessInfo({
                invoiceNumber: invoiceNo,
                emailSent: Boolean(verifyRes.data.emailSent),
                emailStatus,
                recipientEmail,
                emailError,
                planName: plan.name,
              });

              if (emailStatus === "sent") {
                toast.success(
                  `Payment verified! Upgraded to ${plan.name} plan. Invoice email accepted by your email provider. Please check your inbox and spam folder.`,
                  { id: "verify-tx", duration: 6000 }
                );
              } else if (emailStatus === "not_configured") {
                toast.warning(
                  `Payment verified! Upgraded to ${plan.name} plan. (SMTP email not configured on server — you can download invoice PDF below).`,
                  { id: "verify-tx", duration: 7000 }
                );
              } else {
                toast.warning(
                  `Payment verified! Upgraded to ${plan.name} plan. Email delivery failed: ${emailError || "Unknown error"}. You can download the PDF below.`,
                  { id: "verify-tx", duration: 7000 }
                );
              }

              if (refreshUser) {
                await refreshUser();
              }
              await fetchData();
            } else {
              toast.error(verifyRes.data?.message || "Verification failed.", { id: "verify-tx" });
            }
          } catch (verifyErr: any) {
            console.error("Verification error:", verifyErr);
            toast.error(verifyErr.response?.data?.message || "Failed to verify payment with server.", { id: "verify-tx" });
          }
        },
        modal: {
          ondismiss: function () {
            toast.info("Payment checkout was closed.");
          },
        },
      };

      const rzp = new (window as any).Razorpay(options);
      rzp.on("payment.failed", function (response: any) {
        console.error("Razorpay payment failed:", response.error);
        toast.error(`Payment failed: ${response.error?.description || "Transaction rejected"}`);
      });
      rzp.open();
    } catch (err: any) {
      console.error("Error creating payment order:", err);
      toast.error(err.response?.data?.message || "Could not initiate payment. Please try again.");
    } finally {
      setProcessingPlanId(null);
    }
  };

  const effectivePlanName = subscription?.effectivePlan || user?.plan || "free";
  const isPaidActive = subscription && !subscription.isExpired && subscription.effectivePlan !== "free";

  return (
    <div className="min-h-screen bg-gray-50/50 py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-6xl mx-auto space-y-10">
        {/* Header Section */}
        <div className="text-center space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-red-100 text-red-700 text-sm font-semibold">
            <Sparkles className="w-4 h-4" />
            <span>YOURTUBE PREMIUM TIERS</span>
          </div>
          <h1 className="text-4xl font-extrabold text-gray-900 tracking-tight sm:text-5xl">
            Upgrade Your Streaming Experience
          </h1>
          <p className="text-lg text-gray-600 max-w-2xl mx-auto">
            Enjoy ad-free streaming, expanded daily video downloads, and extended preview time on premium creator videos.
          </p>
        </div>

        {/* Current Plan & Billing Banner */}
        {user && subscription && (
          <div className="bg-white rounded-2xl p-6 border border-gray-200/80 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-gray-500">Active Tier:</span>
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold uppercase ${
                  effectivePlanName === "gold"
                    ? "bg-amber-100 text-amber-800 border border-amber-300"
                    : effectivePlanName === "silver"
                    ? "bg-slate-200 text-slate-800 border border-slate-300"
                    : effectivePlanName === "bronze"
                    ? "bg-orange-100 text-orange-800 border border-orange-300"
                    : "bg-gray-100 text-gray-700"
                }`}>
                  {effectivePlanName}
                </span>
                {isPaidActive ? (
                  <span className="text-xs text-green-700 bg-green-50 px-2 py-0.5 rounded font-medium">
                    Active • {subscription.daysRemaining} days remaining
                  </span>
                ) : (
                  <span className="text-xs text-gray-500 bg-gray-50 px-2 py-0.5 rounded">
                    Standard Free Tier
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500">
                {isPaidActive && subscription.planExpiresAt
                  ? `Renews/Expires on ${format(new Date(subscription.planExpiresAt), "dd MMMM yyyy, h:mm a")}`
                  : "Upgrade now to unlock ad-free streaming, higher downloads, and unlimited watch limits."}
              </p>
            </div>

            <div className="flex items-center gap-3">
              <Button asChild variant="outline" size="sm" className="gap-1.5 text-xs">
                <Link href="/billing">
                  <ReceiptText className="w-3.5 h-3.5" /> Billing & Invoices
                </Link>
              </Button>
            </div>
          </div>
        )}

        {/* Success Modal / Banner if payment just succeeded */}
        {successInfo && (
          <div className="bg-green-50 border border-green-200 rounded-xl p-5 flex items-start gap-4">
            <ShieldCheck className="w-6 h-6 text-green-600 flex-shrink-0 mt-0.5" />
            <div className="space-y-1.5 flex-1">
              <h4 className="font-semibold text-green-900 text-sm">
                Subscription Confirmed & Invoice Issued ({successInfo.planName} Plan)
              </h4>
              <p className="text-xs text-green-800">
                Your tax invoice <span className="font-mono font-bold">{successInfo.invoiceNumber}</span> has been generated successfully.
              </p>
              {successInfo.emailStatus === "sent" ? (
                <div className="flex items-center gap-1.5 text-xs text-green-800 bg-green-100/70 px-2.5 py-1 rounded-md w-fit">
                  <Check className="w-3.5 h-3.5 text-green-700" />
                  <span>Invoice email accepted by SMTP server for <strong>{successInfo.recipientEmail}</strong>. Please check your inbox and spam folder.</span>
                </div>
              ) : successInfo.emailStatus === "not_configured" ? (
                <div className="flex items-center gap-1.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-md w-fit">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                  <span>SMTP email credentials are not configured on the server. Your invoice PDF is available for instant download in Billing.</span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-xs text-red-800 bg-red-50 border border-red-200 px-2.5 py-1 rounded-md w-fit">
                  <AlertCircle className="w-3.5 h-3.5 text-red-600" />
                  <span>Email dispatch failed: {successInfo.emailError || "Unknown error"}. You can download the invoice PDF below.</span>
                </div>
              )}
            </div>
            <Button asChild size="sm" variant="outline" className="text-green-800 border-green-300 hover:bg-green-100 text-xs">
              <Link href="/billing">View Invoices</Link>
            </Button>
          </div>
        )}

        {/* Plans Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {(plans.length > 0 ? plans : defaultFallbackPlans).map((plan) => {
            const isCurrent = effectivePlanName === plan.id;
            const isHigherActive = subscription && !subscription.isExpired && (subscription.limits?.rank || 0) > plan.rank;
            const isProcessing = processingPlanId === plan.id;

            return (
              <div
                key={plan.id}
                className={`relative rounded-2xl bg-white border transition-all duration-200 flex flex-col justify-between p-6 ${
                  plan.id === "gold"
                    ? "border-amber-400 shadow-md ring-2 ring-amber-400/20"
                    : plan.id === "silver"
                    ? "border-blue-400 shadow-sm"
                    : isCurrent
                    ? "border-green-500 shadow-sm"
                    : "border-gray-200 hover:border-gray-300 shadow-sm"
                }`}
              >
                {plan.id === "gold" && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-amber-500 text-white text-[11px] font-bold px-3 py-0.5 rounded-full uppercase tracking-wider shadow">
                    Most Popular
                  </div>
                )}

                <div className="space-y-4">
                  <div className="space-y-1">
                    <h3 className="font-bold text-lg text-gray-900">{plan.name}</h3>
                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl font-extrabold text-gray-900">
                        ₹{plan.priceRupees}
                      </span>
                      {plan.priceRupees > 0 && (
                        <span className="text-xs text-gray-500">/ 30 days</span>
                      )}
                    </div>
                  </div>

                  <hr className="border-gray-100" />

                  {/* Highlights */}
                  <div className="space-y-2.5 text-xs text-gray-700">
                    <div className="flex items-start gap-2">
                      <Download className="w-4 h-4 text-red-600 flex-shrink-0 mt-0.5" />
                      <span>
                        <strong>{plan.dailyDownloadLimit}</strong> video download{plan.dailyDownloadLimit > 1 ? "s" : ""} / day
                      </span>
                    </div>

                    <div className="flex items-start gap-2">
                      <Clock className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
                      <span>
                        {plan.watchLimitMinutes === null ? (
                          <strong className="text-amber-600">Unlimited watch time</strong>
                        ) : (
                          <>
                            <strong>{plan.watchLimitMinutes} mins</strong> per premium video
                          </>
                        )}
                      </span>
                    </div>

                    <div className="flex items-start gap-2">
                      <Zap className={`w-4 h-4 flex-shrink-0 mt-0.5 ${plan.adFree ? "text-green-600" : "text-gray-400"}`} />
                      <span className={plan.adFree ? "font-semibold text-green-700" : "text-gray-500"}>
                        {plan.adFree ? "100% Ad-Free Experience" : "Standard ads supported"}
                      </span>
                    </div>
                  </div>

                  <hr className="border-gray-100" />

                  {/* Features List */}
                  <ul className="space-y-2 text-xs text-gray-600">
                    {plan.features?.map((feat, i) => (
                      <li key={i} className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-green-600 flex-shrink-0" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="pt-6 mt-4">
                  {plan.id === "free" ? (
                    <Button
                      variant="outline"
                      className="w-full text-xs"
                      disabled={true}
                    >
                      {isCurrent ? "Current Plan" : "Default"}
                    </Button>
                  ) : isCurrent && isPaidActive ? (
                    <Button
                      onClick={() => handleSelectPlan(plan)}
                      disabled={isProcessing}
                      className="w-full text-xs bg-amber-600 hover:bg-amber-700 text-white"
                    >
                      {isProcessing ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> Processing...
                        </>
                      ) : (
                        "Renew Plan (+30 Days)"
                      )}
                    </Button>
                  ) : isHigherActive ? (
                    <Button
                      variant="outline"
                      className="w-full text-xs text-gray-400 border-gray-200 cursor-not-allowed"
                      disabled={true}
                    >
                      Active Higher Tier
                    </Button>
                  ) : (
                    <Button
                      onClick={() => handleSelectPlan(plan)}
                      disabled={isProcessing}
                      className={`w-full text-xs text-white ${
                        plan.id === "gold"
                          ? "bg-amber-500 hover:bg-amber-600"
                          : plan.id === "silver"
                          ? "bg-slate-700 hover:bg-slate-800"
                          : "bg-red-600 hover:bg-red-700"
                      }`}
                    >
                      {isProcessing ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> Preparing Checkout...
                        </>
                      ) : (
                        `Upgrade to ${plan.name}`
                      )}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Feature Comparison Table */}
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-sm">
          <div className="p-6 border-b border-gray-100">
            <h3 className="text-lg font-bold text-gray-900">Plan Comparison Matrix</h3>
            <p className="text-xs text-gray-500">Transparent side-by-side feature comparison for every YourTube tier.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs uppercase bg-gray-50 text-gray-700 border-b">
                <tr>
                  <th className="py-3 px-6">Feature</th>
                  <th className="py-3 px-6">Free</th>
                  <th className="py-3 px-6 text-orange-600">Bronze (₹10)</th>
                  <th className="py-3 px-6 text-slate-700">Silver (₹50)</th>
                  <th className="py-3 px-6 text-amber-600">Gold (₹100)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                <tr>
                  <td className="py-4 px-6 font-medium text-gray-900">Price (INR)</td>
                  <td className="py-4 px-6 text-gray-600">₹0</td>
                  <td className="py-4 px-6 font-semibold">₹10 / 30d</td>
                  <td className="py-4 px-6 font-semibold">₹50 / 30d</td>
                  <td className="py-4 px-6 font-semibold text-amber-600">₹100 / 30d</td>
                </tr>
                <tr>
                  <td className="py-4 px-6 font-medium text-gray-900">Daily Video Downloads</td>
                  <td className="py-4 px-6 text-gray-600">1 video/day</td>
                  <td className="py-4 px-6">5 videos/day</td>
                  <td className="py-4 px-6">10 videos/day</td>
                  <td className="py-4 px-6 font-bold text-amber-600">25 videos/day</td>
                </tr>
                <tr>
                  <td className="py-4 px-6 font-medium text-gray-900">Premium Video Watch Time</td>
                  <td className="py-4 px-6 text-gray-600">5 minutes / video</td>
                  <td className="py-4 px-6">7 minutes / video</td>
                  <td className="py-4 px-6">10 minutes / video</td>
                  <td className="py-4 px-6 font-bold text-amber-600">Unlimited</td>
                </tr>
                <tr>
                  <td className="py-4 px-6 font-medium text-gray-900">Ad-Free Experience</td>
                  <td className="py-4 px-6 text-gray-400">No</td>
                  <td className="py-4 px-6 text-gray-400">No</td>
                  <td className="py-4 px-6 text-green-600 font-semibold">Yes (Ad-Free)</td>
                  <td className="py-4 px-6 text-green-600 font-semibold">Yes (Ad-Free)</td>
                </tr>
                <tr>
                  <td className="py-4 px-6 font-medium text-gray-900">Tax Invoice with GST</td>
                  <td className="py-4 px-6 text-gray-400">-</td>
                  <td className="py-4 px-6 text-gray-700">PDF + Email</td>
                  <td className="py-4 px-6 text-gray-700">PDF + Email</td>
                  <td className="py-4 px-6 text-gray-700">PDF + Email</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* FAQ Section */}
        <div className="bg-white rounded-2xl border border-gray-200 p-6 space-y-4">
          <h3 className="font-bold text-base text-gray-900">Frequently Asked Questions</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-gray-600">
            <div className="space-y-1">
              <h5 className="font-semibold text-gray-800">What payment methods are supported?</h5>
              <p>We support all Indian and international credit/debit cards, UPI, NetBanking, and major wallets via Razorpay.</p>
            </div>
            <div className="space-y-1">
              <h5 className="font-semibold text-gray-800">How does plan renewal work?</h5>
              <p>If you renew while your subscription is still active, an extra 30 days are automatically appended to your existing expiry date.</p>
            </div>
            <div className="space-y-1">
              <h5 className="font-semibold text-gray-800">Where can I download my tax invoice?</h5>
              <p>Invoices are emailed automatically upon successful payment and can also be downloaded as a PDF from your <Link href="/billing" className="text-red-600 underline">Billing & Invoices</Link> page.</p>
            </div>
            <div className="space-y-1">
              <h5 className="font-semibold text-gray-800">What is a Premium Video?</h5>
              <p>Creators can mark exclusive content as Premium. Free and lower tier viewers can sample the first few minutes, while Gold viewers stream without limit.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const defaultFallbackPlans: PlanItem[] = [
  {
    id: "free",
    name: "Free",
    pricePaise: 0,
    priceRupees: 0,
    durationDays: 0,
    dailyDownloadLimit: 1,
    watchLimitMinutes: 5,
    adFree: false,
    rank: 0,
    features: [
      "1 video download per day",
      "5 mins preview per premium video",
      "Standard community comments",
    ],
  },
  {
    id: "bronze",
    name: "Bronze",
    pricePaise: 1000,
    priceRupees: 10,
    durationDays: 30,
    dailyDownloadLimit: 5,
    watchLimitMinutes: 7,
    adFree: false,
    rank: 1,
    features: [
      "5 video downloads per day",
      "7 mins preview per premium video",
      "Valid for 30 days",
      "Official Tax Invoice",
    ],
  },
  {
    id: "silver",
    name: "Silver",
    pricePaise: 5000,
    priceRupees: 50,
    durationDays: 30,
    dailyDownloadLimit: 10,
    watchLimitMinutes: 10,
    adFree: true,
    rank: 2,
    features: [
      "10 video downloads per day",
      "10 mins preview per premium video",
      "100% Ad-Free streaming",
      "Valid for 30 days",
      "Official Tax Invoice",
    ],
  },
  {
    id: "gold",
    name: "Gold",
    pricePaise: 10000,
    priceRupees: 100,
    durationDays: 30,
    dailyDownloadLimit: 25,
    watchLimitMinutes: null,
    adFree: true,
    rank: 3,
    features: [
      "25 video downloads per day",
      "Unlimited premium video watch time",
      "100% Ad-Free streaming",
      "Priority customer assistance",
      "Official Tax Invoice",
    ],
  },
];
