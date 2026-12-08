import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import assert from "assert";
import fs from "fs";
import path from "path";
import os from "os";
import { Readable } from "stream";

process.env.NODE_ENV = "test";
const tempUploadDir = path.join(os.tmpdir(), `yourtube_uploads_guard_${Date.now()}`);
fs.mkdirSync(tempUploadDir, { recursive: true });
process.env.UPLOAD_DIR = tempUploadDir;

const { app } = await import("../index.js");
const { connectDB, closeDB } = await import("../config/db.js");
const { default: User } = await import("../Modals/Auth.js");
const { default: Video } = await import("../Modals/video.js");
const { setR2ClientForTesting } = await import("../services/storageService.js");

async function runUploadsDeletionGuardTests() {
  console.log("==================================================================");
  console.log("   /uploads DELETION-STATUS GUARD & SECURITY TEST SUITE           ");
  console.log("==================================================================\n");

  let mongod;

  try {
    // ------------------------------------------------------------------
    // 1. DB-less test fixture preservation & static protections
    // ------------------------------------------------------------------
    console.log("👉 [1/7] Testing DB-less fixture preservation, Sec-Fetch-Dest 403, and malformed URL 400...");
    const dblessFile = "dbless-fixture.mp4";
    fs.writeFileSync(path.join(tempUploadDir, dblessFile), Buffer.from("dbless-video-bytes"));

    const resDbLess = await request(app).get(`/uploads/${dblessFile}`);
    assert.strictEqual(resDbLess.status, 200, "DB-less static fixture must remain accessible in test mode");

    const resDocNav = await request(app)
      .get(`/uploads/${dblessFile}`)
      .set("Sec-Fetch-Dest", "document");
    assert.strictEqual(resDocNav.status, 403, "Sec-Fetch-Dest: document navigation must remain blocked with 403");

    const resBadEncoding = await request(app).get("/uploads/%E0%A4%A.mp4");
    assert.strictEqual(resBadEncoding.status, 400, "Malformed URL encoding must return 400 cleanly");
    console.log("   ✅ DB-less fixture served, Sec-Fetch-Dest 403 preserved, malformed URI rejected.");

    // Initialize MongoDB
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    await connectDB(uri);

    const owner = await User.create({
      email: "uploads-owner@example.com",
      name: "Uploads Owner",
      channelname: "Uploads Channel",
    });

    // ------------------------------------------------------------------
    // 2. Active video on local disk remains accessible
    // ------------------------------------------------------------------
    console.log("👉 [2/7] Testing active local video accessibility...");
    const activeLocalFile = "active local video.mp4";
    fs.writeFileSync(path.join(tempUploadDir, activeLocalFile), Buffer.from("active-local-video-content"));

    await Video.create({
      videotitle: "Active Local Video",
      filename: activeLocalFile,
      filepath: `uploads/${activeLocalFile}`,
      storageType: "local",
      storageKey: `uploads/${activeLocalFile}`,
      filetype: "video/mp4",
      filesize: "1MB",
      videochanel: "Uploads Channel",
      uploader: owner._id,
      status: "active",
    });

    const resActiveLocal = await request(app).get(`/uploads/${encodeURIComponent(activeLocalFile)}`);
    assert.strictEqual(resActiveLocal.status, 200, "Active local video must remain accessible");
    console.log("   ✅ Active local video served (200) including URL-encoded filename.");

    // ------------------------------------------------------------------
    // 3. Legacy video WITHOUT status field remains accessible
    // ------------------------------------------------------------------
    console.log("👉 [3/7] Testing legacy video without status field...");
    const legacyFile = "legacy-no-status.mp4";
    fs.writeFileSync(path.join(tempUploadDir, legacyFile), Buffer.from("legacy-video-content"));

    await Video.collection.insertOne({
      videotitle: "Legacy Video Without Status",
      filename: legacyFile,
      filepath: `uploads/${legacyFile}`,
      filetype: "video/mp4",
      filesize: "1MB",
      videochanel: "Uploads Channel",
      uploader: owner._id,
      storageType: "local",
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const resLegacy = await request(app).get(`/uploads/${legacyFile}`);
    assert.strictEqual(resLegacy.status, 200, "Legacy video without status field must remain accessible");
    console.log("   ✅ Legacy video without status field served cleanly (200).");

    // ------------------------------------------------------------------
    // 4. Local file belonging ONLY to deleting video returns 404
    // ------------------------------------------------------------------
    console.log("👉 [4/7] Testing deleting local video returns 404 despite file existing on disk...");
    const deletingLocalFile = "deleting-local.mp4";
    fs.writeFileSync(path.join(tempUploadDir, deletingLocalFile), Buffer.from("should-not-be-served"));

    await Video.create({
      videotitle: "Deleting Local Video",
      filename: deletingLocalFile,
      filepath: `uploads/${deletingLocalFile}`,
      storageType: "local",
      storageKey: `uploads/${deletingLocalFile}`,
      filetype: "video/mp4",
      filesize: "1MB",
      videochanel: "Uploads Channel",
      uploader: owner._id,
      status: "deleting",
      deletingAt: new Date(),
    });

    const resDeletingLocal = await request(app).get(`/uploads/${deletingLocalFile}`);
    assert.strictEqual(resDeletingLocal.status, 404, "Deleting local video must return 404");
    console.log("   ✅ Local file with status='deleting' blocked with 404.");

    // ------------------------------------------------------------------
    // 5. R2 object belonging ONLY to deleting video returns 404
    // ------------------------------------------------------------------
    console.log("👉 [5/7] Testing deleting R2 video returns 404 before R2 fallback...");
    process.env.STORAGE_DRIVER = "r2";
    process.env.R2_BUCKET_NAME = "test-bucket";
    process.env.R2_ACCOUNT_ID = "test-acct";
    process.env.R2_ACCESS_KEY_ID = "test-key";
    process.env.R2_SECRET_ACCESS_KEY = "test-secret";

    let r2GetCallsForDeleting = 0;
    setR2ClientForTesting({
      send: async () => {
        r2GetCallsForDeleting += 1;
        return {
          ContentLength: 10,
          ContentType: "video/mp4",
          Body: Readable.from(Buffer.from("0123456789")),
        };
      },
    });

    const deletingR2File = "deleting-r2.mp4";
    await Video.create({
      videotitle: "Deleting R2 Video",
      filename: deletingR2File,
      filepath: `r2://videos/${deletingR2File}`,
      storageType: "r2",
      storageKey: `videos/${deletingR2File}`,
      filetype: "video/mp4",
      filesize: "1MB",
      videochanel: "Uploads Channel",
      uploader: owner._id,
      status: "deleting",
      deletingAt: new Date(),
    });

    const resDeletingR2 = await request(app).get(`/uploads/${deletingR2File}`);
    assert.strictEqual(resDeletingR2.status, 404, "Deleting R2 video must return 404");
    assert.strictEqual(r2GetCallsForDeleting, 0, "R2 fallback must NOT be called for deleting video");
    console.log("   ✅ R2 object with status='deleting' blocked with 404 without hitting R2.");

    // ------------------------------------------------------------------
    // 6. Shared-storage precedence: active sibling keeps file/R2 accessible
    // ------------------------------------------------------------------
    console.log("👉 [6/7] Testing shared-storage precedence when an active video shares the object...");
    const sharedLocalFile = "shared-uploads-local.mp4";
    fs.writeFileSync(path.join(tempUploadDir, sharedLocalFile), Buffer.from("shared-local-bytes"));

    await Video.create({
      videotitle: "Shared Deleting Local",
      filename: sharedLocalFile,
      filepath: `uploads/${sharedLocalFile}`,
      storageType: "local",
      filetype: "video/mp4",
      filesize: "1MB",
      videochanel: "Uploads Channel",
      uploader: owner._id,
      status: "deleting",
    });
    await Video.create({
      videotitle: "Shared Active Local",
      filename: sharedLocalFile,
      filepath: `uploads/${sharedLocalFile}`,
      storageType: "local",
      filetype: "video/mp4",
      filesize: "1MB",
      videochanel: "Uploads Channel",
      uploader: owner._id,
      status: "active",
    });

    const resSharedLocal = await request(app).get(`/uploads/${sharedLocalFile}`);
    assert.strictEqual(resSharedLocal.status, 200, "Shared local file with an active sibling must remain 200");

    const sharedR2File = "shared-uploads-r2.mp4";
    await Video.create({
      videotitle: "Shared Deleting R2",
      filename: sharedR2File,
      filepath: `r2://videos/${sharedR2File}`,
      storageType: "r2",
      storageKey: `videos/${sharedR2File}`,
      filetype: "video/mp4",
      filesize: "1MB",
      videochanel: "Uploads Channel",
      uploader: owner._id,
      status: "deleting",
    });
    await Video.create({
      videotitle: "Shared Active R2",
      filename: sharedR2File,
      filepath: `r2://videos/${sharedR2File}`,
      storageType: "r2",
      storageKey: `videos/${sharedR2File}`,
      filetype: "video/mp4",
      filesize: "1MB",
      videochanel: "Uploads Channel",
      uploader: owner._id,
      status: "active",
    });

    const resSharedR2 = await request(app).get(`/uploads/${sharedR2File}`);
    assert.strictEqual(resSharedR2.status, 200, "Shared R2 object with an active sibling must remain 200");
    console.log("   ✅ Shared local and R2 media remained accessible via active sibling precedence.");

    // ------------------------------------------------------------------
    // 7. Initialized database disconnected -> fails closed with 503
    // ------------------------------------------------------------------
    console.log("👉 [7/7] Testing initialized database disconnected fails closed with 503...");
    await closeDB();

    const resDbDown = await request(app).get(`/uploads/${deletingLocalFile}`);
    assert.strictEqual(
      resDbDown.status,
      503,
      "When initialized DB is disconnected, /uploads must return 503 instead of bypassing deletion protection"
    );
    console.log("   ✅ Disconnected DB returned 503 fail-closed response.");

    console.log("\n==================================================================");
    console.log("   🎉 ALL /uploads DELETION-STATUS GUARD TESTS PASSED!             ");
    console.log("==================================================================\n");
  } catch (err) {
    console.error("\n❌ /uploads GUARD TEST SUITE FAILED:", err);
    process.exitCode = 1;
  } finally {
    setR2ClientForTesting(null);
    delete process.env.STORAGE_DRIVER;
    delete process.env.R2_BUCKET_NAME;
    delete process.env.R2_ACCOUNT_ID;
    delete process.env.R2_ACCESS_KEY_ID;
    delete process.env.R2_SECRET_ACCESS_KEY;
    delete process.env.UPLOAD_DIR;
    await closeDB();
    if (mongod) {
      await mongod.stop();
    }
    fs.rmSync(tempUploadDir, { recursive: true, force: true });
    process.exit(process.exitCode || 0);
  }
}

runUploadsDeletionGuardTests();
