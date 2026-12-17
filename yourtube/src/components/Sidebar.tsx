import {
  Home,
  Compass,
  PlaySquare,
  Clock,
  ThumbsUp,
  History,
  User,
  Download,
  Sparkles,
  ReceiptText,
  Settings,
  Users,
  LayoutDashboard,
  X,
} from "lucide-react";
import Link from "next/link";
import React, { useState } from "react";
import { Button } from "./ui/button";
import Channeldialogue from "./channeldialogue";
import { useUser } from "@/lib/AuthContext";
import { useSidebar } from "@/lib/SidebarContext";

const Sidebar = () => {
  const { user } = useUser();
  const { isDrawerOpen, isDesktopOpen, closeDrawer, isWatchRoute } = useSidebar();
  const [isdialogeopen, setisdialogeopen] = useState(false);

  const renderNavLinks = (onItemClick?: () => void) => (
    <nav className="space-y-1">
      <Link href="/" onClick={onItemClick}>
        <Button variant="ghost" className="w-full justify-start text-sm">
          <Home className="w-5 h-5 mr-3 flex-shrink-0" />
          Home
        </Button>
      </Link>
      <Link href="/explore" onClick={onItemClick}>
        <Button variant="ghost" className="w-full justify-start text-sm">
          <Compass className="w-5 h-5 mr-3 flex-shrink-0" />
          Explore
        </Button>
      </Link>
      <Link href="/subscriptions" onClick={onItemClick}>
        <Button variant="ghost" className="w-full justify-start text-sm">
          <PlaySquare className="w-5 h-5 mr-3 flex-shrink-0" />
          Subscriptions
        </Button>
      </Link>

      {user && (
        <>
          <div className="border-t border-border pt-2 mt-2">
            <Link href="/studio" onClick={onItemClick}>
              <Button
                variant="ghost"
                className="w-full justify-start text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/20 font-medium text-sm"
              >
                <LayoutDashboard className="w-5 h-5 mr-3 text-red-600 flex-shrink-0" />
                Creator Studio
              </Button>
            </Link>
            <Link href="/history" onClick={onItemClick}>
              <Button variant="ghost" className="w-full justify-start text-sm">
                <History className="w-5 h-5 mr-3 flex-shrink-0" />
                History
              </Button>
            </Link>
            <Link href="/liked" onClick={onItemClick}>
              <Button variant="ghost" className="w-full justify-start text-sm">
                <ThumbsUp className="w-5 h-5 mr-3 flex-shrink-0" />
                Liked videos
              </Button>
            </Link>
            <Link href="/watch-later" onClick={onItemClick}>
              <Button variant="ghost" className="w-full justify-start text-sm">
                <Clock className="w-5 h-5 mr-3 flex-shrink-0" />
                Watch later
              </Button>
            </Link>
            <Link href="/downloads" onClick={onItemClick}>
              <Button variant="ghost" className="w-full justify-start text-sm">
                <Download className="w-5 h-5 mr-3 flex-shrink-0" />
                Downloads
              </Button>
            </Link>
            <Link href="/premium" onClick={onItemClick}>
              <Button
                variant="ghost"
                className="w-full justify-start text-amber-600 hover:text-amber-700 hover:bg-amber-50 dark:hover:bg-amber-950/20 text-sm font-medium"
              >
                <Sparkles className="w-5 h-5 mr-3 text-amber-500 flex-shrink-0" />
                Premium Plans
              </Button>
            </Link>
            <Link href="/watch-party/join" onClick={onItemClick}>
              <Button
                variant="ghost"
                className="w-full justify-start text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/20 text-sm font-medium"
              >
                <Users className="w-5 h-5 mr-3 text-red-500 flex-shrink-0" />
                Watch Party
              </Button>
            </Link>
            <Link href="/billing" onClick={onItemClick}>
              <Button variant="ghost" className="w-full justify-start text-sm">
                <ReceiptText className="w-5 h-5 mr-3 text-muted-foreground flex-shrink-0" />
                Billing & Invoices
              </Button>
            </Link>
            <Link href="/settings" onClick={onItemClick}>
              <Button variant="ghost" className="w-full justify-start text-sm">
                <Settings className="w-5 h-5 mr-3 text-muted-foreground flex-shrink-0" />
                Settings & Theme
              </Button>
            </Link>
            {user?.channelname ? (
              <Link href={`/channel/${user._id || user.id}`} onClick={onItemClick}>
                <Button variant="ghost" className="w-full justify-start text-sm">
                  <User className="w-5 h-5 mr-3 flex-shrink-0" />
                  Your channel
                </Button>
              </Link>
            ) : (
              <div className="px-2 py-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  onClick={() => {
                    if (onItemClick) onItemClick();
                    setisdialogeopen(true);
                  }}
                >
                  Create Channel
                </Button>
              </div>
            )}
          </div>
        </>
      )}
    </nav>
  );

  return (
    <>
      {/* Desktop Persistent Sidebar (hidden on mobile, and toggled cleanly via hamburger on desktop) */}
      <aside
        aria-label="Sidebar navigation"
        aria-hidden={isWatchRoute || !isDesktopOpen}
        data-state={!isWatchRoute && isDesktopOpen ? "open" : "closed"}
        className={`${
          !isWatchRoute && isDesktopOpen ? "hidden md:block" : "hidden"
        } w-64 bg-background border-r border-border min-h-[calc(100vh-3.5rem)] p-2 text-foreground flex-shrink-0 sticky top-14 self-start max-h-[calc(100vh-3.5rem)] overflow-y-auto`}
      >
        {renderNavLinks()}
      </aside>

      {/* Mobile & Watch-Route Navigation Drawer */}
      {isDrawerOpen && (
        <div className={`fixed inset-0 z-50 ${isWatchRoute ? "" : "md:hidden"}`}>
          {/* Backdrop overlay */}
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs transition-opacity animate-in fade-in duration-200"
            onClick={closeDrawer}
            aria-hidden="true"
          />

          {/* Drawer Panel */}
          <div className="fixed inset-y-0 left-0 w-72 max-w-[85vw] bg-background border-r border-border shadow-2xl z-50 flex flex-col animate-in slide-in-from-left duration-200 overflow-hidden">
            {/* Drawer Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-border flex-shrink-0">
              <Link
                href="/"
                onClick={closeDrawer}
                className="flex items-center gap-1.5"
              >
                <div className="bg-red-600 p-1 rounded">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="white">
                    <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
                  </svg>
                </div>
                <span className="text-lg font-bold tracking-tight">YourTube</span>
              </Link>
              <Button
                variant="ghost"
                size="icon"
                onClick={closeDrawer}
                aria-label="Close navigation menu"
                className="rounded-full w-8 h-8"
              >
                <X className="w-5 h-5" />
              </Button>
            </div>

            {/* Drawer Scrollable Links */}
            <div className="flex-1 overflow-y-auto p-2">
              {renderNavLinks(closeDrawer)}
            </div>
          </div>
        </div>
      )}

      <Channeldialogue
        isopen={isdialogeopen}
        onclose={() => setisdialogeopen(false)}
        mode="create"
      />
    </>
  );
};

export default Sidebar;
