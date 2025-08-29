import express from "express";
import cors from "cors";
import "dotenv/config";

const app = express();

const PORT = process.env.PORT ? Number(process.env.PORT) : 8787;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const REALTIME_MODEL = process.env.REALTIME_MODEL || "gpt-4o-realtime-preview-2025-06-03";
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "http://localhost:5173";
const VOICE = process.env.VOICE || "verse"; // alloy|ash|ballad|coral|echo|sage|shimmer|verse

if (!OPENAI_API_KEY) {
  console.warn("[WARN] OPENAI_API_KEY missing. /session/webrtc will fail until set.");
}

app.use(cors({ origin: ALLOWED_ORIGIN, credentials: false }));
app.use(express.text({ type: ["application/sdp", "text/plain", "*/*"], limit: "10mb" }));

// Exchange SDP offer with OpenAI Realtime over WebRTC
app.post("/session/webrtc", async (req, res) => {
  try {
    if (!OPENAI_API_KEY) return res.status(500).send("Missing OPENAI_API_KEY");

    const sdpOffer = req.body;
    const model = REALTIME_MODEL;

    const r = await fetch(`https://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
        "Content-Type": "application/sdp",
        "OpenAI-Beta": "realtime=v1",
        // You can set initial session options (voice, instructions) via headers for some versions,
        // but we'll prefer sending a session.update after connection from the client.
      },
      body: sdpOffer,
    });

    if (!r.ok) {
      const txt = await r.text().catch(() => "");
      console.error("[OpenAI Realtime ERROR]", r.status, txt);
      return res.status(500).send(`Realtime API error (${r.status})`);
    }

    const answer = await r.text();
    res.setHeader("Content-Type", "application/sdp");
    return res.status(200).send(answer);
  } catch (e) {
    console.error(e);
    return res.status(500).send("Server error");
  }
});

app.get("/", (_req, res) => res.json({ ok: true, model: REALTIME_MODEL, voice: VOICE }));

app.listen(PORT, () => {
  console.log(`[server] Listening on http://localhost:${PORT}`);
  console.log(`[server] Allowed origin: ${ALLOWED_ORIGIN}`);
  console.log(`[server] Model: ${REALTIME_MODEL}, Voice: ${VOICE}`);
});
