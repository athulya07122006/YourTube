import React, { useState } from "react";
import { Button } from "./ui/button";
interface ChanneltabsProps {
  activeTab?: string;
  onTabChange?: (tabId: string) => void;
  isOwner?: boolean;
}

const Channeltabs: React.FC<ChanneltabsProps> = ({
  activeTab = "videos",
  onTabChange,
  isOwner = false,
}) => {
  const [internalTab, setInternalTab] = useState(activeTab);
  const currentTab = onTabChange ? activeTab : internalTab;

  const baseTabs = [
    { id: "home", label: "Home" },
    { id: "videos", label: "Videos" },
    { id: "shorts", label: "Shorts" },
    { id: "playlists", label: "Playlists" },
    { id: "community", label: "Community" },
    { id: "about", label: "About" },
  ];

  const tabs = isOwner
    ? [
        ...baseTabs.slice(0, 2),
        { id: "subscribers", label: "Subscribers" },
        { id: "reported-comments", label: "Reported Comments" },
        { id: "downloads", label: "Downloads" },
        { id: "settings", label: "Settings" },
        ...baseTabs.slice(2),
      ]
    : baseTabs;

  const handleSelect = (tabId: string) => {
    if (onTabChange) {
      onTabChange(tabId);
    } else {
      setInternalTab(tabId);
    }
  };

  return (
    <div className="border-b px-4">
      <div className="flex gap-8 overflow-x-auto">
        {tabs.map((tab) => (
          <Button
            key={tab.id}
            variant="ghost"
            className={`px-0 py-4 border-b-2 rounded-none ${
              currentTab === tab.id
                ? "border-black text-black font-semibold"
                : "border-transparent text-gray-600 hover:text-black"
            }`}
            onClick={() => handleSelect(tab.id)}
          >
            {tab.label}
          </Button>
        ))}
      </div>
    </div>
  );
};

export default Channeltabs;
