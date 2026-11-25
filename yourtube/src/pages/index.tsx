import CategoryTabs from "@/components/category-tabs";
import Videogrid from "@/components/Videogrid";
import AdBanner from "@/components/AdBanner";
import { Suspense } from "react";

export default function Home() {
  return (
    <main className="flex-1 p-4">
      <CategoryTabs />
      <AdBanner />
      <Suspense fallback={<div>Loading videos...</div>}>
        <Videogrid />
      </Suspense>
    </main>
  );
}
