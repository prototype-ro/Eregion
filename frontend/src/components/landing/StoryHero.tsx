"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SAMPLE_CARDS as C, SAMPLE_VERSIONS as V } from "./sample";

/**
 * The landing page's opening and its scroll story. The opening is the headline over a wall of every card the sample deck
 * ever held; scrolling pins the section and walks its versions one by one: the wall flies into a mana curve built from the
 * cards' art, and each version adds, cuts and restacks them while the left side reads its note, its changes and where it
 * sits among the variants.
 *
 * The tiles are drawn on one canvas, with GSAP tweening plain numbers: a hundred elements animating their size and filters
 * made the browser repaint every image on every frame. Without motion (prefers-reduced-motion) nothing is pinned, and the
 * version dots switch versions at once.
 */
export function StoryHero() {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    gsap.registerPlugin(ScrollTrigger);
    const $ = <T extends Element = HTMLElement>(selector: string) => el.querySelector(selector) as T;
    const N = V.length;
    const ALL = Object.keys(C);
    const isLand = (n: string) => /Land/.test(C[n].type);
    const sets = V.map((v) => new Set(v.cards));
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const CAP_DEFAULT = "<span><b>Sample deck:</b> Miirym, Sentinel Wyrm</span><span>Spells stacked by mana value, lands along the bottom</span>";
    const css = getComputedStyle(el);
    const BLUE = css.getPropertyValue("--accent-text").trim() || "#5db1cf";
    const RED = css.getPropertyValue("--danger").trim() || "#e5787a";
    const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

    // When did each card enter the stack it is in now? Newer cards sit on top, like layers.
    const enteredAt = V.map((v, i) => {
      const m: Record<string, number> = {};
      v.cards.forEach((n) => {
        let j = i;
        while (j > 0 && sets[j - 1].has(n)) j--;
        m[n] = j;
      });
      return m;
    });
    const avgOf = (i: number) => {
      const s = V[i].cards.filter((n) => !isLand(n));
      return s.reduce((t, n) => t + C[n].mv, 0) / s.length;
    };
    const spellsFirst = (a: string, b: string) => Number(isLand(a)) - Number(isLand(b)) || a.localeCompare(b);
    const diffOf = (i: number) =>
      i === 0
        ? { add: V[0].cards.slice(), cut: [] as string[] }
        : { add: V[i].cards.filter((n) => !sets[i - 1].has(n)).sort(spellsFirst), cut: V[i - 1].cards.filter((n) => !sets[i].has(n)).sort(spellsFirst) };
    const colOf = (n: string) => Math.min(Math.max(Math.round(C[n].mv), 1), 7) - 1;

    const stage = $(".stage");
    const frame = $(".frame");
    const cv = $<HTMLCanvasElement>(".cv");
    const ctx = cv.getContext("2d")!;
    const cap = $(".cap");
    const rail = $<SVGSVGElement>(".rail");

    // Tiles: plain numbers GSAP tweens. g = how gray, dim = black veil, ring = outline strength (rc its colour).
    type Look = { g: number; dim: number; ring: number };
    const LOOK: Record<string, Look> = {
      wall: { g: 0.28, dim: 0.2, ring: 0 },
      lit: { g: 0, dim: 0, ring: 0 },
      added: { g: 0, dim: 0, ring: 1 },
      plain: { g: 1, dim: 0.38, ring: 0 },
      leaving: { g: 0.4, dim: 0.2, ring: 1 },
    };
    type Tile = { x: number; y: number; w: number; h: number; a: number; rc: string } & Look;
    const T: Record<string, Tile> = {};
    ALL.forEach((n) => (T[n] = { x: 0, y: 0, w: 0, h: 0, a: 0, g: 1, dim: 0.38, ring: 0, rc: BLUE }));
    let dirty = true;
    let hotName: string | null = null;
    let DPR = 1, FW = 0, FH = 0;
    const touch = () => (dirty = true);

    // Each picture is shrunk once to 240px wide, in colour and in gray, so a frame never resamples the originals.
    const ART: Record<string, { color: HTMLCanvasElement; gray: HTMLCanvasElement }> = {};
    const images: HTMLImageElement[] = [];
    ALL.forEach((n) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        const w = 240, h = Math.round((240 * img.naturalHeight) / img.naturalWidth);
        const color = document.createElement("canvas");
        color.width = w;
        color.height = h;
        color.getContext("2d")!.drawImage(img, 0, 0, w, h);
        const gray = document.createElement("canvas");
        gray.width = w;
        gray.height = h;
        const gx = gray.getContext("2d")!;
        gx.drawImage(color, 0, 0);
        gx.globalCompositeOperation = "saturation";
        gx.fillStyle = "#808080";
        gx.fillRect(0, 0, w, h);
        ART[n] = { color, gray };
        touch();
      };
      img.src = C[n].art;
      images.push(img);
    });

    let G = { W: 0, H: 0, gapX: 0, colW: 0, lw: 0, lh: 0, lgap: 3, landY: 0, baseY: 0, th: 0, gapY: 0, dx: 0, dy: 0, wall: { x0: 0, x1: 0, y0: 0, y1: 0 } };
    function sizeCanvas() {
      const r = frame.getBoundingClientRect();
      DPR = Math.min(2, devicePixelRatio || 1);
      FW = r.width;
      FH = r.height;
      cv.width = Math.round(FW * DPR);
      cv.height = Math.round(FH * DPR);
      cv.style.width = FW + "px";
      cv.style.height = FH + "px";
      touch();
    }
    function measure() {
      const W = stage.clientWidth, H = stage.clientHeight;
      const gapX = Math.max(6, W * 0.012), colW = (W - gapX * 6) / 7;
      const maxLands = 26, lgap = 3, lw = (W - lgap * (maxLands - 1)) / maxLands, lh = Math.round(lw * 0.74);
      const landY = H - lh, axisH = 30, baseY = landY - axisH;
      const th = Math.max(8, Math.min(40, Math.floor((baseY - 34) / 18) - 3)), gapY = th > 14 ? 3 : 2;
      const fr = frame.getBoundingClientRect(), sr = stage.getBoundingClientRect(), op = $(".opening");
      const dx = sr.left - fr.left, dy = sr.top - fr.top;
      // The opening is seen with the site's nav above it, so the wall ends where the screen does, not where the frame does.
      const above = Math.max(0, (frame.parentElement?.parentElement?.getBoundingClientRect().top ?? 0) + window.scrollY);
      const wall = { x0: -dx, x1: fr.width - dx, y0: op.offsetTop + op.offsetHeight + 36 - dy, y1: Math.min(fr.height, window.innerHeight - above) - 40 - dy };
      $(".wallcap").style.bottom = `${Math.max(12, fr.height - (window.innerHeight - above) + 12)}px`;
      G = { W, H, gapX, colW, lw, lh, lgap, landY, baseY, th, gapY, dx, dy, wall };
      const axis = $(".axis");
      axis.style.top = baseY + 8 + "px";
      axis.innerHTML = ["1", "2", "3", "4", "5", "6", "7+"].map((l, k) => `<span style="left:${k * (colW + gapX) + colW / 2}px">${l}</span>`).join("");
      $(".avg").style.height = baseY + "px";
    }
    // The opening: every card the deck ever held, cheapest first, lands last; 98 cards fill 14 x 7 (or 7 x 14 on phones).
    const wallOrder = ALL.slice().sort((a, b) => Number(isLand(a)) - Number(isLand(b)) || C[a].mv - C[b].mv || a.localeCompare(b));
    type Pos = Record<string, { x: number; y: number; w: number; h: number }>;
    function wallLayout(): Pos {
      const { x0, x1, y0, y1 } = G.wall, cols = x1 - x0 > 900 ? 14 : 7, rows = Math.ceil(wallOrder.length / cols), g = cols > 7 ? 4 : 3;
      const w = (x1 - x0 - g * (cols - 1)) / cols, h = (y1 - y0 - g * (rows - 1)) / rows, pos: Pos = {};
      wallOrder.forEach((n, k) => (pos[n] = { x: x0 + (k % cols) * (w + g), y: y0 + Math.floor(k / cols) * (h + g), w, h }));
      return pos;
    }
    function layout(i: number): Pos {
      const e = enteredAt[i], by = (a: string, b: string) => e[a] - e[b] || a.localeCompare(b);
      const pos: Pos = {}, cols: string[][] = [[], [], [], [], [], [], []];
      V[i].cards.filter((n) => !isLand(n)).sort(by).forEach((n) => cols[colOf(n)].push(n));
      cols.forEach((col, k) => col.forEach((n, j) => (pos[n] = { x: k * (G.colW + G.gapX), y: G.baseY - (j + 1) * (G.th + G.gapY) + G.gapY, w: G.colW, h: G.th })));
      V[i].cards.filter(isLand).sort(by).forEach((n, j) => (pos[n] = { x: j * (G.lw + G.lgap), y: G.landY, w: G.lw, h: G.lh }));
      return pos;
    }
    const avgX = (a: number) => (a - 1) * (G.colW + G.gapX) + G.colW / 2;

    function drawTile(n: string, isHot: boolean) {
      const t = T[n];
      if (t.a <= 0.003 || t.w < 1) return;
      const x = t.x + G.dx, y = t.y + G.dy, A = ART[n];
      const g = isHot ? 0 : t.g, dim = isHot ? 0 : t.dim, ring = isHot ? 1 : t.ring;
      if (!A) {
        ctx.globalAlpha = t.a * 0.4;
        ctx.fillStyle = "#808080";
        ctx.fillRect(x, y, t.w, t.h);
      } else {
        // Cover the tile, focused a third of the way down the art.
        const iw = A.color.width, ih = A.color.height, s = Math.max(t.w / iw, t.h / ih), sw = t.w / s, sh = t.h / s, sx = (iw - sw) / 2, sy = (ih - sh) * 0.32;
        if (g < 1) {
          ctx.globalAlpha = t.a;
          ctx.drawImage(A.color, sx, sy, sw, sh, x, y, t.w, t.h);
        }
        if (g > 0) {
          ctx.globalAlpha = t.a * (g < 1 ? g : 1);
          ctx.drawImage(A.gray, sx, sy, sw, sh, x, y, t.w, t.h);
        }
      }
      if (dim > 0) {
        ctx.globalAlpha = t.a * dim;
        ctx.fillStyle = "#000";
        ctx.fillRect(x, y, t.w, t.h);
      }
      if (ring > 0.01) {
        const lw = isHot ? 1 : 2;
        ctx.globalAlpha = t.a * ring;
        ctx.strokeStyle = isHot ? css.getPropertyValue("--text").trim() || "#f2f2f0" : t.rc;
        ctx.lineWidth = lw;
        ctx.strokeRect(x + lw / 2, y + lw / 2, t.w - lw, t.h - lw);
      }
    }
    const draw = () => {
      if (!dirty) return;
      dirty = false;
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      ctx.clearRect(0, 0, FW, FH);
      for (const n of ALL) if (n !== hotName) drawTile(n, false);
      if (hotName) drawTile(hotName, true);
      ctx.globalAlpha = 1;
    };
    gsap.ticker.add(draw);

    // The version rail: the main deck's line, a variant that dips below and comes back.
    function drawRail() {
      const w = rail.clientWidth || 400, pad = 14, step = (w - pad * 2) / (N - 1), yMain = 18, yBr = 50;
      const P = V.map((v, i) => ({ x: pad + i * step, y: v.branch === "main" ? yMain : yBr }));
      let s = "";
      V.forEach((v, i) =>
        v.parents.forEach((p) => {
          const a = P[p], b = P[i];
          const d = a.y === b.y ? `M${a.x},${a.y}L${b.x},${b.y}` : `M${a.x},${a.y}C${(a.x + b.x) / 2},${a.y} ${(a.x + b.x) / 2},${b.y} ${b.x},${b.y}`;
          s += `<path class="edge" data-to="${i}" d="${d}"/>`;
        }),
      );
      V.forEach((v, i) => {
        const p = P[i];
        s += `<circle class="halo" data-i="${i}" cx="${p.x}" cy="${p.y}" r="9"/><circle class="node" data-i="${i}" cx="${p.x}" cy="${p.y}" r="4.5"/>`;
        s += `<text data-i="${i}" x="${p.x}" y="${p.y === yMain ? p.y - 11 : p.y + 21}" text-anchor="middle">v${v.n}</text>`;
        if (v.branch !== "main") s += `<text class="branch" x="${p.x}" y="${p.y + 35}" text-anchor="middle">${esc(v.branch)}</text>`;
        s += `<circle class="hit" data-i="${i}" cx="${p.x}" cy="${p.y}" r="16" role="button" tabindex="0" aria-label="Version ${v.n}"><title>v${v.n}: ${esc(v.note)}</title></circle>`;
      });
      rail.innerHTML = s;
    }
    function markRail(i: number) {
      rail.querySelectorAll<SVGElement>(".node").forEach((c) => {
        const k = Number(c.dataset.i);
        c.classList.toggle("cur", k === i);
        c.classList.toggle("past", k < i);
      });
      rail.querySelectorAll<SVGElement>(".halo, text[data-i]").forEach((c) => c.classList.toggle("cur", Number(c.dataset.i) === i));
      rail.querySelectorAll<SVGElement>(".edge").forEach((e) => e.classList.toggle("on", Number(e.dataset.to) <= i));
    }

    // The words for one version.
    function names(list: string[], cls: string) {
      const shown = list.slice(0, 3).map((n) => `<span class="nm" data-name="${esc(n)}">${esc(n)}</span>`);
      let s = shown.join(", ");
      if (list.length > 3) s += ` <span class="more">and ${list.length - 3} more</span>`;
      return `<dd class="${cls}">${s}</dd>`;
    }
    function fillPanel(i: number) {
      const v = V[i], d = diffOf(i), a = avgOf(i), pa = i > 0 ? avgOf(i - 1) : null;
      $(".pv").textContent = "v" + v.n;
      $(".pdate").textContent = day(v.at);
      $(".pbranch").textContent = v.branch === "main" ? "" : "on " + v.branch;
      $(".pnote").textContent = v.note;
      const mv = pa === null || Math.abs(pa - a) < 0.005 ? `avg MV <b>${a.toFixed(2)}</b>` : `avg MV ${pa.toFixed(2)} to <b>${a.toFixed(2)}</b>`;
      const counts =
        i === 0
          ? `<span><span class="add">+${d.add.length}</span></span>`
          : d.add.length || d.cut.length
            ? `<span><span class="add">+${d.add.length}</span>&nbsp;&nbsp;<span class="cut">&minus;${d.cut.length}</span></span>`
            : "<span>no card changes</span>";
      $(".pstats").innerHTML = `${counts}<span><b>${v.total}</b> cards</span><span>${mv}</span>`;
      let ch = "";
      if (i === 0) ch = `<dt>Start</dt><dd>${v.cards.filter((n) => !isLand(n)).length} spells and ${v.cards.filter(isLand).length} different lands</dd>`;
      else {
        if (d.add.length) ch += "<dt>In</dt>" + names(d.add, "in");
        if (d.cut.length) ch += "<dt>Out</dt>" + names(d.cut, "out");
        if (!ch) ch = `<dt></dt><dd class="more">Both lines meet again. The deck carries the variant from v${V[i - 1].n}.</dd>`;
      }
      $(".pchanges").innerHTML = ch;
    }

    // Pointing at a tile, or at a name in the panel, shows that card under the chart.
    let cur = -1;
    function hot(n: string, on: boolean) {
      if (!T[n]) return;
      if (on) hotName = n;
      else if (hotName === n) hotName = null;
      touch();
      if (cur === 0) return;
      const c = C[n];
      cap.innerHTML = on ? `<span><b>${esc(n)}</b></span><span>${esc(c.type)}</span><span>MV ${c.mv}</span><span>Art by ${esc(c.artist)}</span>` : CAP_DEFAULT;
    }
    const tileAt = (px: number, py: number) => {
      for (let k = ALL.length - 1; k >= 0; k--) {
        const n = ALL[k], t = T[n];
        if (t.a > 0.5 && px >= t.x + G.dx && px <= t.x + G.dx + t.w && py >= t.y + G.dy && py <= t.y + G.dy + t.h) return n;
      }
      return null;
    };
    let pointer: string | null = null;
    const onMove = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect(), n = tileAt(e.clientX - r.left, e.clientY - r.top);
      if (n === pointer) return;
      if (pointer) hot(pointer, false);
      pointer = n;
      if (n) hot(n, true);
    };
    const onLeave = () => {
      if (pointer) hot(pointer, false);
      pointer = null;
    };
    cv.addEventListener("pointermove", onMove);
    cv.addEventListener("pointerleave", onLeave);
    const onNameOver = (e: Event) => {
      const n = (e.target as HTMLElement).closest<HTMLElement>(".nm")?.dataset.name;
      if (n) hot(n, e.type === "mouseover");
    };
    const changes = $(".pchanges");
    changes.addEventListener("mouseover", onNameOver);
    changes.addEventListener("mouseout", onNameOver);

    // One state: step 0 is the opening wall, steps 1..N are versions 1..N.
    let shown = new Set<string>();
    let sideTl: gsap.core.Timeline | null = null;
    const ALLSET = new Set(ALL);
    const opening = $(".opening"), wallcap = $(".wallcap"), panel = $(".panel"), body = $(".pbody"), avg = $(".avg");
    const bits = el.querySelectorAll(".chartbits");

    function render(step: number, animate: boolean) {
      const isOpening = step === 0, i = step - 1;
      const pos = isOpening ? wallLayout() : layout(i), target = isOpening ? ALLSET : sets[i];
      const added = isOpening ? new Set<string>() : new Set(diffOf(i).add);
      const dur = animate && !reduce ? 1 : 0;
      const fromWall = cur === 0 && !isOpening, toWall = isOpening && cur > 0;
      const big = fromWall || toWall; // the wall and the chart trade places: they sweep across, a little slower
      const leaving = [...shown].filter((n) => !target.has(n));
      const entering = [...target].filter((n) => !shown.has(n));
      const staying = [...target].filter((n) => shown.has(n));
      const look = (n: string) => (isOpening ? LOOK.wall : i === 0 ? LOOK.lit : added.has(n) ? LOOK.added : LOOK.plain);

      leaving.forEach((n, k) => {
        const t = T[n];
        gsap.killTweensOf(t);
        if (!big) {
          t.rc = RED;
          gsap.to(t, { ...LOOK.leaving, duration: 0.15 * dur, onUpdate: touch });
        }
        gsap.to(t, {
          x: "+=" + (big || isLand(n) ? 0 : 46),
          y: big ? "+=40" : isLand(n) ? "+=30" : "+=0",
          a: 0,
          duration: 0.45 * dur,
          delay: (0.1 + Math.min(k, 30) * 0.012) * dur,
          ease: "power2.in",
          onUpdate: touch,
          onComplete: () => {
            t.ring = 0;
            touch();
          },
        });
      });
      staying.forEach((n) => {
        const t = T[n], p = pos[n];
        gsap.killTweensOf(t);
        const sweep = big ? (p.x / Math.max(1, G.W)) * 0.35 : 0;
        t.rc = BLUE;
        gsap.to(t, { x: p.x, y: p.y, w: p.w, h: p.h, a: 1, duration: (big ? 0.95 : 0.7) * dur, delay: (big ? 0.1 + Math.max(0, sweep) : 0.28) * dur, ease: "power3.inOut", onUpdate: touch });
        gsap.to(t, { ...look(n), duration: 0.45 * dur, delay: (big ? 0.5 : 0.3) * dur, onUpdate: touch });
      });
      entering
        .sort((a, b) => pos[b].y - pos[a].y || pos[a].x - pos[b].x)
        .forEach((n, k) => {
          const t = T[n], p = pos[n];
          gsap.killTweensOf(t);
          t.rc = BLUE;
          gsap.set(t, { ...look(n) });
          gsap.fromTo(
            t,
            { x: p.x, y: p.y - (isLand(n) ? 20 : 70), w: p.w, h: p.h, a: 0 },
            { x: p.x, y: p.y, a: 1, duration: 0.55 * dur, delay: (0.4 + Math.min(k, 60) * 0.018) * dur, ease: "power3.out", onUpdate: touch },
          );
        });
      touch();
      shown = new Set(target);
      cv.setAttribute(
        "aria-label",
        isOpening
          ? `A wall of ${ALL.length} card illustrations from the sample deck`
          : `Mana curve of the sample deck at version ${V[i].n}: ${V[i].cards.filter((n) => !isLand(n)).length} spells, average mana value ${avgOf(i).toFixed(2)}`,
      );

      // The chart's labels and average line only show with the chart. overwrite cancels a show still waiting to start.
      gsap.to(bits, { autoAlpha: isOpening ? 0 : 1, duration: (isOpening ? 0.2 : 0.4) * dur, delay: (isOpening ? 0 : fromWall ? 1.1 : 0.5) * dur, overwrite: true });
      if (!isOpening) {
        avg.querySelector("span")!.textContent = "avg " + avgOf(i).toFixed(2);
        gsap.to(avg, { x: avgX(avgOf(i)), duration: 0.8 * dur, delay: 0.3 * dur, ease: "power3.inOut", overwrite: "auto" });
      }

      // The words: the opening, or the version panel. What must end hidden gets its own tween, so a killed timeline
      // never strands it half faded.
      sideTl?.kill();
      sideTl = gsap.timeline();
      if (isOpening) {
        gsap.to(panel, { autoAlpha: 0, y: 20, duration: 0.3 * dur, overwrite: true });
        sideTl.fromTo([opening, wallcap], { autoAlpha: 0, y: -20 }, { autoAlpha: 1, y: 0, duration: 0.55 * dur, ease: "power3.out" }, 0.25 * dur);
        cap.innerHTML = CAP_DEFAULT;
      } else {
        markRail(i);
        gsap.to([opening, wallcap], { autoAlpha: 0, y: -40, duration: 0.4 * dur, ease: "power2.in", overwrite: true });
        if (cur <= 0) {
          fillPanel(i);
          sideTl.fromTo(panel, { autoAlpha: 0, y: 30 }, { autoAlpha: 1, y: 0, duration: 0.55 * dur, ease: "power3.out" }, (fromWall ? 1.15 : 0.45) * dur);
        } else {
          gsap.set(panel, { autoAlpha: 1, y: 0 });
          sideTl
            .to(body, { autoAlpha: 0, y: -10, duration: 0.18 * dur, ease: "power2.in", onComplete: () => fillPanel(i) })
            .fromTo(body, { autoAlpha: 0, y: 14 }, { autoAlpha: 1, y: 0, duration: 0.4 * dur, ease: "power3.out" });
        }
      }
      cur = step;
    }

    // Build.
    sizeCanvas();
    measure();
    drawRail();
    cap.innerHTML = CAP_DEFAULT;
    const STEPS = N;
    let st: ScrollTrigger | null = null;
    render(0, false);
    const intro: gsap.core.Tween[] = [];
    if (!reduce) {
      // First paint: the headline rises, then the wall fills in a diagonal wave.
      const pos = wallLayout(), cols = G.wall.x1 - G.wall.x0 > 900 ? 14 : 7;
      wallOrder.forEach((n, k) =>
        intro.push(gsap.fromTo(T[n], { a: 0, y: pos[n].y + 24 }, { a: 1, y: pos[n].y, duration: 0.7, delay: 0.35 + ((k % cols) + Math.floor(k / cols)) * 0.035, ease: "power3.out", onUpdate: touch })),
      );
      // fromTo, not from: in development React runs this effect twice, and a killed `from` leaves its start values
      // behind, which the second run would read as the end state and leave the headline hidden.
      intro.push(gsap.fromTo(el.querySelectorAll(".opening h1, .opening .row > *"), { y: 28, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.8, stagger: 0.09, ease: "power3.out" }));
      intro.push(gsap.fromTo(wallcap, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.6, delay: 1.2 }));
      st = ScrollTrigger.create({
        trigger: el,
        start: "top top",
        end: () => "+=" + Math.round(innerHeight * 0.55 * STEPS),
        pin: true,
        anticipatePin: 1,
        snap: { snapTo: 1 / STEPS, duration: { min: 0.2, max: 0.45 }, delay: 0.08, ease: "power1.inOut" },
        onUpdate: (self) => {
          const s = Math.round(self.progress * STEPS);
          if (s !== cur) render(s, true);
        },
      });
    }
    const jump = (step: number) => {
      if (!st) {
        render(step, false);
        return;
      }
      window.scrollTo({ top: st.start + (step / STEPS) * (st.end - st.start), behavior: "smooth" });
    };
    const onRail = (e: Event) => {
      const hit = (e.target as Element).closest<SVGElement>(".hit");
      if (!hit) return;
      if (e instanceof KeyboardEvent && e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      jump(Number(hit.dataset.i) + 1);
    };
    rail.addEventListener("click", onRail);
    rail.addEventListener("keydown", onRail);
    const onKey = (e: KeyboardEvent) => {
      if (cur < 1 || !st || (e.target as HTMLElement | null)?.closest("input, textarea, select")) return;
      if (e.key === "ArrowRight" && cur < STEPS) {
        e.preventDefault();
        jump(cur + 1);
      }
      if (e.key === "ArrowLeft" && cur > 1) {
        e.preventDefault();
        jump(cur - 1);
      }
    };
    addEventListener("keydown", onKey);
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        sizeCanvas();
        measure();
        drawRail();
        const s = cur;
        cur = -2;
        render(Math.max(s, 0), false);
      }, 150);
    };
    addEventListener("resize", onResize);

    return () => {
      clearTimeout(resizeTimer);
      removeEventListener("resize", onResize);
      removeEventListener("keydown", onKey);
      rail.removeEventListener("click", onRail);
      rail.removeEventListener("keydown", onRail);
      cv.removeEventListener("pointermove", onMove);
      cv.removeEventListener("pointerleave", onLeave);
      changes.removeEventListener("mouseover", onNameOver);
      changes.removeEventListener("mouseout", onNameOver);
      gsap.ticker.remove(draw);
      st?.kill();
      sideTl?.kill();
      intro.forEach((t) => t.kill());
      Object.values(T).forEach((t) => gsap.killTweensOf(t));
      gsap.killTweensOf([opening, wallcap, panel, body, avg, ...Array.from(bits)]);
      images.forEach((img) => (img.onload = null));
    };
  }, []);

  return (
    <section ref={root} className="story" aria-label="Every deck has a history">
      <div className="frame">
        <canvas className="cv" role="img" aria-label="" />
        <div className="opening">
          <h1>Every deck has a history.</h1>
          <div className="row">
            <p>Save every version of your Commander deck and see what each change did to it.</p>
            <div className="ctas">
              <Link href="/register" className="press inline-flex min-h-11 items-center whitespace-nowrap rounded-full bg-accent px-7 text-base font-bold text-on-accent">
                Start a deck
              </Link>
              <Link href="/explore" className="pill inline-flex min-h-11 items-center whitespace-nowrap rounded-full border border-ink px-7 text-base font-medium">
                Browse shared decks
              </Link>
            </div>
          </div>
        </div>
        <p className="wallcap font-mono">Every card one deck has held, across seven versions</p>
        <div className="left">
          <div className="panel" aria-live="polite">
            <svg className="rail" role="group" aria-label="Versions" />
            <div className="pbody">
              <div className="meta font-mono">
                <span className="v pv" />
                <span className="pdate" />
                <span className="pbranch" />
              </div>
              <h2 className="note pnote" />
              <div className="stats pstats font-mono" />
              <dl className="changes pchanges" />
            </div>
          </div>
        </div>
        <figure className="chart">
          <div className="stage">
            <div className="avg chartbits font-mono">
              <span />
            </div>
            <div className="axis chartbits font-mono" />
          </div>
          <figcaption className="cap chartbits font-mono" />
        </figure>
      </div>
    </section>
  );
}
