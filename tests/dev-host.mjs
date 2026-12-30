// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
//
// A small development host: the built view with Croft's content rules, the real sidecar on a
// real folder. `sprout dev --browser` keeps files in memory and frames the view in a sandbox;
// this serves what is on disk. Never ships.
//
//   node tests/dev-host.mjs <folder> [port]

import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdtempSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(process.argv[2] ?? ".");
const port = Number(process.argv[3] ?? 4600);
const dist = resolve(import.meta.dirname, "../views/main/dist");
const storage = mkdtempSync(join(tmpdir(), "burrow-dev-"));
const binary = resolve(
  import.meta.dirname,
  `../target/debug/burrow-sidecar${process.platform === "win32" ? ".exe" : ""}`,
);
// A general field starts with no folders and the folder given here as its home, never the real
// one. START sets the start folder, as Croft's Settings would.
const general = Boolean(process.env.GENERAL);
const sidecar = spawn(binary, [], {
  env: general
    ? { ...process.env, HOME: root, USERPROFILE: root }
    : { ...process.env, BURROW_DEV_ROOT: root },
  stdio: ["pipe", "pipe", "inherit"],
});

const waiting = new Map();
const opened = new Map();
// As Croft does in a general field, file calls answer only for the folder opened last.
let newest;
const elsewhere = (uri) => general && new URL(uri).pathname.split("/")[1] !== newest;
const OUTSIDE = { code: -32000, message: "That address is outside this project." };
/** Folders inside the given one only; the picker stands for the given folder itself. */
function open(uri) {
  const path = uri ? fileURLToPath(uri) : root;
  const inside = path === root || path.startsWith(root + sep);
  if (!inside || !existsSync(path)) throw Object.assign(new Error("No folder."), { code: -32002 });
  // REFUSE=1 plays a user who says no to every folder.
  if (process.env.REFUSE) throw Object.assign(new Error("No."), { code: -32000 });
  const id = path === root ? "home" : `p${Buffer.from(path).toString("hex").slice(-12)}`;
  opened.set(id, { id, name: basename(path), path });
  newest = id;
  return { project: { id, name: basename(path) } };
}
/** What the sidecar and the view ask of Croft. */
function host(method, params = {}) {
  if (method === "storage.path") return { path: storage };
  if (method === "settings.get") return { value: process.env.START ?? "" };
  if (method === "projects.open") return open(params.uri);
  if (["fs.watch", "fs.streamUrl", "fs.imageUrl", "openers.open"].includes(method)) {
    if (elsewhere(params.uri)) throw Object.assign(new Error(OUTSIDE.message), OUTSIDE);
  }
  if (method === "projects.close") opened.delete(params.projectId);
  if (method === "projects.list") return { projects: [...opened.values()] };
  if (method === "projects.roots") return { roots: [`croft://local/${params.projectId}/`] };
  if (method === "fs.localPath") {
    if (elsewhere(params.uri)) throw Object.assign(new Error(OUTSIDE.message), OUTSIDE);
    return { path: opened.get(new URL(params.uri).pathname.split("/")[1])?.path };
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
      try {
        send({ id: message.id, result: host(message.method, message.params) });
      } catch (error) {
        send({ id: message.id, error: { code: error.code, message: error.message } });
      }
    } else {
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    }
  }
});
await request("initialize", {
  apiVersion: "0.11.0",
  sprout: { id: "srctool.burrow", version: "0.1.0" },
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
<iframe src="/app/index.html"></iframe><script src="/host.js"></script>`;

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
  apiVersion: "0.11.0", sprout: { id: "srctool.burrow", version: "0.1.0" },
  field: { id: "dev" }, device: { id: "local" }, locale: "en", theme: ${JSON.stringify(THEME)} } }));
addEventListener("message", async (event) => {
  const { id, method, params } = event.data ?? {};
  if (event.source !== frame.contentWindow || !method || id === undefined) return;
  const file = () => "/file?uri=" + encodeURIComponent(params.uri);
  if (["fs.watch", "fs.streamUrl", "fs.imageUrl", "openers.open"].includes(method)) {
    const got = await (await fetch("/host", { method: "POST", body: JSON.stringify({ method, params }) })).json();
    if (got.error) { console.warn(method, params.uri, got.error.message); return post({ id, error: got.error }); }
  }
  if (method === "fs.streamUrl") return post({ id, result: { url: file() } });
  if (method === "fs.imageUrl") return post({ id, result: { state: "ready", url: file() } });
  if (method === "fields.current") return post({ id, result: { mode: "${MODE}" } });
  if (["settings.get", "projects.open", "projects.close"].includes(method)) {
    const got = await fetch("/host", { method: "POST", body: JSON.stringify({ method, params }) });
    return post({ id, ...(await got.json()) });
  }
  if (method === "fs.watch") return post({ id, result: { watchId: "w" + id } });
  if (method !== "sidecar.call") { console.log("host", method, JSON.stringify(params)); return post({ id, result: {} }); }
  const answer = await (await fetch("/rpc", { method: "POST", body: JSON.stringify(params) })).json();
  post(answer.error ? { id, error: answer.error } : { id, result: answer.result });
});`;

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
  if (["/rpc", "/host"].includes(url.pathname) && req.method === "POST") {
    if (req.headers.origin !== `http://${req.headers.host}`) return void res.writeHead(403).end();
    let body = "";
    for await (const chunk of req) body += chunk;
    const { method, params } = JSON.parse(body);
    let answer;
    try {
      answer =
        url.pathname === "/rpc"
          ? await request(method, params)
          : { result: host(method, params) };
    } catch (error) {
      answer = { error: { code: error.code, message: error.message } };
    }
    return send("application/json", JSON.stringify(answer));
  }
  const inside = (base, path) => {
    const full = resolve(base, `.${sep}${path}`);
    return full.startsWith(base + sep) ? full : undefined;
  };
  let file;
  if (url.pathname.startsWith("/app/")) file = inside(dist, url.pathname.slice(5));
  if (url.pathname === "/file") {
    const [, id = "", path = ""] = /^croft:\/\/local\/([^/]+)\/(.*)$/.exec(url.searchParams.get("uri") ?? "") ?? [];
    file = inside(opened.get(id)?.path ?? root, path);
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
