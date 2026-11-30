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

async function runIncognitoJoinVerification() {
  console.log("==================================================================");
  console.log("   WATCH PARTY SAME-LAPTOP (NORMAL + INCOGNITO) VERIFICATION     ");
  console.log("==================================================================\n");

  let mongod;
  let server;
  let ioServer;
  let serverPort;
  let accountA_Normal;
  let accountB_Incognito;
  let testVideoDoc;
  let partyId;
  let inviteCode;
  let socketA;
  let socketB;

  try {
    // 1. Setup in-memory MongoDB and two distinct user sessions
    console.log("👉 [1/5] Initializing Test Server & Two Distinct Browser Sessions (Normal & Incognito)...");
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    // Account A in Normal browser
    accountA_Normal = await User.create({
      email: "accountA.normal@example.com",
      name: "Account A (Normal Browser)",
      channelname: "Channel A",
    });

    // Account B in Incognito browser
    accountB_Incognito = await User.create({
      email: "accountB.incognito@example.com",
      name: "Account B (Incognito Browser)",
      channelname: "Channel B",
    });

    testVideoDoc = await video.create({
      videotitle: "4K Nature Walkthrough",
      filename: "nature_walk.mp4",
      filetype: "video/mp4",
      filepath: "uploads/2026-11-28T18-00-00.000Z-nature.mp4",
      filesize: "50MB",
      videochanel: "Nature Channel",
      uploader: accountA_Normal._id,
      Like: 12,
      views: 120,
    });

    server = http.createServer(app);
    ioServer = initSocketServer(server);
    await new Promise((resolve) => {
      server.listen(0, () => {
        serverPort = server.address().port;
        resolve();
      });
    });

    console.log("   ✅ Server listening on test port", serverPort);
    console.log("   ✅ Account A (Normal):", accountA_Normal.email);
    console.log("   ✅ Account B (Incognito):", accountB_Incognito.email, "\n");

    // 2. Account A creates a Watch Party room
    console.log("👉 [2/5] Account A (Normal Browser) Creates Watch Party Room...");
    const createRes = await request(app)
      .post("/watch-party/create")
      .set("Authorization", `Bearer test-token-${accountA_Normal.email}`)
      .send({
        videoId: testVideoDoc._id,
        title: "Same-Laptop Testing Session",
      });

    assert.strictEqual(createRes.status, 201, "Room creation must return 201");
    assert.strictEqual(createRes.body.success, true);
    partyId = createRes.body.party.partyId;
    inviteCode = createRes.body.party.inviteCode;
    console.log("   ✅ Room Created in MongoDB:");
    console.log(`      partyId:    ${partyId}`);
    console.log(`      inviteCode: ${inviteCode}\n`);

    // 3. Account B (Incognito) joins using the exact request payload previously failing
    console.log("👉 [3/5] Account B (Incognito Browser) Joins Using Room Code...");
    
    // Test 3a: User sends cleanCode in BOTH fields (the exact payload that triggered the 404 bug)
    console.log(`   * Attempting join with dual payload: { inviteCode: "${inviteCode}", partyId: "${inviteCode}" }...`);
    const joinResLegacy = await request(app)
      .post("/watch-party/join")
      .set("Authorization", `Bearer test-token-${accountB_Incognito.email}`)
      .send({
        inviteCode: inviteCode,
        partyId: inviteCode,
      });

    console.log(`     Response Status: ${joinResLegacy.status} ${joinResLegacy.status === 200 ? "OK" : "FAILED"}`);
    assert.strictEqual(joinResLegacy.status, 200, "Backend must resolve dual payload without 404");
    assert.strictEqual(joinResLegacy.body.success, true);
    assert.strictEqual(joinResLegacy.body.party.partyId, partyId);
    console.log("   ✅ Dual-field payload successfully matched inviteCode!");

    // Test 3b: User sends discriminated inviteCode
    console.log(`   * Attempting join with payload: { inviteCode: "${inviteCode}" }...`);
    const joinResCode = await request(app)
      .post("/watch-party/join")
      .set("Authorization", `Bearer test-token-${accountB_Incognito.email}`)
      .send({
        inviteCode: inviteCode,
      });

    assert.strictEqual(joinResCode.status, 200);
    assert.strictEqual(joinResCode.body.party.partyId, partyId);
    console.log("   ✅ Single inviteCode payload successfully resolved!");

    // Test 3c: User pastes full partyId (from URL)
    console.log(`   * Attempting join with partyId: { partyId: "${partyId}" }...`);
    const joinResId = await request(app)
      .post("/watch-party/join")
      .set("Authorization", `Bearer test-token-${accountB_Incognito.email}`)
      .send({
        partyId: partyId,
      });

    assert.strictEqual(joinResId.status, 200);
    assert.strictEqual(joinResId.body.party.partyId, partyId);
    console.log("   ✅ PartyId payload successfully resolved!\n");

    // 4. Verify participant list in database has both Account A and Account B
    console.log("👉 [4/5] Verifying MongoDB Participant Registry...");
    const partyInDb = await WatchParty.findOne({ partyId });
    assert.strictEqual(partyInDb.participants.length, 2);
    const hostParticipant = partyInDb.participants.find(p => p.role === "host");
    const guestParticipant = partyInDb.participants.find(p => p.role === "participant");

    assert.strictEqual(hostParticipant.user.toString(), accountA_Normal._id.toString());
    assert.strictEqual(guestParticipant.user.toString(), accountB_Incognito._id.toString());
    console.log("   ✅ Host Verified:       ", hostParticipant.name, `(${accountA_Normal.email})`);
    console.log("   ✅ Participant Verified:", guestParticipant.name, `(${accountB_Incognito.email})\n`);

    // 5. Connect both browser sessions over WebSockets and verify real-time sync
    console.log("👉 [5/5] Establishing Concurrent WebSockets (Normal + Incognito) & Testing Playback Sync...");
    const socketUrl = `http://localhost:${serverPort}`;

    socketA = ClientIO(socketUrl, {
      auth: { token: `test-token-${accountA_Normal.email}` },
      transports: ["websocket"],
      forceNew: true,
    });

    socketB = ClientIO(socketUrl, {
      auth: { token: `test-token-${accountB_Incognito.email}` },
      transports: ["websocket"],
      forceNew: true,
    });

    await Promise.all([
      new Promise((res) => socketA.on("connect", res)),
      new Promise((res) => socketB.on("connect", res)),
    ]);

    // Account A connects first and enters room
    socketA.emit("party:join", { partyId });

    // When Account B enters room, Account A should receive real-time notification
    const participantJoinedPromise = new Promise((resolve) => {
      socketA.on("party:participant-joined", (data) => {
        resolve(data);
      });
    });

    // Account B joins room
    socketB.emit("party:join", { partyId });

    const joinedNotification = await participantJoinedPromise;
    assert.strictEqual(joinedNotification.userId.toString(), accountB_Incognito._id.toString());
    console.log("   ✅ Real-time Participant Update: Account A received notification of Account B joining.");

    // Account A plays video at t=25.4s -> Account B receives real-time play event
    const playSyncPromise = new Promise((resolve) => {
      socketB.on("party:play", (data) => {
        resolve(data);
      });
    });

    socketA.emit("party:play", {
      partyId,
      currentTime: 25.4,
    });

    const receivedPlay = await playSyncPromise;
    assert.strictEqual(receivedPlay.currentTime, 25.4);
    console.log("   ✅ Real-time Play Sync: Account A play (t=25.4s) received by Account B in Incognito.");

    // Verify non-host Account B pause attempt is strictly rejected by host-only security rule
    const nonHostErrorPromise = new Promise((resolve) => {
      socketB.once("party:error", (err) => resolve(err));
    });
    socketB.emit("party:pause", { partyId, currentTime: 42.1 });
    const nonHostErr = await nonHostErrorPromise;
    assert.strictEqual(nonHostErr.message, "Only the host can control playback synchronization.");
    console.log("   ✅ Security verified: Incognito participant pause attempt strictly rejected with party:error.");

    // Verify Host Account A pause signal propagates to Account B in Incognito
    const pauseSyncPromise = new Promise((resolve) => {
      socketB.once("party:pause", (data) => resolve(data));
    });
    socketA.emit("party:pause", { partyId, currentTime: 42.1 });
    const receivedPause = await pauseSyncPromise;
    assert.strictEqual(receivedPause.currentTime, 42.1);
    console.log("   ✅ Real-time Pause Sync: Host pause signal received by Account B in Incognito (t=42.1s).");

    console.log("\n==================================================================");
    console.log("   🎉 ALL SAME-LAPTOP INCOGNITO JOIN & SYNC TESTS PASSED 100%!   ");
    console.log("==================================================================\n");

  } finally {
    if (socketA) socketA.disconnect();
    if (socketB) socketB.disconnect();
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await closeDB();
    if (mongod) {
      await mongod.stop();
    }
  }
}

runIncognitoJoinVerification().catch((err) => {
  console.error("❌ Test failed:", err);
  process.exit(1);
});
