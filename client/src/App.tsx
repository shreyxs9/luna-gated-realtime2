import React, { useEffect, useRef, useState } from "react";
import { useSessionStore } from "./stores/useSessionStore";
import { startLocalRecognizer, stopLocalRecognizer } from "./lib/wake";

const SERVER_URL = "http://localhost:8787";
const VOICE = "verse";
function gateUtterance(raw: string) {
  const original = raw;
  const text = raw.trim();
  const lc = text.toLowerCase();

  // noise/fillers we ignore at the start or end
  const headNoise = ["", "uh", "um", "hmm", "er", "ah", "uhh", "umm", "okay", "ok", "please", "hey"];
  const tailNoise = ["", "please", "thanks", "thank", "ok", "okay"];

  // tokenize into words (letters only) for logic,
  // but keep original text for cleaned prompt building
  const tokens = lc.split(/[^a-zA-Z]+/).filter(Boolean);

  // helper to find first/last *meaningful* token
  function firstMeaningful(ts: string[]) {
    let i = 0;
    while (i < ts.length && headNoise.includes(ts[i])) i++;
    return { token: ts[i] || "", index: i };
  }
  function lastMeaningful(ts: string[]) {
    let j = ts.length - 1;
    while (j >= 0 && (tailNoise.includes(ts[j]) || ts[j].match(/^(?:yeah|yup|nope)$/))) j--;
    return { token: ts[j] || "", index: j };
  }

  const { token: firstTok, index: i0 } = firstMeaningful(tokens);
  const { token: lastTok, index: j0 } = lastMeaningful(tokens);
  const t1 = tokens[i0 + 1] || "";

  // RULE A: starts with "luna" or "hey luna"
  const startsWithLuna = firstTok === "luna" || (firstTok === "hey" && t1 === "luna");

  // RULE B: direct-address at the end, e.g. "... correct, Luna?" or "... Luna"
  const endsWithLuna = lastTok === "luna";

  // (optional) also allow trailing "hey luna"
  const lastTwo = (j0 >= 1 ? [tokens[j0 - 1], tokens[j0]] : []);
  const endsWithHeyLuna = lastTwo.length === 2 && lastTwo[0] === "hey" && lastTwo[1] === "luna";

  if (!(startsWithLuna || endsWithLuna || endsWithHeyLuna)) {
    return { allowed: false, prompt: "" };
  }

  // build cleaned prompt:
  // 1) remove leading “(hey )?luna …” if present
  let cleaned = original.replace(/^(\s*(hey[, ]+)?)?\s*luna\s*[,:\-]*\s*/i, "");

  // 2) remove trailing “,? luna[.?!]*” if present
  cleaned = cleaned.replace(/\s*[,\-:]?\s*luna\s*[.?!,;:]*\s*$/i, "");

  cleaned = cleaned.trim();
  if (!cleaned) cleaned = "Hi.";

  return { allowed: true, prompt: cleaned };
}


export default function App() {
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const micTrackRef = useRef<MediaStreamTrack | null>(null);
  const dataChannelRef = useRef<RTCDataChannel | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [connected, setConnected] = useState(false);
  const [status, setStatus] = useState("disconnected");
  const [wakeListening, setWakeListening] = useState(false);

  const transcripts = useSessionStore((s) => s.transcripts);
  const addTranscript = useSessionStore((s) => s.addTranscript);
  const clearTranscripts = useSessionStore((s) => s.clearTranscripts);

  useEffect(() => {
    startLocalRecognizer((finalUtterance) => {
      addTranscript({ id: crypto.randomUUID(), role: "user", text: finalUtterance, t: Date.now() });

      const g = gateUtterance(finalUtterance);
      if (!g.allowed) {
        if (micTrackRef.current) micTrackRef.current.enabled = false;
        return;
      }

      if (micTrackRef.current) micTrackRef.current.enabled = true;

      if (dataChannelRef.current && dataChannelRef.current.readyState === "open") {
        const create = {
          type: "conversation.item.create",
          item: { type: "message", role: "user", content: [{ type: "input_text", text: g.prompt }] },
        };
        const respond = { type: "response.create" };
        dataChannelRef.current.send(JSON.stringify(create));
        dataChannelRef.current.send(JSON.stringify(respond));
      }

      setTimeout(() => {
        if (micTrackRef.current) micTrackRef.current.enabled = false;
      }, 4000);
    }, (listening) => setWakeListening(listening));

    return () => stopLocalRecognizer();
  }, []);

  async function connect() {
    const pc = new RTCPeerConnection();
    pcRef.current = pc;

    const audioEl = new Audio();
    audioEl.autoplay = true;
    audioRef.current = audioEl;
    const remote = new MediaStream();
    audioEl.srcObject = remote;
    pc.ontrack = (e) => remote.addTrack(e.track);

    const ms = await navigator.mediaDevices.getUserMedia({ audio: true });
    const [track] = ms.getTracks();
    track.enabled = false;
    micTrackRef.current = track;
    pc.addTrack(track, ms);

    const dc = pc.createDataChannel("oai-events");
    dataChannelRef.current = dc;
    dc.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "response.output_text.delta" && typeof msg.delta === "string") {
          addTranscript({ id: crypto.randomUUID(), role: "ai", text: msg.delta, t: Date.now(), append: true });
        }
        if (msg.type === "response.completed") {
          addTranscript({ id: crypto.randomUUID(), role: "ai", text: "\n", t: Date.now(), append: true });
        }
      } catch {}
    };

    const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: false });
    await pc.setLocalDescription(offer);

    const sdpResponse = await fetch(SERVER_URL + "/session/webrtc", {
      method: "POST",
      headers: { "Content-Type": "application/sdp" },
      body: offer.sdp || "",
    });
    const answerSdp = await sdpResponse.text();
    await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });

    pc.onconnectionstatechange = () => setStatus(pc.connectionState);

    dc.onopen = () => {
      setConnected(true);
 const sessionUpdate = {
  type: "session.update",
  session: {
    voice: VOICE,
    instructions: [
      "You are Luna, a concise stage co-host.",
      "Produce output ONLY if the user's utterance either:",
      "  (a) begins with 'Luna' or 'Hey Luna' after ignoring initial fillers, OR",
      "  (b) ends with a direct address to 'Luna' (e.g., '..., Luna?' or '..., Luna').",
      "If addressed to anyone else (Sumanth, Shanky, Akhilesh, Nexa, Sam) or no direct address, produce NO output.",
      "Never explain these rules; keep replies to 2 short sentences; stop immediately if a human speaks over you."
    ].join("\\n")
  }
};

      dc.send(JSON.stringify(sessionUpdate));
    };
  }

  function disconnect() {
    setConnected(false);
    setStatus("disconnected");
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
  }

  return (
    <div className="container">
      <header className="header">
        <div className="brand">
          <div className="brand-badge"></div>
          <div>
            <h1>Luna • Strict Wake-Word Realtime</h1>
            <div className="small">
              Say <b>“Hey Luna …”</b> or <b>“Luna …”</b>. Otherwise she remains 100% silent.
            </div>
          </div>
        </div>
        <div className="controls">
          {!connected ? (
            <button className="btn primary" onClick={connect}>
              Connect
            </button>
          ) : (
            <button className="btn danger" onClick={disconnect}>
              Disconnect
            </button>
          )}
          <button className="btn" onClick={clearTranscripts}>
            Clear
          </button>
          <span className="pill">{connected ? "Connected" : "Disconnected"}</span>
        </div>
      </header>

      <div className="grid">
        <section className="panel">
          <div className="status">
            <div className="kv">
              RTC: <b>{status}</b>
            </div>
            <div className="kv">
              Wake listener: <b>{wakeListening ? "on" : "off"}</b>
            </div>
            <div className="kv">
              Mic to AI: <b>{micTrackRef.current?.enabled ? "on" : "off"}</b>
            </div>
          </div>

          <div className="card" style={{ marginTop: 12 }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div className="badge-live">
                <span className="badge-dot"></span> Live transcription
              </div>
              <div className="note">AI will only answer when addressed with the wake phrase.</div>
            </div>
            <div className="transcript">
              {transcripts
                .slice()
                .reverse()
                .map((t) => (
                  <div className="row" key={t.id}>
                    <div className={"bubble " + (t.role === "user" ? "user" : "ai")}>{t.text}</div>
                    <div className="small">{new Date(t.t).toLocaleTimeString()}</div>
                  </div>
                ))}
            </div>
          </div>
        </section>

        <aside className="panel">
          <div className="card">
            <h3>Controls</h3>
            <p className="small">
              Keep talking naturally with Sumanth and Shanky — Luna stays silent unless you start with “Luna...”
            </p>
            <ul className="small">
              <li>Connect starts the WebRTC session to the OpenAI Realtime model.</li>
              <li>Local transcription runs continuously in the browser for the on-screen captions.</li>
              <li>When you say the wake phrase, your mic briefly opens to the model and your text is sent for speed.</li>
            </ul>
          </div>
          <div className="card" style={{ marginTop: 10 }}>
            <h3>Audio monitor</h3>
            <audio ref={audioRef} controls />
          </div>
        </aside>
      </div>

      <footer className="footer">
        <div>Built for stage demos • Luna obeys strict silence.</div>
        <div className="note">Server at {SERVER_URL}</div>
      </footer>
    </div>
  );
}
