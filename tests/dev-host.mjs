// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
//
// A small development host: the built view with Croft's content rules, the real sidecar on a
// real folder. `sprout dev --browser` keeps files in memory and frames the view in a sandbox;
// this serves what is on disk. Never ships.
//
//   node tests/dev-host.mjs <folder> [port]

import { spawn } from "node:child_process";
import { createReadStream, mkdtempSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve, sep } from "node:path";

const root = resolve(process.argv[2] ?? ".");
const port = Number(process.argv[3] ?? 4600);
const dist = resolve(import.meta.dirname, "../views/main/dist");
const storage = mkdtempSync(join(tmpdir(), "burrow-dev-"));
const binary = resolve(
  import.meta.dirname,
  `../target/debug/burrow-sidecar${process.platform === "win32" ? ".exe" : ""}`,
);
// A general field starts with no folders and the folder given here as its home, never the real one.
const general = Boolean(process.env.GENERAL);
const sidecar = spawn(binary, [], {
  env: general
    ? { ...process.env, HOME: root, USERPROFILE: root }
    : { ...process.env, BURROW_DEV_ROOT: root },
  stdio: ["pipe", "pipe", "inherit"],
});

const waiting = new Map();
// FFmpeg and the streams it fills, as far as the player needs them.
const runs = new Map();
const streams = new Map();
const listeners = new Set();
const later = () => new Promise((done) => setTimeout(done, 20));
const opened = new Map();
async function host(method, params = {}) {
  if (method === "projects.open") {
    // The picker opens the home folder too: it is the only folder this stand-in has.
    const id = params.uri ? "home" : "picked";
    opened.set(id, { id, name: basename(root) });
    return { project: opened.get(id) };
  }
  if (method === "projects.close") opened.delete(params.projectId);
  if (method === "projects.list") return { projects: [...opened.values()] };
  if (method === "projects.roots") return { roots: [`croft://local/${params.projectId}/`] };
  if (method === "fs.localPath") return { path: root };
  if (method === "storage.path") return { path: storage };
  if (method === "process.spawn") {
    if (params.command !== "ffmpeg" && params.command !== "ffprobe") throw new Error("not allowed");
    const processId = `p${++next}`;
    const child = spawn(params.command, params.args, { stdio: ["ignore", "pipe", "pipe"] });
    const tell = (method, more) => send({ method, params: { processId, ...more } });
    for (const stream of ["stdout", "stderr"])
      child[stream].on("data", (data) =>
        tell("process.output", { stream, encoding: "base64", data: data.toString("base64") }),
      );
    child.on("close", (code) => tell("process.exit", { code }));
    child.on("error", () => tell("process.exit", { code: 1 }));
    runs.set(processId, child);
    return { processId };
  }
  if (method === "process.kill") runs.get(params.processId)?.kill("SIGKILL");
  if (method === "streams.open") {
    const streamId = `s${++next}`;
    streams.set(streamId, { chunks: [], size: 0, done: false });
    return { streamId };
  }
  if (method === "streams.write") {
    const stream = streams.get(params.streamId);
    if (!stream) throw new Error("no stream");
    while (stream.size > 1 << 20 && !stream.done) await later();
    const data = Buffer.from(params.data, "base64");
    stream.chunks.push(data);
    stream.size += data.length;
  }
  if (method === "streams.close") {
    const stream = streams.get(params.streamId);
    if (stream) stream.done = true;
  }
  if (method === "streams.read") {
    const stream = streams.get(params.streamId);
    if (!stream) return { data: "", done: true };
    for (let i = 0; i < 50 && !stream.chunks.length && !stream.done; i++) await later();
    const chunk = stream.chunks.shift() ?? Buffer.alloc(0);
    stream.size -= chunk.length;
    return { data: chunk.toString("base64"), done: stream.done && !stream.chunks.length };
  }
  if (method === "events.publish") {
    for (const res of listeners) res.write(`data: ${JSON.stringify(params)}\n\n`);
  }
  return {};
}
let next = 0;
let buffer = Buffer.alloc(0);
function send(message) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }));
  sidecar.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
  sidecar.stdin.write(body);
}
function request(method, params) {
  const id = ++next;
  send({ id, method, params });
  return new Promise((done) => waiting.set(id, done));
}
sidecar.stdout.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const end = buffer.indexOf("\r\n\r\n");
    if (end < 0) return;
    const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, end))?.[1]);
    if (buffer.length < end + 4 + length) return;
    const message = JSON.parse(buffer.subarray(end + 4, end + 4 + length));
    buffer = buffer.subarray(end + 4 + length);
    if (message.method && message.id !== undefined) {
      host(message.method, message.params).then(
        (result) => send({ id: message.id, result }),
        (error) => send({ id: message.id, error: { code: -32001, message: String(error) } }),
      );
    } else {
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    }
  }
});
await request("initialize", {
  apiVersion: "0.10.0",
  sprout: { id: "srctool.burrow", version: "0.1.1" },
  field: { id: "dev" },
  device: { id: "local" },
  locale: "en",
  theme: {},
});
send({ method: "initialized", params: {} });

const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'";
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
};

const PAGE = `<!doctype html><title>Burrow dev host</title>
<style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block}</style>
<iframe allow="picture-in-picture" src="/app/index.html"></iframe><script src="/host.js"></script>`;

// DARK=1 sends Croft's dark surface colours; GENERAL=1 plays a general field.
const THEME = process.env.DARK
  ? {
      "--camo-color-surface": "#141218",
      "--camo-color-surface-container-high": "#2b2930",
      "--camo-color-on-surface": "#e6e0e9",
      "--camo-color-outline-variant": "#49454f",
      "--camo-color-primary": "#d0bcff",
      "--camo-color-on-primary": "#381e72",
    }
  : {};
const MODE = process.env.GENERAL ? "general" : "project";

const SCRIPT = `
const frame = document.querySelector("iframe");
const post = (m) => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...m }, "*");
frame.addEventListener("load", () => post({ id: "init", method: "initialize", params: {
  apiVersion: "0.10.0", sprout: { id: "srctool.burrow", version: "0.1.1" },
  field: { id: "dev" }, device: { id: "local" }, locale: "en", theme: ${JSON.stringify(THEME)} } }));
addEventListener("message", async (event) => {
  const { id, method, params } = event.data ?? {};
  if (event.source !== frame.contentWindow || !method || id === undefined) return;
  const file = () => "/file?uri=" + encodeURIComponent(params.uri);
  if (method === "fs.streamUrl") return post({ id, result: { url: file() } });
  if (method === "fs.imageUrl") return post({ id, result: { state: "ready", url: file() } });
  if (method === "fields.current") return post({ id, result: { mode: "${MODE}" } });
  if (method === "projects.open" || method === "projects.close") {
    const got = await fetch("/host", { method: "POST", body: JSON.stringify({ method, params }) });
    return post({ id, result: await got.json() });
  }
  if (method === "fs.watch") return post({ id, result: { watchId: "w" + id } });
  if (method === "streams.read") {
    const got = await fetch("/read", { method: "POST", body: JSON.stringify(params) });
    return post({ id, result: await got.json() });
  }
  if (method !== "sidecar.call") { console.log("host", method, JSON.stringify(params)); return post({ id, result: {} }); }
  const answer = await (await fetch("/rpc", { method: "POST", body: JSON.stringify(params) })).json();
  post(answer.error ? { id, error: answer.error } : { id, result: answer.result });
});
new EventSource("/events").onmessage = (e) =>
  post({ method: "events.event", params: JSON.parse(e.data) });`;

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  // Only this machine's own pages: the sidecar can change files.
  if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`) {
    return void res.writeHead(403).end();
  }
  const send = (type, body, headers = {}) =>
    res.writeHead(200, { "content-type": type, ...headers }).end(body);
  if (url.pathname === "/") return send("text/html", PAGE);
  if (url.pathname === "/host.js") return send("text/javascript", SCRIPT);
  if (url.pathname === "/events") {
    res.writeHead(200, { "content-type": "text/event-stream" }).write("\n");
    listeners.add(res);
    return void req.on("close", () => listeners.delete(res));
  }
  if (["/rpc", "/read", "/host"].includes(url.pathname) && req.method === "POST") {
    if (req.headers.origin !== `http://${req.headers.host}`) return void res.writeHead(403).end();
    let body = "";
    for await (const chunk of req) body += chunk;
    const asked = JSON.parse(body);
    const answer =
      url.pathname === "/read"
        ? await host("streams.read", asked)
        : url.pathname === "/host"
          ? await host(asked.method, asked.params)
          : await request(asked.method, asked.params);
    return send("application/json", JSON.stringify(answer));
  }
  const inside = (base, path) => {
    const full = resolve(base, `.${sep}${path}`);
    return full.startsWith(base + sep) ? full : undefined;
  };
  let file;
  if (url.pathname.startsWith("/app/")) file = inside(dist, url.pathname.slice(5));
  if (url.pathname === "/file") {
    file = inside(root, url.searchParams.get("uri")?.replace(/^croft:\/\/local\/[^/]+\//, "") ?? "");
  }
  try {
    if (!file || !statSync(file).isFile()) throw new Error("no file");
  } catch {
    return void res.writeHead(404).end();
  }
  res.writeHead(200, {
    "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    ...(url.pathname.startsWith("/app/") ? { "content-security-policy": CSP } : {}),
  });
  createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}  ${root}`));
