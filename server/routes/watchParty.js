import express from "express";
import {
  createParty,
  joinParty,
  getParty,
  leaveParty,
  endParty,
  removeParticipant,
  getPartyMessages,
  getIceServers,
} from "../controllers/watchParty.js";
import { verifyAuth, optionalAuth } from "../middleware/auth.js";

const router = express.Router();

router.get("/ice-servers", optionalAuth, getIceServers);
router.post("/create", verifyAuth, createParty);
router.post("/join", verifyAuth, joinParty);
router.get("/:partyId", verifyAuth, getParty);
router.post("/:partyId/leave", verifyAuth, leaveParty);
router.post("/:partyId/end", verifyAuth, endParty);
router.post("/:partyId/remove-participant", verifyAuth, removeParticipant);
router.get("/:partyId/messages", verifyAuth, getPartyMessages);

export default router;
