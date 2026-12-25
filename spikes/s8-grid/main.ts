// THROWAWAY spike S8: Bloom's grid, unchanged, fed with fake items.
import "./gallery.ts";
const N = 5000;
const thumb = (i: number) => `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='90' height='90'><rect width='90' height='90' fill='hsl(${i % 360},60%25,45%25)'/><text x='8' y='50' fill='white'>${i}</text></svg>`;
const g = document.createElement("bloom-gallery") as any;
g.tiles = { item: (p: number) => ({ id: String(p), name: `f${p}.jpg`, path: `f${p}.jpg`, kind: "image", size: 1000 }), thumb: (id: string) => thumb(Number(id)) };
g.root = "tag"; g.folder = { kind: "ready", indexId: "1", total: N, sections: [{ path: "", count: N }] };
document.body.prepend(g);
(window as any).run = async () => {
  const list = g.shadowRoot.querySelector("lit-virtualizer") as HTMLElement;
  let worst = 0, last = performance.now();
  for (let k = 0; k <= 100; k++) {
    list.scrollTop = (list.scrollHeight - list.clientHeight) * (k / 100);
    await new Promise((r) => setTimeout(r, 16));
    const n = performance.now(); worst = Math.max(worst, n - last); last = n;
  }
  const shown = [...g.shadowRoot.querySelectorAll(".tile")] as HTMLElement[];
  return { tiles: shown.length, lastLabel: shown.at(-1)?.getAttribute("aria-label") ?? shown.at(-1)?.title, scrollHeight: list.scrollHeight, worstStepMs: Math.round(worst) };
};
document.getElementById("log")!.textContent = "ready";
