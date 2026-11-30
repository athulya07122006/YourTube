import Header from "@/components/Header";
import Sidebar from "@/components/Sidebar";
import { Toaster } from "@/components/ui/sonner";
import "@/styles/globals.css";
import type { AppProps } from "next/app";
import { UserProvider } from "../lib/AuthContext";
import { ThemeProvider } from "../lib/ThemeContext";
import { SidebarProvider } from "../lib/SidebarContext";

export default function App({ Component, pageProps }: AppProps) {
  return (
    <UserProvider>
      <ThemeProvider>
        <SidebarProvider>
          <div className="min-h-screen bg-background text-foreground transition-colors duration-150 flex flex-col">
            <title>Your-Tube Clone</title>
            <Header />
            <Toaster />
            <div className="flex flex-1 min-h-0">
              <Sidebar />
              <main className="flex-1 min-w-0">
                <Component {...pageProps} />
              </main>
            </div>
          </div>
        </SidebarProvider>
      </ThemeProvider>
    </UserProvider>
  );
}
