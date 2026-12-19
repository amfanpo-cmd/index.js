const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const { GoogleGenAI } = require("@google/genai");

const app = express();
app.use(express.json({ limit: "2mb" }));

const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: "/ws/roblox" });
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const rooms = new Map();
function getRoom(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, { ws: null, queue: [], results: new Map() });
  }
  return rooms.get(roomId);
}

app.get("/", (req, res) => {
  res.json({ ok: true, activeRooms: rooms.size });
});

wss.on("connection", (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const roomId = url.searchParams.get("room") || "default";
  const room = getRoom(roomId);
  room.ws = ws;

  ws.on("message", (raw) => {
    try {
      const data = JSON.parse(raw.toString());
      if (data.type === "result" && data.reqId) {
        room.results.set(data.reqId, data);
      }
    } catch (_) {}
  });

  ws.on("close", () => {
    if (room.ws === ws) room.ws = null;
  });
});

app.post("/api/roblox/poll", (req, res) => {
  const { room: roomId = "default" } = req.body || {};
  const room = getRoom(roomId);
  const commands = room.queue.splice(0, room.queue.length);
  res.json({ commands });
});

app.post("/api/roblox/result", (req, res) => {
  const { room: roomId = "default", reqId, success, output, error } = req.body || {};
  const room = getRoom(roomId);
  if (reqId) room.results.set(reqId, { reqId, success, output, error });
  res.json({ ok: true });
});

app.post("/ask", async (req, res) => {
  try {
    const { room: roomId = "default", prompt = "" } = req.body || {};
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: `ตอบกลับเป็น JSON เท่านั้น ในรูปแบบ {"type":"execute","code":"..."} หรือ {"type":"tool","name":"get_game_state","args":{}}\nคำสั่ง: ${prompt}`
    });
    const clean = (response.text || "").replace(/```json|```/g, "").trim();
    const cmd = JSON.parse(clean);
    cmd.reqId = "req_" + Date.now();

    const room = getRoom(roomId);
    if (room.ws && room.ws.readyState === WebSocket.OPEN) {
      room.ws.send(JSON.stringify(cmd));
    } else {
      room.queue.push(cmd);
    }
    res.json({ ok: true, sent: cmd });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log("Listening on", PORT));
