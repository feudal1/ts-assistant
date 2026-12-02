import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { Readable } from "node:stream";
import { handleGameBuddy } from "../server/gameBuddy.mjs";

function invoke(url, body) {
  return new Promise((resolve) => {
    const req = Readable.from([Buffer.from(JSON.stringify(body))]);
    req.url = url;
    req.method = "POST";
    const chunks = [];
    const res = {
      statusCode: 0,
      writeHead(status) { this.statusCode = status; },
      end(text) {
        chunks.push(text);
        resolve({ status: this.statusCode, body: JSON.parse(chunks.join("") || "{}") });
      },
    };
    void handleGameBuddy(req, res, { aipedPort: invoke.aipedPort });
  });
}

test("game-buddy aiped-state proxy forwards state and response", async () => {
  let received;
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      received = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ say: "我在", commands: [{ action: "follow" }] }));
    });
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  invoke.aipedPort = upstream.address().port;
  try {
    const state = {
      you: { pos: { x: 1, y: 2, z: 3 }, in_vehicle: false },
      ped: { pos: { x: 4, y: 2, z: 6 }, in_vehicle: false },
      context: { source: "feudalworld" },
      events: [{ type: "user_text", text: "跟着我" }],
    };
    const result = await invoke("/api/game-buddy/aiped-state", state);
    assert.equal(result.status, 200);
    assert.equal(result.body.online, true);
    assert.equal(result.body.say, "我在");
    assert.deepEqual(result.body.commands, [{ action: "follow" }]);
    assert.deepEqual(received, state);
  } finally {
    await new Promise((resolve) => upstream.close(resolve));
  }
});

test("game-buddy aiped-state proxy reports offline without throwing", async () => {
  const upstream = http.createServer(() => {});
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  invoke.aipedPort = upstream.address().port;
  await new Promise((resolve) => upstream.close(resolve));
  const result = await invoke("/api/game-buddy/aiped-state", { context: { source: "feudalworld" }, events: [] });
  assert.equal(result.status, 503);
  assert.equal(result.body.online, false);
});
