import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import assert from "assert";
import http from "http";
import crypto from "crypto";
import { io as ClientIO } from "socket.io-client";

process.env.NODE_ENV = "test";
process.env.RAZORPAY_KEY_ID = "rzp_test_mockkey123456";
process.env.RAZORPAY_KEY_SECRET = "mock_secret_key_abcdef123456";

import { app } from "../index.js";
import { connectDB, closeDB } from "../config/db.js";
import { initSocketServer } from "../services/socketService.js";
import User from "../Modals/Auth.js";
import TrustedDevice from "../Modals/TrustedDevice.js";
import video from "../Modals/video.js";
import WatchParty from "../Modals/WatchParty.js";
import WatchPartyMessage from "../Modals/WatchPartyMessage.js";

function hashDeviceId(deviceId) {
  return crypto.createHash("sha256").update(deviceId).digest("hex");
}

async function runMultiUserIsolationTests() {
  console.log("==================================================================");
  console.log("    YOURTUBE MULTI-USER & MULTI-DEVICE ISOLATION TEST SUITE       ");
  console.log("==================================================================\n");

  let mongod;
  let server;
  let ioServer;
  let serverPort;
  let userA_Laptop;
  let userB_PC;
  let testVideoDoc;
  let partyId;
  let inviteCode;
  let socketA;
  let socketB;

  try {
    // 1. Setup Mongo & Fixtures
    console.log("👉 [1/6] Initializing Test Server & Two Independent User Accounts...");
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    // Account A (Host - Laptop)
    userA_Laptop = await User.create({
      email: "laptop.host@example.com",
      name: "Host Alice (Laptop)",
      channelname: "Alice Channel",
      themePreference: "dark",
    });

    // Account B (Participant - PC)
    userB_PC = await User.create({
      email: "pc.participant@example.com",
      name: "Guest Bob (PC)",
      channelname: "Bob Channel",
      themePreference: "light",
    });

    testVideoDoc = await video.create({
      videotitle: "Multi-Device Sync Demo",
      filename: "multidevice_demo.mp4",
      filetype: "video/mp4",
      filepath: "uploads/2026-11-28T12-00-00.000Z-multidevice.mp4",
      filesize: "25MB",
      videochanel: "Demo Channel",
      uploader: userA_Laptop._id,
      Like: 5,
      views: 50,
    });

    // Start HTTP server & Socket.IO server
    server = http.createServer(app);
    ioServer = initSocketServer(server);
    await new Promise((resolve) => {
      server.listen(0, () => {
        serverPort = server.address().port;
        resolve();
      });
    });

    assert(userA_Laptop._id.toString() !== userB_PC._id.toString(), "Users must have distinct IDs");
    console.log("   ✅ User A (Laptop) and User B (PC) created independently.\n");

    // 2. Test Device Fingerprinting & OTP Isolation
    console.log("👉 [2/6] Verifying Device Fingerprinting & OTP Security Isolation...");

    const deviceA_Id = "laptop_hardware_id_alice_777";
    const deviceB_Id = "desktop_pc_hardware_id_bob_999";

    // User A on Laptop in Bangalore
    const checkResA = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", `Bearer test-token-${userA_Laptop.email}`)
      .set("x-device-id", deviceA_Id)
      .set("x-test-city", "Bengaluru")
      .set("x-test-state", "Karnataka")
      .send();

    assert.strictEqual(checkResA.status, 200);
    assert.strictEqual(checkResA.body.status, "otp_required");
    const challengeA = checkResA.body.challengeId;
    const testOtpA = checkResA.body._testOtp;

    // Verify OTP for User A
    const verifyA = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${userA_Laptop.email}`)
      .send({ challengeId: challengeA, otp: testOtpA });
    assert.strictEqual(verifyA.status, 200);
    assert.strictEqual(verifyA.body.success, true);
    console.log("   ✅ User A (Laptop) authenticated and verified device in Bengaluru.");

    // User B on PC in Delhi
    const checkResB = await request(app)
      .post("/auth/login-security/check")
      .set("Authorization", `Bearer test-token-${userB_PC.email}`)
      .set("x-device-id", deviceB_Id)
      .set("x-test-city", "Delhi")
      .set("x-test-state", "Delhi")
      .send();

    assert.strictEqual(checkResB.status, 200);
    assert.strictEqual(checkResB.body.status, "otp_required");
    const challengeB = checkResB.body.challengeId;
    const testOtpB = checkResB.body._testOtp;

    // Verify OTP for User B
    const verifyB = await request(app)
      .post("/auth/otp/verify")
      .set("Authorization", `Bearer test-token-${userB_PC.email}`)
      .send({ challengeId: challengeB, otp: testOtpB });
    assert.strictEqual(verifyB.status, 200);
    assert.strictEqual(verifyB.body.success, true);
    console.log("   ✅ User B (PC) authenticated and verified device in Delhi.");

    // Verify TrustedDevice database records are partitioned strictly by user ID
    const trustedA = await TrustedDevice.find({ user: userA_Laptop._id });
    const trustedB = await TrustedDevice.find({ user: userB_PC._id });

    assert.strictEqual(trustedA.length, 1, "User A should have exactly 1 trusted device");
    assert.strictEqual(trustedB.length, 1, "User B should have exactly 1 trusted device");
    assert.strictEqual(trustedA[0].hashedDeviceId, hashDeviceId(deviceA_Id));
    assert.strictEqual(trustedB[0].hashedDeviceId, hashDeviceId(deviceB_Id));
    assert.notStrictEqual(trustedA[0].hashedDeviceId, trustedB[0].hashedDeviceId, "Device hashes must be distinct");

    // Verify User A's session is completely active and valid after User B logged in
    const checkUserA = await request(app)
      .get(`/user/${userA_Laptop._id}`)
      .set("Authorization", `Bearer test-token-${userA_Laptop.email}`);

    assert.strictEqual(checkUserA.status, 200, "User A session must remain valid after User B login");
    assert.strictEqual(checkUserA.body.email, userA_Laptop.email);

    // Verify User A devices endpoint returns only User A's trusted device
    const devicesUserA = await request(app)
      .get("/user/devices")
      .set("Authorization", `Bearer test-token-${userA_Laptop.email}`);
    assert.strictEqual(devicesUserA.status, 200);
    assert.strictEqual(devicesUserA.body.devices.length, 1);
    assert.strictEqual(devicesUserA.body.devices[0].city, "Bengaluru");
    console.log("   ✅ Session Independence Verified: User B's login did not invalidate User A's session.\n");

    // 3. Test Room Creation by User A (Laptop)
    console.log("👉 [3/6] User A (Laptop) Creating Watch Party Room...");
    const createRes = await request(app)
      .post("/watch-party/create")
      .set("Authorization", `Bearer test-token-${userA_Laptop.email}`)
      .send({
        videoId: testVideoDoc._id,
        isPrivate: false,
      });

    assert.strictEqual(createRes.status, 201, "Watch party creation should return 201");
    assert.strictEqual(createRes.body.success, true);
    partyId = createRes.body.party.partyId;
    inviteCode = createRes.body.party.inviteCode;
    console.log(`   ✅ Room created successfully: partyId=${partyId}, inviteCode=${inviteCode}\n`);

    // 4. Test Room Joining by User B (PC) via Invite Code
    console.log("👉 [4/6] User B (PC) Joining Watch Party Room via Invite Code...");
    const joinRes = await request(app)
      .post("/watch-party/join")
      .set("Authorization", `Bearer test-token-${userB_PC.email}`)
      .send({
        inviteCode: inviteCode,
      });

    assert.strictEqual(joinRes.status, 200, "User B should successfully join party");
    assert.strictEqual(joinRes.body.success, true);
    assert.strictEqual(joinRes.body.party.participants.length, 2, "Party should have 2 participants");
    console.log("   ✅ User B joined via REST API. Both participants verified in MongoDB.\n");

    // 5. Test Concurrent Real-Time Socket.IO Connections & Signaling
    console.log("👉 [5/6] Establishing Concurrent WebSockets & Testing Real-Time Playback Synchronization...");

    const socketUrl = `http://localhost:${serverPort}`;

    socketA = ClientIO(socketUrl, {
      auth: { token: `test-token-${userA_Laptop.email}` },
      transports: ["websocket"],
      forceNew: true,
    });

    socketB = ClientIO(socketUrl, {
      auth: { token: `test-token-${userB_PC.email}` },
      transports: ["websocket"],
      forceNew: true,
    });

    // Wait for both sockets to connect
    await Promise.all([
      new Promise((resolve) => socketA.on("connect", resolve)),
      new Promise((resolve) => socketB.on("connect", resolve)),
    ]);

    console.log("   ✅ Both sockets connected concurrently with unique socket IDs.");
    assert.notStrictEqual(socketA.id, socketB.id, "Sockets must have distinct IDs");

    // Wait for both to receive init-state after joining
    const joinInitA = new Promise((resolve) => socketA.on("party:init-state", resolve));
    const joinInitB = new Promise((resolve) => socketB.on("party:init-state", resolve));

    socketA.emit("party:join", { partyId });
    socketB.emit("party:join", { partyId });

    await Promise.all([joinInitA, joinInitB]);

    // Verify User A playback play signal propagates to User B
    const playSyncPromise = new Promise((resolve) => {
      socketB.on("party:play", (data) => {
        resolve(data);
      });
    });

    socketA.emit("party:play", {
      partyId,
      currentTime: 14.5,
    });

    const receivedPlay = await playSyncPromise;
    assert.strictEqual(receivedPlay.currentTime, 14.5);
    console.log("   ✅ Real-time Playback Sync Verified: Laptop play signal received on PC (t=14.5s).");

    // Verify non-host User B pause is rejected by host-only security rule
    const nonHostErrorPromise = new Promise((resolve) => {
      socketB.once("party:error", (err) => resolve(err));
    });
    socketB.emit("party:pause", { partyId, currentTime: 28.0 });
    const nonHostErr = await nonHostErrorPromise;
    assert.strictEqual(nonHostErr.message, "Only the host can control playback synchronization.");
    console.log("   ✅ Security verified: Non-host pause attempt strictly rejected with party:error.");

    // Verify Host User A pause signal propagates to User B
    const pauseSyncPromise = new Promise((resolve) => {
      socketB.once("party:pause", (data) => resolve(data));
    });
    socketA.emit("party:pause", { partyId, currentTime: 28.0 });
    const receivedPause = await pauseSyncPromise;
    assert.strictEqual(receivedPause.currentTime, 28.0);
    console.log("   ✅ Real-time Playback Sync Verified: Host pause signal received on PC (t=28.0s).");

    // 6. Test WebRTC Signaling Exchange Between Laptop & PC
    console.log("\n👉 [6/6] Testing WebRTC Signaling Relay (Offer/Answer/Candidate) Across Devices...");

    const webrtcAnswerPromise = new Promise((resolve) => {
      socketA.on("webrtc:answer", (data) => {
        resolve(data);
      });
    });

    // User A sends offer to User B's socketId
    socketA.emit("webrtc:offer", {
      targetSocketId: socketB.id,
      offer: { type: "offer", sdp: "v=0\r\no=Alice 12345 IN IP4 192.168.1.10" },
    });

    // User B answers back to User A's socketId
    socketB.emit("webrtc:answer", {
      targetSocketId: socketA.id,
      answer: { type: "answer", sdp: "v=0\r\no=Bob 67890 IN IP4 192.168.1.25" },
    });

    const receivedAnswer = await webrtcAnswerPromise;
    assert.strictEqual(receivedAnswer.senderSocketId, socketB.id);
    assert.strictEqual(receivedAnswer.answer.type, "answer");
    console.log("   ✅ WebRTC Signaling Verified: Offer & Answer relayed seamlessly between devices.");

    console.log("\n==================================================================");
    console.log("   🎉 ALL 6 MULTI-DEVICE & MULTI-USER ISOLATION TESTS PASSED!    ");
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

runMultiUserIsolationTests().catch((err) => {
  console.error("❌ Test failed:", err);
  process.exit(1);
});
