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

async function runWatchPartyUIAndHandRaiseTests() {
  console.log("==================================================================");
  console.log("   WATCH PARTY MULTI-PARTICIPANT & RAISE HAND TEST SUITE          ");
  console.log("==================================================================\n");

  let mongod;
  let server;
  let ioServer;
  let serverPort;
  let accountA;
  let accountB;
  let accountC;
  let testVideoDoc;
  let partyId;
  let inviteCode;
  let socketA;
  let socketB;
  let socketC;

  try {
    // 1. In-Memory DB & Test Server
    console.log("👉 [1/7] Setting up In-Memory DB & Three Authenticated Accounts...");
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    // Host User
    accountA = await User.create({
      email: "alice.normal@example.com",
      name: "Alice (Host - Normal)",
      channelname: "Alice Channel",
      image: "https://api.dicebear.com/7.x/avataaars/svg?seed=Alice",
    });

    // Participant User
    accountB = await User.create({
      email: "bob.incognito@example.com",
      name: "Bob (Guest - Incognito)",
      channelname: "Bob Channel",
      image: "https://api.dicebear.com/7.x/avataaars/svg?seed=Bob",
    });

    // Late Joiner User
    accountC = await User.create({
      email: "charlie.late@example.com",
      name: "Charlie (Late Joiner)",
      channelname: "Charlie Channel",
      image: "https://api.dicebear.com/7.x/avataaars/svg?seed=Charlie",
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

    console.log("   ✅ Server online on port", serverPort);
    console.log("   ✅ Account A:", accountA.name);
    console.log("   ✅ Account B:", accountB.name, "\n");

    // 2. Room Creation & Joining Flow
    console.log("👉 [2/7] Account A Creates Room & Account B Joins via Room Code...");
    const createRes = await request(app)
      .post("/watch-party/create")
      .set("Authorization", `Bearer test-token-${accountA.email}`)
      .send({
        videoId: testVideoDoc._id,
        title: "Conference Sync Room",
      });

    assert.strictEqual(createRes.status, 201);
    partyId = createRes.body.party.partyId;
    inviteCode = createRes.body.party.inviteCode;
    console.log(`   ✅ Room created: partyId=${partyId}, inviteCode=${inviteCode}`);

    // Account B joins via inviteCode
    const joinRes = await request(app)
      .post("/watch-party/join")
      .set("Authorization", `Bearer test-token-${accountB.email}`)
      .send({
        inviteCode: inviteCode,
      });

    assert.strictEqual(joinRes.status, 200);
    assert.strictEqual(joinRes.body.success, true);

    // Verify DB participant registry has exactly 2 participants
    const partyDoc = await WatchParty.findOne({ partyId });
    assert.strictEqual(partyDoc.participants.length, 2, "Must contain exactly 2 participants");
    const pA = partyDoc.participants.find(p => p.user.toString() === accountA._id.toString());
    const pB = partyDoc.participants.find(p => p.user.toString() === accountB._id.toString());
    assert.strictEqual(pA.role, "host");
    assert.strictEqual(pB.role, "participant");
    console.log(`   ✅ Participants verified in DB: [${pA.name} - Host] & [${pB.name}] (Count: 2)\n`);

    // 3. Connect Concurrent Sockets & Verify Real-Time Presence
    console.log("👉 [3/7] Connecting Sockets & Verifying Participant Presence Updates...");
    const socketUrl = `http://localhost:${serverPort}`;

    socketA = ClientIO(socketUrl, {
      auth: { token: `test-token-${accountA.email}` },
      transports: ["websocket"],
      forceNew: true,
    });

    socketB = ClientIO(socketUrl, {
      auth: { token: `test-token-${accountB.email}` },
      transports: ["websocket"],
      forceNew: true,
    });

    await Promise.all([
      new Promise((res) => socketA.on("connect", res)),
      new Promise((res) => socketB.on("connect", res)),
    ]);

    // Account A connects first and enters room
    socketA.emit("party:join", { partyId });

    // When Account B joins, Account A must receive party:participant-joined
    const participantJoinedPromise = new Promise((resolve) => {
      socketA.on("party:participant-joined", (data) => {
        resolve(data);
      });
    });

    // Account B joins and gets init-state with both participants
    const initStatePromise = new Promise((resolve) => {
      socketB.on("party:init-state", (data) => {
        resolve(data);
      });
    });

    socketB.emit("party:join", { partyId });

    const [joinedData, initStateData] = await Promise.all([
      participantJoinedPromise,
      initStatePromise,
    ]);

    assert.strictEqual(joinedData.userId.toString(), accountB._id.toString());
    assert.strictEqual(joinedData.name, accountB.name);
    console.log("   ✅ Account A received real-time notification: Account B joined.");

    assert.strictEqual(initStateData.party.participants.length, 2);
    assert.strictEqual(initStateData.activePeers.length, 1);
    assert.strictEqual(initStateData.activePeers[0].userId.toString(), accountA._id.toString());
    console.log("   ✅ Account B received init-state with activePeers containing Account A.\n");

    // 4. Media State Broadcast (Camera Off / Mic Mute)
    console.log("👉 [4/7] Testing Media State Broadcasts (Camera Toggle / Mic Toggle)...");
    const mediaStatePromise = new Promise((resolve) => {
      socketA.on("party:media-state", (data) => {
        resolve(data);
      });
    });

    // Account B disables camera (placeholder fallback)
    socketB.emit("party:media-state", {
      partyId,
      audioEnabled: true,
      videoEnabled: false,
    });

    const receivedMediaState = await mediaStatePromise;
    assert.strictEqual(receivedMediaState.userId.toString(), accountB._id.toString());
    assert.strictEqual(receivedMediaState.videoEnabled, false);
    assert.strictEqual(receivedMediaState.audioEnabled, true);
    console.log("   ✅ Media state verified: Account B camera-off signal received on Account A.\n");

    // 5. Raise Hand & Lower Hand Feature
    console.log("👉 [5/7] Testing Real-Time Raise Hand & Lower Hand Synchronization...");

    // Test 5a: Account A raises hand -> Account B receives real-time event
    const handRaisedPromiseB = new Promise((resolve) => {
      socketB.on("party:hand-raised", (data) => {
        resolve(data);
      });
    });

    socketA.emit("party:raise-hand", { partyId });
    const raisedA = await handRaisedPromiseB;
    assert.strictEqual(raisedA.userId.toString(), accountA._id.toString());
    assert.strictEqual(raisedA.name, accountA.name);
    console.log("   ✅ Account A raised hand -> Account B received party:hand-raised event.");

    // Verify DB update
    const dbPartyAfterRaiseA = await WatchParty.findOne({ partyId });
    const participantADoc = dbPartyAfterRaiseA.participants.find(p => p.user.toString() === accountA._id.toString());
    assert.strictEqual(participantADoc.handRaised, true);
    assert.ok(participantADoc.handRaisedAt, "Must record handRaisedAt timestamp");
    console.log("   ✅ Hand-raised status persisted in MongoDB for Account A.");

    // Test 5b: Account B raises hand -> Account A receives real-time event
    const handRaisedPromiseA = new Promise((resolve) => {
      socketA.on("party:hand-raised", (data) => {
        resolve(data);
      });
    });

    socketB.emit("party:raise-hand", { partyId });
    const raisedB = await handRaisedPromiseA;
    assert.strictEqual(raisedB.userId.toString(), accountB._id.toString());
    assert.strictEqual(raisedB.name, accountB.name);
    console.log("   ✅ Account B raised hand -> Account A received party:hand-raised event.");

    // Test 5c: Account A lowers hand -> Account B receives lower event
    const handLoweredPromiseB = new Promise((resolve) => {
      socketB.on("party:hand-lowered", (data) => {
        resolve(data);
      });
    });

    socketA.emit("party:lower-hand", { partyId });
    const loweredA = await handLoweredPromiseB;
    assert.strictEqual(loweredA.userId.toString(), accountA._id.toString());
    console.log("   ✅ Account A lowered hand -> Account B received party:hand-lowered event.");

    // Verify Account A in DB has handRaised: false, Account B has handRaised: true
    const dbPartyAfterLowerA = await WatchParty.findOne({ partyId });
    const pADoc = dbPartyAfterLowerA.participants.find(p => p.user.toString() === accountA._id.toString());
    const pBDoc = dbPartyAfterLowerA.participants.find(p => p.user.toString() === accountB._id.toString());
    assert.strictEqual(pADoc.handRaised, false);
    assert.strictEqual(pBDoc.handRaised, true);

    // Test 5d: Late Joiner (Account C) receives active handRaised state in init-state
    socketC = ClientIO(socketUrl, {
      auth: { token: `test-token-${accountC.email}` },
      transports: ["websocket"],
      forceNew: true,
    });
    await new Promise((res) => socketC.on("connect", res));

    const initStateCPromise = new Promise((resolve) => {
      socketC.on("party:init-state", (data) => {
        resolve(data);
      });
    });

    socketC.emit("party:join", { partyId });
    const initStateC = await initStateCPromise;

    assert.ok(initStateC.raisedHands.includes(accountB._id.toString()), "Late joiner must receive Account B in raisedHands");
    console.log("   ✅ Late joiner (Account C) received active hand-raise state in init-state.\n");

    // 6. Real-Time Chat & Playback Sync
    console.log("👉 [6/7] Testing Real-Time Chat Delivery & Play/Pause Synchronization...");
    
    // Chat message from Account B to room
    const chatPromiseA = new Promise((resolve) => {
      socketA.on("party:chat", (msg) => {
        resolve(msg);
      });
    });

    socketB.emit("party:chat", {
      partyId,
      message: "Hey Alice, video stream looks sharp!",
    });

    const receivedChat = await chatPromiseA;
    assert.strictEqual(receivedChat.message, "Hey Alice, video stream looks sharp!");
    assert.strictEqual(receivedChat.senderName, accountB.name);
    console.log("   ✅ Chat message delivered instantly without scrolling.");

    // Playback Sync: Play at 33.5s
    const playPromiseB = new Promise((resolve) => {
      socketB.on("party:play", (data) => resolve(data));
    });

    socketA.emit("party:play", { partyId, currentTime: 33.5 });
    const playData = await playPromiseB;
    assert.strictEqual(playData.currentTime, 33.5);
    console.log("   ✅ Video Playback Sync (Play @ 33.5s) verified.");

    // Playback Sync: Non-host Account B attempt rejected by host-only control rule
    const nonHostErrorPromise = new Promise((resolve) => {
      socketB.once("party:error", (err) => resolve(err));
    });
    socketB.emit("party:pause", { partyId, currentTime: 51.0 });
    const nonHostErr = await nonHostErrorPromise;
    assert.strictEqual(nonHostErr.message, "Only the host can control playback synchronization.");
    console.log("   ✅ Security verified: Non-host pause attempt rejected with party:error.");

    // Playback Sync: Host Account A pauses at 51.0s
    const pausePromiseB = new Promise((resolve) => {
      socketB.once("party:pause", (data) => resolve(data));
    });
    socketA.emit("party:pause", { partyId, currentTime: 51.0 });
    const pauseData = await pausePromiseB;
    assert.strictEqual(pauseData.currentTime, 51.0);
    console.log("   ✅ Video Playback Sync (Host Pause @ 51.0s) verified.\n");

    // 7. Participant Disconnect & Automatic Hand Clearing
    console.log("👉 [7/7] Testing Participant Disconnect & Hand State Cleanup...");

    const handLoweredOnDisconnectPromise = new Promise((resolve) => {
      socketA.on("party:hand-lowered", (data) => resolve(data));
    });

    const participantLeftPromise = new Promise((resolve) => {
      socketA.on("party:participant-left", (data) => resolve(data));
    });

    // Account B disconnects
    socketB.disconnect();

    const [leftNotification, loweredNotification] = await Promise.all([
      participantLeftPromise,
      handLoweredOnDisconnectPromise,
    ]);

    assert.strictEqual(leftNotification.userId.toString(), accountB._id.toString());
    assert.strictEqual(loweredNotification.userId.toString(), accountB._id.toString());
    console.log("   ✅ Account B disconnect automatically emitted party:hand-lowered and party:participant-left.");

    // Verify DB update
    const finalPartyDoc = await WatchParty.findOne({ partyId });
    const pBFinal = finalPartyDoc.participants.find(p => p.user.toString() === accountB._id.toString());
    assert.strictEqual(pBFinal.isOnline, false);
    assert.strictEqual(pBFinal.handRaised, false);
    console.log("   ✅ MongoDB updated: Account B isOnline=false and handRaised=false.");

    console.log("\n==================================================================");
    console.log("   🎉 ALL 7 MULTI-PARTICIPANT & RAISE HAND TESTS PASSED (100%)!   ");
    console.log("==================================================================\n");

  } finally {
    if (socketA) socketA.disconnect();
    if (socketB) socketB.disconnect();
    if (socketC) socketC.disconnect();
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await closeDB();
    if (mongod) {
      await mongod.stop();
    }
  }
}

runWatchPartyUIAndHandRaiseTests().catch((err) => {
  console.error("❌ Test failed:", err);
  process.exit(1);
});
