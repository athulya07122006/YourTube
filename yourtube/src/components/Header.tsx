import { ArrowLeft, Bell, Menu, Mic, Search, User, VideoIcon, X } from "lucide-react";
import React, { useState } from "react";
import { Button } from "./ui/button";
import Link from "next/link";
import { Input } from "./ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";
import Channeldialogue from "./channeldialogue";
import { useRouter } from "next/router";
import { useUser } from "@/lib/AuthContext";
import { useSidebar } from "@/lib/SidebarContext";

const Header = () => {
  const { user, logout, handlegooglesignin } = useUser();
  const { toggleDrawer, isSidebarOpen } = useSidebar();
  const [searchQuery, setSearchQuery] = useState("");
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
  const [isdialogeopen, setisdialogeopen] = useState(false);
  const router = useRouter();

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      router.push(`/search?q=${encodeURIComponent(searchQuery.trim())}`);
      setIsMobileSearchOpen(false);
    }
  };

  const handleKeypress = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      handleSearch(e as any);
    }
  };

  // Full-width Expandable Mobile Search Interface
  if (isMobileSearchOpen) {
    return (
      <header className="flex items-center gap-2 px-3 py-2 bg-background border-b border-border text-foreground z-40 sticky top-0">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setIsMobileSearchOpen(false)}
          aria-label="Close search"
          className="flex-shrink-0"
        >
          <ArrowLeft className="w-5 h-5" />
        </Button>
        <form
          onSubmit={handleSearch}
          className="flex items-center gap-1.5 flex-1 min-w-0"
        >
          <div className="relative flex-1 flex items-center">
            <Input
              type="search"
              placeholder="Search YourTube"
              value={searchQuery}
              autoFocus
              onKeyPress={handleKeypress}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="rounded-full pr-8 focus-visible:ring-1 focus-visible:ring-red-500 text-sm h-9 w-full"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 text-muted-foreground hover:text-foreground p-0.5"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <Button
            type="submit"
            size="icon"
            variant="ghost"
            className="rounded-full flex-shrink-0 text-red-600 hover:text-red-700"
            aria-label="Submit search"
          >
            <Search className="w-5 h-5" />
          </Button>
        </form>
      </header>
    );
  }

  return (
    <header className="flex items-center justify-between px-3 sm:px-4 py-2 bg-background border-b border-border text-foreground sticky top-0 z-40">
      <div className="flex items-center gap-2 sm:gap-4 flex-shrink-0">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={toggleDrawer}
          aria-label="Toggle navigation menu"
          aria-expanded={isSidebarOpen}
          className="rounded-full"
        >
          <Menu className="w-6 h-6" />
        </Button>
        <Link href="/" className="flex items-center gap-1">
          <div className="bg-red-600 p-1 rounded">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="white">
              <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
            </svg>
          </div>
          <span className="text-lg sm:text-xl font-medium tracking-tight">YourTube</span>
          <span className="text-[10px] text-gray-400 font-semibold ml-0.5">IN</span>
        </Link>
      </div>

      {/* Desktop Search Form */}
      <form
        onSubmit={handleSearch}
        className="hidden md:flex items-center gap-2 flex-1 max-w-2xl mx-4"
      >
        <div className="flex flex-1">
          <Input
            type="search"
            placeholder="Search"
            value={searchQuery}
            onKeyPress={handleKeypress}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="rounded-l-full border-r-0 focus-visible:ring-0"
          />
          <Button
            type="submit"
            className="rounded-r-full px-6 bg-muted hover:bg-muted/80 text-foreground border border-l-0"
          >
            <Search className="w-5 h-5" />
          </Button>
        </div>
        <Button variant="ghost" size="icon" className="rounded-full">
          <Mic className="w-5 h-5" />
        </Button>
      </form>

      {/* Right Controls */}
      <div className="flex items-center gap-1 sm:gap-2 flex-shrink-0">
        {/* Mobile Search Button */}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setIsMobileSearchOpen(true)}
          className="md:hidden rounded-full text-foreground"
          aria-label="Open search"
        >
          <Search className="w-5 h-5" />
        </Button>

        {user ? (
          <>
            <Link
              href="/premium"
              className={`hidden sm:inline-flex items-center text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider transition-colors ${
                (user.effectivePlan || user.plan) === "gold"
                  ? "bg-amber-100 text-amber-800 border border-amber-300 hover:bg-amber-200"
                  : (user.effectivePlan || user.plan) === "silver"
                  ? "bg-slate-200 text-slate-800 border border-slate-300 hover:bg-slate-300"
                  : (user.effectivePlan || user.plan) === "bronze"
                  ? "bg-orange-100 text-orange-800 border border-orange-300 hover:bg-orange-200"
                  : "bg-gray-100 text-gray-600 hover:bg-gray-200"
              }`}
            >
              {user.effectivePlan || user.plan || "FREE"}
            </Link>
            <Button variant="ghost" size="icon" className="hidden sm:inline-flex rounded-full">
              <VideoIcon className="w-5 h-5" />
            </Button>
            <Button variant="ghost" size="icon" className="hidden sm:inline-flex rounded-full">
              <Bell className="w-5 h-5" />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  className="relative h-8 w-8 rounded-full"
                >
                  <Avatar className="h-8 w-8">
                    <AvatarImage src={user.image} />
                    <AvatarFallback>{user.name?.[0] || "U"}</AvatarFallback>
                  </Avatar>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-56" align="end" forceMount>
                {user?.channelname ? (
                  <>
                    <DropdownMenuItem asChild>
                      <Link href={`/channel/${user?._id}`}>Your channel</Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/studio">Creator Studio</Link>
                    </DropdownMenuItem>
                  </>
                ) : (
                  <div className="px-2 py-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      className="w-full"
                      onClick={() => setisdialogeopen(true)}
                    >
                      Create Channel
                    </Button>
                  </div>
                )}
                <DropdownMenuItem asChild>
                  <Link href="/history">History</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/liked">Liked videos</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/watch-later">Watch later</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/downloads">Downloads</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/billing">Billing & Invoices</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/premium" className="text-amber-600 font-medium">
                    Premium Plans
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/settings">Settings & Theme</Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={logout}>Sign out</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : (
          <Button
            size="sm"
            className="flex items-center gap-1.5 rounded-full px-3 text-xs sm:text-sm font-medium"
            onClick={handlegooglesignin}
          >
            <User className="w-4 h-4" />
            <span>Sign in</span>
          </Button>
        )}
      </div>
      <Channeldialogue
        isopen={isdialogeopen}
        onclose={() => setisdialogeopen(false)}
        mode="create"
      />
    </header>
  );
};

export default Header;
