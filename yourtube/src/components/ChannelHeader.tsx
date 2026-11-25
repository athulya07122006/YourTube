import React, { useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";
import { Button } from "./ui/button";
import Channeldialogue from "./channeldialogue";

const ChannelHeader = ({ channel, user, onUpdate }: any) => {
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  const displayName = channel?.channelname || channel?.name || "Channel";
  const initial = displayName.charAt(0).toUpperCase();
  const handle = displayName.toLowerCase().replace(/\s+/g, "");
  const isOwner = user && channel && (user._id === channel._id || user.id === channel._id);

  return (
    <div className="w-full">
      {/* Banner */}
      <div className="relative h-32 md:h-48 lg:h-64 bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-600 overflow-hidden" />

      {/* Channel Info */}
      <div className="px-4 py-6">
        <div className="flex flex-col md:flex-row gap-6 items-start">
          <Avatar className="w-20 h-20 md:w-32 md:h-32 border-4 border-white shadow-md">
            <AvatarImage src={channel?.image || ""} />
            <AvatarFallback className="text-2xl font-bold bg-blue-100 text-blue-700">
              {initial}
            </AvatarFallback>
          </Avatar>

          <div className="flex-1 space-y-2">
            <h1 className="text-2xl md:text-4xl font-bold">{displayName}</h1>
            <div className="flex flex-wrap gap-4 text-sm text-gray-600">
              <span>@{handle}</span>
              <span>•</span>
              <span>Joined YourTube</span>
            </div>
            {channel?.description && (
              <p className="text-sm text-gray-700 max-w-2xl mt-1">
                {channel.description}
              </p>
            )}
          </div>

          <div className="flex gap-2">
            {isOwner ? (
              <Button
                variant="outline"
                onClick={() => setIsDialogOpen(true)}
                className="border-gray-300"
              >
                Customize Channel
              </Button>
            ) : (
              <Button
                onClick={() => setIsSubscribed(!isSubscribed)}
                variant={isSubscribed ? "outline" : "default"}
                className={
                  isSubscribed ? "bg-gray-100" : "bg-red-600 hover:bg-red-700 text-white"
                }
              >
                {isSubscribed ? "Subscribed" : "Subscribe"}
              </Button>
            )}
          </div>
        </div>
      </div>

      <Channeldialogue
        isopen={isDialogOpen}
        onclose={() => {
          setIsDialogOpen(false);
          if (onUpdate) onUpdate();
        }}
        channeldata={channel}
        mode="edit"
      />
    </div>
  );
};

export default ChannelHeader;
