import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { useRouter } from "next/router";

interface SidebarContextType {
  isDrawerOpen: boolean;
  isDesktopOpen: boolean;
  isSidebarOpen: boolean;
  openDrawer: () => void;
  closeDrawer: () => void;
  toggleDrawer: () => void;
  isWatchRoute: boolean;
}

const SidebarContext = createContext<SidebarContextType>({
  isDrawerOpen: false,
  isDesktopOpen: true,
  isSidebarOpen: false,
  openDrawer: () => {},
  closeDrawer: () => {},
  toggleDrawer: () => {},
  isWatchRoute: false,
});

const getIsDesktopViewport = (): boolean => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(min-width: 768px)").matches;
};

export const SidebarProvider = ({ children }: { children: React.ReactNode }) => {
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isDesktopOpen, setIsDesktopOpen] = useState(true);
  const [isDesktop, setIsDesktop] = useState(false);
  const router = useRouter();

  const isWatchRoute =
    router.pathname.startsWith("/watch/[id]") ||
    router.pathname.startsWith("/watch-party");

  // Track viewport breakpoint safely after mount (prevents SSR hydration mismatch)
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(min-width: 768px)");
    const syncBreakpoint = (matches: boolean) => {
      setIsDesktop(matches);
      if (matches && !isWatchRoute) {
        setIsDrawerOpen(false);
      }
    };

    syncBreakpoint(mq.matches);

    const handleChange = (e: MediaQueryListEvent) => syncBreakpoint(e.matches);
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", handleChange);
      return () => mq.removeEventListener("change", handleChange);
    }
    mq.addListener(handleChange);
    return () => mq.removeListener(handleChange);
  }, [isWatchRoute]);

  // Close mobile/overlay drawer on route change (preserve desktop sidebar preference)
  useEffect(() => {
    setIsDrawerOpen(false);
  }, [router.asPath]);

  // Handle escape key and body scroll lock for overlay drawer only
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsDrawerOpen(false);
      }
    };
    if (isDrawerOpen) {
      window.addEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "";
    };
  }, [isDrawerOpen]);

  const openDrawer = useCallback(() => {
    if (getIsDesktopViewport() && !isWatchRoute) {
      setIsDesktopOpen(true);
    } else {
      setIsDrawerOpen(true);
    }
  }, [isWatchRoute]);

  const closeDrawer = useCallback(() => {
    setIsDrawerOpen(false);
  }, []);

  const toggleDrawer = useCallback(() => {
    if (getIsDesktopViewport() && !isWatchRoute) {
      setIsDesktopOpen((prev) => !prev);
    } else {
      setIsDrawerOpen((prev) => !prev);
    }
  }, [isWatchRoute]);

  const isSidebarOpen = isDesktop && !isWatchRoute ? isDesktopOpen : isDrawerOpen;

  return (
    <SidebarContext.Provider
      value={{
        isDrawerOpen,
        isDesktopOpen,
        isSidebarOpen,
        openDrawer,
        closeDrawer,
        toggleDrawer,
        isWatchRoute,
      }}
    >
      {children}
    </SidebarContext.Provider>
  );
};

export const useSidebar = () => useContext(SidebarContext);
