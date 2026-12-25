// THROWAWAY spike S4: PDF.js with bytes passed in and no worker.
import * as worker from "./pdf.worker.min.mjs";
import * as pdfjs from "./pdf.min.mjs";
globalThis.pdfjsWorker = worker;
const say = (t) => parent.postMessage(t, "*");
addEventListener("securitypolicyviolation", (e) => say("CSP blocked " + e.violatedDirective + " " + e.blockedURI));
let last = performance.now(), gap = 0;
const tick = () => { const n = performance.now(); gap = Math.max(gap, n - last); last = n; };
addEventListener("message", async (e) => {
  try {
    const timer = setInterval(tick, 10); last = performance.now(); gap = 0;
    const t = performance.now();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(e.data.data), isEvalSupported: false, useWasm: false }).promise;
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const c = document.getElementById("c"); c.width = viewport.width; c.height = viewport.height;
    await page.render({ canvas: c, canvasContext: c.getContext("2d"), viewport }).promise;
    tick(); clearInterval(timer);
    say(`pages ${doc.numPages}, first page in ${Math.round(performance.now() - t)} ms, longest stall ${Math.round(gap)} ms`);
  } catch (err) { say("error " + err.message); }
});
say("ready");
