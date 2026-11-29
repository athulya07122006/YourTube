import mongoose from "mongoose";
import ChannelSubscription from "../Modals/channelSubscription.js";
import User from "../Modals/Auth.js";

/**
 * 1. Subscribe to a channel
 * POST /subscription/:channelId
 * Requires verified authentication.
 * Prevents self-subscription and duplicate subscriptions.
 */
export const subscribeToChannel = async (req, res) => {
  if (!req.user?._id) {
    return res.status(401).json({ message: "Authentication required to subscribe." });
  }

  const { channelId } = req.params;

  if (!channelId || !mongoose.Types.ObjectId.isValid(channelId)) {
    return res.status(400).json({ message: "Invalid channel ID format." });
  }

  const subscriberId = req.user._id;

  // Prevent self-subscription
  if (subscriberId.toString() === channelId.toString()) {
    return res.status(400).json({ message: "You cannot subscribe to your own channel." });
  }

  try {
    // Verify target channel user exists
    const targetChannel = await User.findById(channelId);
    if (!targetChannel) {
      return res.status(404).json({ message: "Channel not found." });
    }

    // Check if subscription already exists
    const existing = await ChannelSubscription.findOne({ subscriberId, channelId });
    let isNewSubscription = false;

    if (!existing) {
      try {
        await ChannelSubscription.create({
          subscriberId,
          channelId,
          subscribedAt: new Date(),
        });
        isNewSubscription = true;
      } catch (err) {
        if (err.code !== 11000) {
          throw err;
        }
        // If race condition occurred and code 11000 was thrown, proceed smoothly
      }
    }

    // Always fetch authoritative count directly from database
    const subscriberCount = await ChannelSubscription.countDocuments({ channelId });
    await User.findByIdAndUpdate(channelId, { subscriberCount });

    return res.status(200).json({
      success: true,
      isSubscribed: true,
      subscriberCount,
      message: isNewSubscription ? "Subscribed successfully." : "Already subscribed.",
    });
  } catch (error) {
    console.error("Subscribe error:", error);
    return res.status(500).json({ message: "Failed to subscribe to channel." });
  }
};

/**
 * 2. Unsubscribe from a channel
 * DELETE /subscription/:channelId
 * Requires verified authentication.
 */
export const unsubscribeFromChannel = async (req, res) => {
  if (!req.user?._id) {
    return res.status(401).json({ message: "Authentication required to unsubscribe." });
  }

  const { channelId } = req.params;

  if (!channelId || !mongoose.Types.ObjectId.isValid(channelId)) {
    return res.status(400).json({ message: "Invalid channel ID format." });
  }

  const subscriberId = req.user._id;

  try {
    // Remove the subscription record
    await ChannelSubscription.findOneAndDelete({
      subscriberId,
      channelId,
    });

    // Calculate updated count
    const subscriberCount = await ChannelSubscription.countDocuments({ channelId });
    await User.findByIdAndUpdate(channelId, { subscriberCount });

    return res.status(200).json({
      success: true,
      isSubscribed: false,
      subscriberCount,
      message: "Unsubscribed successfully.",
    });
  } catch (error) {
    console.error("Unsubscribe error:", error);
    return res.status(500).json({ message: "Failed to unsubscribe from channel." });
  }
};

/**
 * 3. Get subscription status & subscriber count
 * GET /subscription/status/:channelId
 * Supports optional authentication.
 */
export const getSubscriptionStatus = async (req, res) => {
  const { channelId } = req.params;

  if (!channelId || !mongoose.Types.ObjectId.isValid(channelId)) {
    return res.status(400).json({ message: "Invalid channel ID format." });
  }

  try {
    const subscriberCount = await ChannelSubscription.countDocuments({ channelId });

    if (!req.user?._id) {
      return res.status(200).json({
        success: true,
        isSubscribed: false,
        subscriberCount,
        isSelf: false,
      });
    }

    const isSelf = req.user._id.toString() === channelId.toString();
    const existing = isSelf
      ? null
      : await ChannelSubscription.exists({
          subscriberId: req.user._id,
          channelId,
        });

    return res.status(200).json({
      success: true,
      isSubscribed: Boolean(existing),
      subscriberCount,
      isSelf,
    });
  } catch (error) {
    console.error("Get subscription status error:", error);
    return res.status(500).json({ message: "Failed to fetch subscription status." });
  }
};

/**
 * 4. Get creator's subscribers list
 * GET /subscription/creator/subscribers
 * Requires verified authentication.
 * Privacy & Security: Only the channel owner can view their own subscribers.
 * Excludes sensitive personal information (emails, passwords, phones).
 */
export const getCreatorSubscribers = async (req, res) => {
  if (!req.user?._id) {
    return res.status(401).json({ message: "Authentication required to view subscribers." });
  }

  const channelId = req.user._id;
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 20;
  const skip = (page - 1) * limit;

  try {
    const [records, totalSubscribers] = await Promise.all([
      ChannelSubscription.find({ channelId })
        .sort({ subscribedAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("subscriberId", "name channelname image description joinedon createdAt")
        .lean(),
      ChannelSubscription.countDocuments({ channelId }),
    ]);

    const subscribers = records
      .map((r) => {
        if (!r.subscriberId) return null;
        return {
          subscriptionId: r._id,
          subscribedAt: r.subscribedAt,
          subscriber: {
            _id: r.subscriberId._id,
            name: r.subscriberId.name || "Anonymous User",
            channelname: r.subscriberId.channelname || r.subscriberId.name || "User",
            image: r.subscriberId.image || "https://github.com/shadcn.png",
            description: r.subscriberId.description || "",
            joinedon: r.subscriberId.joinedon || r.subscriberId.createdAt,
          },
        };
      })
      .filter(Boolean);

    return res.status(200).json({
      success: true,
      subscribers,
      totalSubscribers,
      page,
      totalPages: Math.ceil(totalSubscribers / limit) || 1,
    });
  } catch (error) {
    console.error("Get creator subscribers error:", error);
    return res.status(500).json({ message: "Failed to fetch subscriber list." });
  }
};
