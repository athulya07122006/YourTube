import fs from "fs";
import path from "path";
import { validateVideoSignature } from "../../filehelper/videoSignature.js";

const fixtureDir = path.resolve("test", "fixtures");
if (!fs.existsSync(fixtureDir)) {
  fs.mkdirSync(fixtureDir, { recursive: true });
}

// Minimal valid MP4 container
// ftyp box (32 bytes) + moov box (header) + mdat box (data)
function generateMinimalMp4() {
  // ftyp box: 32 bytes
  // size: 0x00000020 (32 bytes)
  // type: 'ftyp'
  // major_brand: 'isom'
  // minor_version: 0x00000200
  // compatible_brands: 'isom', 'iso2', 'avc1', 'mp41'
  const ftyp = Buffer.from(
    "000000206674797069736f6d0000020069736f6d69736f32617663316d703431",
    "hex"
  );

  // mdat box: 16 bytes
  // size: 0x00000010 (16 bytes)
  // type: 'mdat'
  // 8 bytes of dummy media payload
  const mdat = Buffer.from("000000106d6461740102030405060708", "hex");

  // moov box: 108 bytes
  // size: 0x0000006c (108 bytes)
  // type: 'moov'
  // mvhd box: 100 bytes
  // size: 0x00000064 (100 bytes)
  // type: 'mvhd'
  // version: 0, flags: 0, creation_time: 0, modification_time: 0, timescale: 1000, duration: 1000, rate: 1.0, volume: 1.0, matrix, next_track_id: 2
  const moovHeader = Buffer.from("0000006c6d6f6f76", "hex");
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(100, 0);
  mvhd.write("mvhd", 4, 4, "ascii");
  mvhd.writeUInt32BE(1000, 20); // timescale
  mvhd.writeUInt32BE(1000, 24); // duration
  mvhd.writeInt32BE(0x00010000, 28); // rate 1.0
  mvhd.writeInt16BE(0x0100, 32); // volume 1.0
  // unity matrix
  mvhd.writeInt32BE(0x00010000, 44);
  mvhd.writeInt32BE(0x00010000, 60);
  mvhd.writeInt32BE(0x40000000, 80);
  mvhd.writeUInt32BE(2, 96); // next track id

  return Buffer.concat([ftyp, moovHeader, mvhd, mdat]);
}

const fixturePath = path.join(fixtureDir, "valid_test_video.mp4");
const mp4Buffer = generateMinimalMp4();
fs.writeFileSync(fixturePath, mp4Buffer);

console.log(`Created fixture at: ${fixturePath}`);
console.log(`Fixture size: ${mp4Buffer.length} bytes`);

const check = validateVideoSignature(fixturePath);
console.log("Validation result:", check);
