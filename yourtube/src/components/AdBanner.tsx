import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useUser } from "@/lib/AuthContext";
import axiosInstance from "@/lib/axiosinstance";
import { Sparkles, ArrowRight, ShieldCheck, X } from "lucide-react";
import { Button } from "./ui/button";

export default function AdBanner() {
  const { user } = useUser();
  const [effectivePlan, setEffectivePlan] = useState<string>("free");
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let isMounted = true;
    const fetchPlan = async () => {
      if (!user?._id) {
        setEffectivePlan("free");
        return;
      }
      try {
        const res = await axiosInstance.get("/subscription/me");
        if (isMounted && res.data?.effectivePlan) {
          setEffectivePlan(res.data.effectivePlan.toLowerCase());
        }
      } catch (err) {
        if (isMounted) {
          setEffectivePlan(user?.plan?.toLowerCase() || "free");
        }
      }
    };

    fetchPlan();
    return () => {
      isMounted = false;
    };
  }, [user?._id, user?.plan]);

  // Ad-free experience for Silver and Gold tiers
  if (effectivePlan === "silver" || effectivePlan === "gold" || dismissed) {
    return null;
  }

  return (
    <div className="relative overflow-hidden rounded-xl bg-gradient-to-r from-amber-500/10 via-red-500/10 to-purple-500/10 border border-amber-200/50 p-4 my-4 shadow-sm">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-amber-500/20 text-amber-600 flex-shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                PROMO
              </span>
              <h4 className="font-semibold text-sm text-gray-900">
                Go 100% Ad-Free with YourTube Silver or Gold
              </h4>
            </div>
            <p className="text-xs text-gray-600 mt-0.5">
              Enjoy uninterrupted streaming, up to 25 daily downloads, and unlimited premium video watch time starting at just ₹50/month.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
          <Button asChild size="sm" className="bg-red-600 hover:bg-red-700 text-white text-xs gap-1">
            <Link href="/premium">
              Upgrade Now <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </Button>
          <button
            onClick={() => setDismissed(true)}
            className="text-gray-400 hover:text-gray-600 p-1 rounded-md"
            title="Dismiss promo"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
