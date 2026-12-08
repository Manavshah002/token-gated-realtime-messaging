import ws from "k6/ws";
import { check, sleep } from "k6";
import { Trend } from "k6/metrics";

export const options = {
  vus: 500,
  duration: "60s",
};

const broadcastLatency = new Trend("broadcast_latency_ms", true);

export default function () {
  const token = __ENV.JWT_TOKEN || "replace-with-a-valid-jwt";
  const channelId = __ENV.CHANNEL_ID || "replace-with-channel-id";
  const url = `ws://localhost:8080/socket.io/?EIO=4&transport=websocket&token=${encodeURIComponent(token)}`;

  ws.connect(url, { headers: { Authorization: `Bearer ${token}` } }, (socket) => {
    socket.on("open", () => {
      socket.send(`42${JSON.stringify(["join_channel", channelId])}`);
    });
    socket.on("message", (raw) => {
      if (!raw.startsWith("42")) return;
      const event = JSON.parse(raw.slice(2));
      if (event[0] === "join_approved") {
        socket.send(`42${JSON.stringify(["send_message", { channelId, content: "k6 load test" }])}`);
      }
      if (event[0] === "message") {
        const payload = event[1];
        broadcastLatency.add(Math.max(0, Date.now() - Date.parse(payload.ts)));
        check(payload, (value) => value.c === "k6 load test");
      }
    });
    socket.setTimeout(() => socket.close(), 10000);
  });
  sleep(0.1);
}
