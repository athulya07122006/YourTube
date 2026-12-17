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
import { TEST_DEVICE_ID, trustDeviceForUser, requestWithDevice } from "./fixtures/trustedDeviceFixture.js";

const trustedReq = (a) => requestWithDevice(a, TEST_DEVICE_ID);

async function runWatchPartyTests() {
  console.log("==================================================");
  console.log("     YOURTUBE REAL-TIME WATCH PARTY TEST SUITE    ");
  console.log("==================================================\n");

  let mongod;
  let server;
  let ioServer;
  let serverPort;
  let hostUser;
  let participantUser;
  let outsiderUser;
  let testVideoDoc;
  let createdParty;

  try {
    // 1. Setup In-Memory MongoDB & Server
    console.log("👉 [1/8] Setting up In-Memory MongoDB, Fixtures & Socket Server...");
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.DB_URL = uri;
    await connectDB(uri);

    hostUser = await User.create({
      email: "host.party@example.com",
      name: "Party Host",
      channelname: "Host Channel",
    });

    participantUser = await User.create({
      email: "friend.party@example.com",
      name: "Party Friend",
      channelname: "Friend Channel",
    });

    outsiderUser = await User.create({
      email: "outsider@example.com",
      name: "Outsider User",
      channelname: "Outsider Channel",
    });

    await trustDeviceForUser(hostUser._id);
    await trustDeviceForUser(participantUser._id);
    await trustDeviceForUser(outsiderUser._id);

    testVideoDoc = await video.create({
      videotitle: "Super Synchronized Nature Video",
      filename: "test_nature_video.mp4",
      filetype: "video/mp4",
      filepath: "uploads/2026-11-25T12-00-00.000Z-nature.mp4",
      filesize: "15.5MB",
      videochanel: "Nature Channel",
      uploader: hostUser._id,
      Like: 10,
      views: 100,
    });

    // Start HTTP and Socket.IO server on random port
    server = http.createServer(app);
    ioServer = initSocketServer(server);
    await new Promise((resolve) => {
      server.listen(0, () => {
        serverPort = server.address().port;
        resolve();
      });
    });

    console.log(`   ✅ In-Memory MongoDB & Socket Server running on port ${serverPort}.\n`);

    // 2. Test Party Creation
    console.log("👉 [2/8] Testing Watch Party Creation & Authorization...");

    // 2a. Unauthenticated creation rejected
    const unauthRes = await trustedReq(app)
      .post("/watch-party/create")
      .send({ videoId: testVideoDoc._id });
    assert.strictEqual(unauthRes.status, 401, "Unauthenticated create returns 401");

    // 2b. Missing / invalid videoId rejected
    const badVideoRes = await trustedReq(app)
      .post("/watch-party/create")
      .set("Authorization", `Bearer test-token-${hostUser.email}`)
      .send({ videoId: "invalid_id_format" });
    assert.strictEqual(badVideoRes.status, 400, "Invalid video ID returns 400");

    // 2c. Successful creation
    const createRes = await trustedReq(app)
      .post("/watch-party/create")
      .set("Authorization", `Bearer test-token-${hostUser.email}`)
      .send({
        videoId: testVideoDoc._id,
        title: "Nature Movie Night",
      });

    assert.strictEqual(createRes.status, 201, "Party creation returns 201");
    assert.strictEqual(createRes.body.success, true);
    createdParty = createRes.body.party;
    assert.ok(createdParty.partyId.startsWith("wp_"), "partyId starts with wp_");
    assert.strictEqual(createdParty.inviteCode.length, 6, "Invite code is 6 characters");
    assert.strictEqual(createdParty.host._id.toString(), hostUser._id.toString());
    assert.strictEqual(createdParty.participants.length, 1);
    assert.strictEqual(createdParty.participants[0].role, "host");
    console.log(`   ✅ Party created: ID=${createdParty.partyId}, Code=${createdParty.inviteCode}`);

    // 3. Test Party Joining
    console.log("\n👉 [3/8] Testing Party Joining via Invite Code & Party ID...");

    // 3a. Invalid code returns 404
    const badCodeRes = await trustedReq(app)
      .post("/watch-party/join")
      .set("Authorization", `Bearer test-token-${participantUser.email}`)
      .send({ inviteCode: "NONEXISTENT" });
    assert.strictEqual(badCodeRes.status, 404, "Invalid invite code returns 404");

    // 3b. Valid join via invite code
    const joinCodeRes = await trustedReq(app)
      .post("/watch-party/join")
      .set("Authorization", `Bearer test-token-${participantUser.email}`)
      .send({ inviteCode: createdParty.inviteCode });
    assert.strictEqual(joinCodeRes.status, 200, "Valid join code returns 200");
    assert.strictEqual(joinCodeRes.body.party.participants.length, 2);

    // 3c. Valid join via partyId (idempotent for already joined user)
    const joinIdRes = await trustedReq(app)
      .post("/watch-party/join")
      .set("Authorization", `Bearer test-token-${participantUser.email}`)
      .send({ partyId: createdParty.partyId });
    assert.strictEqual(joinIdRes.status, 200);
    assert.strictEqual(joinIdRes.body.party.participants.length, 2, "Does not create duplicate participant entries");
    console.log("   ✅ Party joining verified with participant registry and idempotency.");

    // 4. Test Party State Retrieval & Message History
    console.log("\n👉 [4/8] Testing State Retrieval & Chat Endpoints...");

    const getRes = await trustedReq(app)
      .get(`/watch-party/${createdParty.partyId}`)
      .set("Authorization", `Bearer test-token-${participantUser.email}`);
    assert.strictEqual(getRes.status, 200);
    assert.strictEqual(getRes.body.party.title, "Nature Movie Night");

    const messagesRes = await trustedReq(app)
      .get(`/watch-party/${createdParty.partyId}/messages`)
      .set("Authorization", `Bearer test-token-${participantUser.email}`);
    assert.strictEqual(messagesRes.status, 200);
    assert.ok(Array.isArray(messagesRes.body.messages));
    assert.ok(messagesRes.body.messages.length >= 2, "Contains initial system join messages");
    console.log("   ✅ State and message history endpoints verified.");

    // 5. Test Host Moderation Controls (Kick Participant & End Party)
    console.log("\n👉 [5/8] Testing Host Moderation Permissions...");

    // 5a. Non-host cannot remove participant (403)
    const nonHostKick = await trustedReq(app)
      .post(`/watch-party/${createdParty.partyId}/remove-participant`)
      .set("Authorization", `Bearer test-token-${participantUser.email}`)
      .send({ targetUserId: hostUser._id });
    assert.strictEqual(nonHostKick.status, 403, "Non-host kick rejected with 403");

    // 5b. Host cannot remove self (400)
    const hostKickSelf = await trustedReq(app)
      .post(`/watch-party/${createdParty.partyId}/remove-participant`)
      .set("Authorization", `Bearer test-token-${hostUser.email}`)
      .send({ targetUserId: hostUser._id });
    assert.strictEqual(hostKickSelf.status, 400, "Host removing self rejected with 400");

    // 5c. Host can remove participant (200)
    const hostKickUser = await trustedReq(app)
      .post(`/watch-party/${createdParty.partyId}/remove-participant`)
      .set("Authorization", `Bearer test-token-${hostUser.email}`)
      .send({ targetUserId: participantUser._id });
    assert.strictEqual(hostKickUser.status, 200, "Host remove participant succeeds with 200");

    // Re-join participant for subsequent socket tests
    await trustedReq(app)
      .post("/watch-party/join")
      .set("Authorization", `Bearer test-token-${participantUser.email}`)
      .send({ partyId: createdParty.partyId });

    // 5d. Non-host cannot end party (403)
    const nonHostEnd = await trustedReq(app)
      .post(`/watch-party/${createdParty.partyId}/end`)
      .set("Authorization", `Bearer test-token-${participantUser.email}`);
    assert.strictEqual(nonHostEnd.status, 403, "Non-host end party rejected with 403");
    console.log("   ✅ Host moderation and permission boundaries strictly enforced.");

    // 6. Test Socket.IO Real-Time Video Playback Synchronization
    console.log("\n👉 [6/8] Testing Socket.IO Real-Time Playback Synchronization (Play/Pause/Seek)...");

    const hostSocket = ClientIO(`http://localhost:${serverPort}`, {
      auth: { token: `test-token-${hostUser.email}`, deviceId: TEST_DEVICE_ID },
      transports: ["websocket"],
    });

    const friendSocket = ClientIO(`http://localhost:${serverPort}`, {
      auth: { token: `test-token-${participantUser.email}`, deviceId: TEST_DEVICE_ID },
      transports: ["websocket"],
    });

    await new Promise((resolve) => {
      let connectedCount = 0;
      const onConnect = () => {
        connectedCount++;
        if (connectedCount === 2) resolve();
      };
      hostSocket.on("connect", onConnect);
      friendSocket.on("connect", onConnect);
    });

    // Join room
    await new Promise((resolve) => {
      hostSocket.emit("party:join", { partyId: createdParty.partyId }, () => {
        friendSocket.emit("party:join", { partyId: createdParty.partyId }, () => {
          resolve();
        });
      });
    });

    // Test Play event sync
    const playPromise = new Promise((resolve) => {
      friendSocket.once("party:play", (data) => {
        assert.strictEqual(data.currentTime, 45, "Friend receives play at 45s");
        resolve();
      });
    });
    hostSocket.emit("party:play", { partyId: createdParty.partyId, currentTime: 45 });
    await playPromise;

    // Test Seek event sync
    const seekPromise = new Promise((resolve) => {
      friendSocket.once("party:seek", (data) => {
        assert.strictEqual(data.currentTime, 120, "Friend receives seek to 120s");
        resolve();
      });
    });
    hostSocket.emit("party:seek", { partyId: createdParty.partyId, currentTime: 120 });
    await seekPromise;

    // Test Pause event sync
    const pausePromise = new Promise((resolve) => {
      friendSocket.once("party:pause", (data) => {
        assert.strictEqual(data.currentTime, 120, "Friend receives pause at 120s");
        resolve();
      });
    });
    hostSocket.emit("party:pause", { partyId: createdParty.partyId, currentTime: 120 });
    await pausePromise;

    // Verify DB playback state was updated
    const updatedParty = await WatchParty.findOne({ partyId: createdParty.partyId });
    assert.strictEqual(updatedParty.playbackState.isPlaying, false);
    assert.strictEqual(updatedParty.playbackState.currentTime, 120);
    console.log("   ✅ Real-time play, seek, and pause synchronization verified across sockets.");

    // 7. Test WebRTC Mesh Signaling (Offer, Answer, ICE Candidate)
    console.log("\n👉 [7/8] Testing WebRTC Mesh Signaling (Offer, Answer, ICE Candidate)...");

    // 7a. Offer
    const offerPromise = new Promise((resolve) => {
      friendSocket.once("webrtc:offer", (data) => {
        assert.strictEqual(data.offer.sdp, "mock-offer-sdp");
        assert.strictEqual(data.senderSocketId, hostSocket.id);
        resolve();
      });
    });
    hostSocket.emit("webrtc:offer", {
      targetSocketId: friendSocket.id,
      offer: { type: "offer", sdp: "mock-offer-sdp" },
    });
    await offerPromise;

    // 7b. Answer
    const answerPromise = new Promise((resolve) => {
      hostSocket.once("webrtc:answer", (data) => {
        assert.strictEqual(data.answer.sdp, "mock-answer-sdp");
        assert.strictEqual(data.senderSocketId, friendSocket.id);
        resolve();
      });
    });
    friendSocket.emit("webrtc:answer", {
      targetSocketId: hostSocket.id,
      answer: { type: "answer", sdp: "mock-answer-sdp" },
    });
    await answerPromise;

    // 7c. ICE Candidate
    const candidatePromise = new Promise((resolve) => {
      friendSocket.once("webrtc:ice-candidate", (data) => {
        assert.strictEqual(data.candidate.candidate, "mock-candidate-string");
        resolve();
      });
    });
    hostSocket.emit("webrtc:ice-candidate", {
      targetSocketId: friendSocket.id,
      candidate: { candidate: "mock-candidate-string", sdpMLineIndex: 0 },
    });
    await candidatePromise;
    console.log("   ✅ WebRTC signaling (offer, answer, ICE candidate) verified between peers.");

    // 8. Test Real-time Chat & Session Termination via Socket
    console.log("\n👉 [8/8] Testing Real-Time Chat, Screen Sharing & Session End...");

    // 8a. Chat message broadcast and persistence
    const chatPromise = new Promise((resolve) => {
      friendSocket.once("party:chat", (msg) => {
        assert.strictEqual(msg.message, "Watching this live together!");
        assert.strictEqual(msg.senderName, "Party Host");
        resolve();
      });
    });
    hostSocket.emit("party:chat", {
      partyId: createdParty.partyId,
      message: "Watching this live together!",
    });
    await chatPromise;

    // Verify chat persisted in MongoDB
    const savedMsg = await WatchPartyMessage.findOne({
      partyId: createdParty.partyId,
      message: "Watching this live together!",
    });
    assert.ok(savedMsg, "Chat message successfully stored in MongoDB");

    // 8b. Screen sharing broadcast
    const screenPromise = new Promise((resolve) => {
      friendSocket.once("party:screen-share-started", (data) => {
        assert.strictEqual(data.userId.toString(), hostUser._id.toString());
        resolve();
      });
    });
    hostSocket.emit("party:screen-share-start", { partyId: createdParty.partyId });
    await screenPromise;

    // 8c. End party via Host
    const endPartyPromise = new Promise((resolve) => {
      friendSocket.once("party:ended", (data) => {
        assert.ok(data.message.includes("ended"));
        resolve();
      });
    });
    hostSocket.emit("party:end", { partyId: createdParty.partyId });
    await endPartyPromise;

    const endedPartyDoc = await WatchParty.findOne({ partyId: createdParty.partyId });
    assert.strictEqual(endedPartyDoc.status, "ended");
    assert.ok(endedPartyDoc.endedAt, "endedAt timestamp recorded");

    // Cleanup sockets and server
    hostSocket.disconnect();
    friendSocket.disconnect();
    server.close();

    console.log("   ✅ Real-time chat, screen sharing, and graceful session termination verified.");

    console.log("\n==================================================");
    console.log("🎉 ALL REAL-TIME WATCH PARTY TESTS PASSED 100%!  ");
    console.log("==================================================");
  } catch (err) {
    console.error("❌ Watch Party Test Suite Failed:", err);
    if (server) server.close();
    process.exit(1);
  } finally {
    if (mongod) {
      await closeDB();
      await mongod.stop();
    }
  }
}

runWatchPartyTests();
