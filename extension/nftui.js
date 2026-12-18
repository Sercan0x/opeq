import * as NF from "./lib/nfts.js";

const queue = [];
let active = 0;
function pump() {
  while (active < 6 && queue.length) {
    const job = queue.shift();
    active++;
    job().finally(() => { active--; pump(); });
  }
}
const later = (fn) => { queue.push(fn); pump(); };

export function nftView({ grid, more, status, warn, base, onPick }) {
  let items = [], open = false, picked = null, seq = 0;

  function tile(x) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "nft-tile";
    b.setAttribute("aria-pressed", String(picked === x.id));
    const pic = document.createElement("div");
    pic.className = "nft-pic";
    pic.textContent = NF.label(x).slice(0, 1).toUpperCase() || "?";
    const cap = document.createElement("span");
    cap.className = "nft-cap";
    const nm = document.createElement("b");
    nm.textContent = NF.label(x);
    const col = document.createElement("small");
    col.textContent = x.balance && x.balance > 1n ? `${x.collectionName || ""} ×${x.balance}`.trim() : x.collectionName || "";
    cap.append(nm, col);
    b.append(pic, cap);
    if (NF.hidden(x)) b.classList.add("nft-hidden");
    if (x.image && base) {
      const me = seq;
      later(() => (me !== seq ? Promise.resolve() : NF.imageData(base, x.image).then((src) => {
        if (!src || me !== seq) return;
        const img = document.createElement("img");
        img.alt = "";
        img.decoding = "async";
        img.src = src;
        pic.textContent = "";
        pic.append(img);
      })));
    }
    b.addEventListener("click", () => {
      picked = x.id;
      for (const t of grid.querySelectorAll(".nft-tile")) t.setAttribute("aria-pressed", String(t === b));
      onPick(x);
    });
    return b;
  }

  function paint() {
    seq++;
    grid.textContent = "";
    const shown = items.filter((x) => open || !NF.hidden(x));
    const n = items.length - items.filter((x) => !NF.hidden(x)).length;
    for (const x of shown) grid.append(tile(x));
    more.classList.toggle("hidden", n === 0);
    more.textContent = open ? "Hide spam and unverified NFTs" : `Show ${n} hidden NFT${n === 1 ? "" : "s"}`;
    warn.classList.toggle("hidden", !open);
    if (!items.length) status.textContent = "No NFTs in this wallet yet.";
    else if (!shown.length) status.textContent = "Only hidden NFTs here. They are often spam that asks you to visit a site.";
    else status.textContent = "";
    if (picked && !shown.some((x) => x.id === picked)) { picked = null; onPick(null); }
  }

  more.addEventListener("click", () => { open = !open; paint(); });

  return {
    set(list) { items = list; paint(); },
    loading() { status.textContent = "Loading NFTs…"; },
    failed(msg) { status.textContent = `NFTs could not be loaded: ${msg}`; },
    clear() { items = []; picked = null; seq++; grid.textContent = ""; status.textContent = ""; more.classList.add("hidden"); warn.classList.add("hidden"); },
    picked() { return items.find((x) => x.id === picked) || null; },
  };
}
