import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";
import http from "http";
import { io as ClientIO } from "socket.io-client";

process.env.NODE_ENV = "test";
process.env.RAZORPAY_KEY_ID = "rzp_test_mockkey123456";
process.env.RAZORPAY_KEY_SECRET = "mock_secret_key_abcdef123456";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import { initSocketServer } from "../services/socketService.js";
import User from "../Modals/Auth.js";
import video from "../Modals/video.js";
import WatchParty from "../Modals/WatchParty.js";
import WatchPartyMessage from "../Modals/WatchPartyMessage.js";

async function runScreenShareRecordingChatTests() {
  console.log("==================================================================");
  console.log("   WATCH PARTY: SCREEN SHARING, RECORDING & CHAT TEST SUITE       ");
  console.log("==================================================================\n");

  let mongod;
  let server;
  let ioServer;
  let serverPort;
  let accountA;
  let accountB;
  let testVideoDoc;
  let partyId;
  let inviteCode;
  let socketA;
  let socketB;

  try {
    // 1. Setup in-memory server & DB
    console.log("👉 [1/6] Initializing Test Server & User Accounts...");
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    accountA = await User.create({
      email: "host.normal@example.com",
      name: "Host Normal",
      channelname: "Host Channel",
      image: "https://api.dicebear.com/7.x/avataaars/svg?seed=Host",
    });

    accountB = await User.create({
      email: "guest.incognito@example.com",
      name: "Guest Incognito",
      channelname: "Guest Channel",
      image: "https://api.dicebear.com/7.x/avataaars/svg?seed=Guest",
    });

    testVideoDoc = await video.create({
      videotitle: "4K Nature Walk",
      filename: "nature.mp4",
      filetype: "video/mp4",
      filepath: "uploads/2026-11-28-nature.mp4",
      filesize: "40MB",
      videochanel: "Nature Channel",
      uploader: accountA._id,
      Like: 20,
      views: 200,
    });

    server = http.createServer(app);
    ioServer = initSocketServer(server);
    await new Promise((resolve) => {
      server.listen(0, () => {
        serverPort = server.address().port;
        resolve();
      });
    });

    console.log("   ✅ Server listening on port", serverPort);

    // 2. Room Creation & Joining
    console.log("\n👉 [2/6] Account A Creates Party & Account B Joins...");
    const createRes = await request(app)
      .post("/watch-party/create")
      .set("Authorization", `Bearer test-token-${accountA.email}`)
      .send({
        videoId: testVideoDoc._id.toString(),
        title: "Screen Share & Recording Test Party",
        maxParticipants: 10,
      });

    assert.strictEqual(createRes.status, 201);
    partyId = createRes.body.party.partyId;
    inviteCode = createRes.body.party.inviteCode;
    console.log("   ✅ Party Created:", partyId, "| Code:", inviteCode);

    const joinRes = await request(app)
      .post("/watch-party/join")
      .set("Authorization", `Bearer test-token-${accountB.email}`)
      .send({
        inviteCode: inviteCode,
      });

    assert.strictEqual(joinRes.status, 200);
    assert.strictEqual(joinRes.body.party.participants.length, 2);
    console.log("   ✅ Account B Joined. Total participants in DB:", joinRes.body.party.participants.length);

    // 3. Connect Sockets
    console.log("\n👉 [3/6] Connecting Sockets for Account A & B...");
    const socketUrl = `http://localhost:${serverPort}`;

    socketA = ClientIO(socketUrl, {
      auth: { token: `test-token-${accountA.email}` },
      transports: ["websocket"],
    });

    socketB = ClientIO(socketUrl, {
      auth: { token: `test-token-${accountB.email}` },
      transports: ["websocket"],
    });

    await Promise.all([
      new Promise((resolve) => socketA.on("connect", resolve)),
      new Promise((resolve) => socketB.on("connect", resolve)),
    ]);

    socketA.emit("party:join", { partyId });
    socketB.emit("party:join", { partyId });

    await new Promise((resolve) => setTimeout(resolve, 300));
    console.log("   ✅ Both sockets connected and joined room `party:" + partyId + "`");

    // 4. Test Screen Sharing in Both Directions
    console.log("\n👉 [4/6] Testing Screen Sharing Signaling & Track Metadata in Both Directions...");

    // Direction 1: Account A shares screen
    const screenShareStartedPromise = new Promise((resolve) => {
      socketB.on("party:screen-share-started", (data) => {
        resolve(data);
      });
    });

    socketA.emit("party:screen-share-start", {
      partyId,
      streamId: "stream_screen_test_123",
      trackId: "track_screen_video_456",
    });

    const shareDataA = await screenShareStartedPromise;
    assert.strictEqual(shareDataA.userId.toString(), accountA._id.toString());
    assert.strictEqual(shareDataA.streamId, "stream_screen_test_123");
    assert.strictEqual(shareDataA.trackId, "track_screen_video_456");
    console.log("   ✅ Account B received screen-share-started from Account A with stream/track metadata");

    // Verify DB
    const partyAfterShareA = await WatchParty.findOne({ partyId });
    assert.strictEqual(partyAfterShareA.activeScreenSharer.toString(), accountA._id.toString());
    console.log("   ✅ DB activeScreenSharer confirmed as Account A");

    // Test WebRTC renegotiation offer with isScreenShare
    const webrtcOfferPromise = new Promise((resolve) => {
      socketB.on("webrtc:offer", (data) => {
        resolve(data);
      });
    });

    socketA.emit("webrtc:offer", {
      targetSocketId: socketB.id,
      offer: { type: "offer", sdp: "v=0\r\no=mock_offer..." },
      isScreenShare: true,
      screenTrackId: "track_screen_video_456",
      screenStreamId: "stream_screen_test_123",
    });

    const receivedOffer = await webrtcOfferPromise;
    assert.strictEqual(receivedOffer.isScreenShare, true);
    assert.strictEqual(receivedOffer.screenTrackId, "track_screen_video_456");
    console.log("   ✅ Account B received WebRTC renegotiation offer flagged with isScreenShare: true");

    // Account A stops screen sharing
    const screenShareStoppedPromise = new Promise((resolve) => {
      socketB.on("party:screen-share-stopped", (data) => {
        resolve(data);
      });
    });

    socketA.emit("party:screen-share-stop", { partyId });
    await screenShareStoppedPromise;
    console.log("   ✅ Account B received screen-share-stopped");

    const partyAfterStopA = await WatchParty.findOne({ partyId });
    assert.strictEqual(partyAfterStopA.activeScreenSharer, null);
    console.log("   ✅ DB activeScreenSharer reset to null");

    // Direction 2: Account B shares screen (Reverse Direction)
    const reverseShareStartedPromise = new Promise((resolve) => {
      socketA.on("party:screen-share-started", (data) => {
        resolve(data);
      });
    });

    socketB.emit("party:screen-share-start", {
      partyId,
      streamId: "stream_screen_b_789",
      trackId: "track_screen_video_b_012",
    });

    const shareDataB = await reverseShareStartedPromise;
    assert.strictEqual(shareDataB.userId.toString(), accountB._id.toString());
    console.log("   ✅ Reverse direction: Account A received screen-share-started from Account B");

    socketB.emit("party:screen-share-stop", { partyId });
    await new Promise((resolve) => setTimeout(resolve, 200));

    // 5. Test Recording Lifecycle (Host Only)
    console.log("\n👉 [5/6] Testing Session Recording Lifecycle & Authorization...");

    const recordingStartedPromise = new Promise((resolve) => {
      socketB.on("party:recording-started", (data) => {
        resolve(data);
      });
    });

    socketA.emit("party:recording-start", { partyId });
    const recStartData = await recordingStartedPromise;
    assert(recStartData.hostName);
    console.log("   ✅ Account B received recording-started notification banner");

    const partyAfterRecStart = await WatchParty.findOne({ partyId });
    assert.strictEqual(partyAfterRecStart.isRecording, true);
    assert.strictEqual(partyAfterRecStart.recordedBy.toString(), accountA._id.toString());
    console.log("   ✅ DB confirmed isRecording: true, recordedBy: Host");

    const recordingStoppedPromise = new Promise((resolve) => {
      socketB.on("party:recording-stopped", () => {
        resolve();
      });
    });

    socketA.emit("party:recording-stop", { partyId });
    await recordingStoppedPromise;
    console.log("   ✅ Account B received recording-stopped notification");

    const partyAfterRecStop = await WatchParty.findOne({ partyId });
    assert.strictEqual(partyAfterRecStop.isRecording, false);
    console.log("   ✅ DB confirmed isRecording: false");

    // 6. Test Chat Synchronization & Persistence
    console.log("\n👉 [6/6] Testing Real-Time Chat Synchronization...");

    const chatFromAPromise = new Promise((resolve) => {
      socketB.on("party:chat", (data) => {
        resolve(data);
      });
    });

    socketA.emit("party:chat", {
      partyId,
      message: "Hello from Host in Normal Chrome!",
    });

    const chatA = await chatFromAPromise;
    assert.strictEqual(chatA.message, "Hello from Host in Normal Chrome!");
    assert.strictEqual(chatA.sender.toString(), accountA._id.toString());
    console.log("   ✅ Guest received Host message instantly via party:chat");

    const chatFromBPromise = new Promise((resolve) => {
      socketA.on("party:chat", (data) => {
        resolve(data);
      });
    });

    socketB.emit("party:chat", {
      partyId,
      message: "Hello from Guest in Incognito Chrome!",
    });

    const chatB = await chatFromBPromise;
    assert.strictEqual(chatB.message, "Hello from Guest in Incognito Chrome!");
    assert.strictEqual(chatB.sender.toString(), accountB._id.toString());
    console.log("   ✅ Host received Guest message instantly via party:chat");

    const userMessages = await WatchPartyMessage.find({ partyId, type: "user" });
    assert.strictEqual(userMessages.length, 2);
    console.log("   ✅ DB confirmed all 2 user chat messages persisted correctly");

    const totalMessages = await WatchPartyMessage.find({ partyId });
    assert.strictEqual(totalMessages.length, 4);
    console.log("   ✅ DB confirmed 4 total messages (2 system join notifications + 2 user chats)");

    console.log("\n==================================================================");
    console.log("   ALL SCREEN SHARING, RECORDING & CHAT TESTS PASSED! (100%)      ");
    console.log("==================================================================\n");

  } finally {
    if (socketA) socketA.disconnect();
    if (socketB) socketB.disconnect();
    if (server) server.close();
    if (mongod) await mongod.stop();
  }
}

runScreenShareRecordingChatTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ Test Failed:", err);
    process.exit(1);
  });
