const LATEX_SYMBOLS: ReadonlyArray<[RegExp, string]> = [
  [/\\alpha(?![A-Za-z])/g, "α"],
  [/\\beta(?![A-Za-z])/g, "β"],
  [/\\gamma(?![A-Za-z])/g, "γ"],
  [/\\delta(?![A-Za-z])/g, "δ"],
  [/\\Delta(?![A-Za-z])/g, "Δ"],
  [/\\epsilon(?![A-Za-z])/g, "ε"],
  [/\\theta(?![A-Za-z])/g, "θ"],
  [/\\lambda(?![A-Za-z])/g, "λ"],
  [/\\mu(?![A-Za-z])/g, "μ"],
  [/\\pi(?![A-Za-z])/g, "π"],
  [/\\sigma(?![A-Za-z])/g, "σ"],
  [/\\Sigma(?![A-Za-z])/g, "Σ"],
  [/\\omega(?![A-Za-z])/g, "ω"],
  [/\\Omega(?![A-Za-z])/g, "Ω"],
  [/\\infty(?![A-Za-z])/g, "∞"],
  [/\\sum(?![A-Za-z])/g, "∑"],
  [/\\prod(?![A-Za-z])/g, "∏"],
  [/\\int(?![A-Za-z])/g, "∫"],
  [/\\partial(?![A-Za-z])/g, "∂"],
  [/\\nabla(?![A-Za-z])/g, "∇"],
  [/\\pm(?![A-Za-z])/g, "±"],
  [/\\times(?![A-Za-z])/g, "×"],
  [/\\cdot(?![A-Za-z])/g, "·"],
  [/\\div(?![A-Za-z])/g, "÷"],
  [/\\le(?:q)?(?![A-Za-z])/g, "≤"],
  [/\\ge(?:q)?(?![A-Za-z])/g, "≥"],
  [/\\ne(?:q)?(?![A-Za-z])/g, "≠"],
  [/\\approx(?![A-Za-z])/g, "≈"],
  [/\\equiv(?![A-Za-z])/g, "≡"],
  [/\\to(?![A-Za-z])|\\rightarrow(?![A-Za-z])/g, "→"],
  [/\\leftarrow(?![A-Za-z])/g, "←"],
  [/\\Rightarrow(?![A-Za-z])/g, "⇒"],
  [/\\in(?![A-Za-z])/g, "∈"],
  [/\\notin(?![A-Za-z])/g, "∉"],
  [/\\subset(?![A-Za-z])/g, "⊂"],
  [/\\forall(?![A-Za-z])/g, "∀"],
  [/\\exists(?![A-Za-z])/g, "∃"],
  [/\\text\{([^}]+)\}/g, "$1"],
  [/\\mathrm\{([^}]+)\}/g, "$1"],
  [/\\left|\\right/g, ""],
];

const SUP_MAP: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  "=": "⁼",
  "(": "⁽",
  ")": "⁾",
  n: "ⁿ",
  i: "ⁱ",
};

const SUB_MAP: Record<string, string> = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  "+": "₊",
  "-": "₋",
  "=": "₌",
  a: "ₐ",
  e: "ₑ",
  h: "ₕ",
  i: "ᵢ",
  j: "ⱼ",
  k: "ₖ",
  l: "ₗ",
  m: "ₘ",
  n: "ₙ",
  o: "ₒ",
  p: "ₚ",
  r: "ᵣ",
  s: "ₛ",
  t: "ₜ",
  u: "ᵤ",
  v: "ᵥ",
  x: "ₓ",
};

function expandBraceMacro(
  src: string,
  macro: string,
  arity: 1 | 2,
  render: (...args: string[]) => string,
): string {
  let out = src;
  for (let guard = 0; guard < 12; guard += 1) {
    const idx = out.indexOf(macro);
    if (idx < 0) break;
    let cursor = idx + macro.length;
    const args: string[] = [];
    for (let a = 0; a < arity; a += 1) {
      while (cursor < out.length && out[cursor] === " ") cursor += 1;
      if (out[cursor] !== "{") break;
      let depth = 0;
      const start = cursor + 1;
      let end = -1;
      for (let i = cursor; i < out.length; i += 1) {
        if (out[i] === "{") depth += 1;
        else if (out[i] === "}") {
          depth -= 1;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      if (end < 0) break;
      args.push(out.slice(start, end));
      cursor = end + 1;
    }
    if (args.length !== arity) break;
    out = out.slice(0, idx) + render(...args) + out.slice(cursor);
  }
  return out;
}

export function formatLatexToUnicode(tex: string): string {
  let out = tex.trim();
  out = out.replace(
    /\\begin\{[bpv]?matrix\}([\s\S]*?)\\end\{[bpv]?matrix\}/g,
    (_, body: string) =>
      `[ ${body
        .split("\\\\")
        .map((r) => r.trim().replace(/\s*&\s*/g, ", "))
        .filter(Boolean)
        .join(" ; ")} ]`,
  );
  out = expandBraceMacro(out, "\\frac", 2, (num, den) => `(${num}) / (${den})`);
  out = expandBraceMacro(out, "\\sqrt", 1, (rad) => `√(${rad})`);
  for (const [re, rep] of LATEX_SYMBOLS) out = out.replace(re, rep);
  out = out.replace(/\^\{([0-9+\-=()ni]+)\}/g, (_, g: string) =>
    g
      .split("")
      .map((c) => SUP_MAP[c] ?? c)
      .join(""),
  );
  out = out.replace(/\^([0-9ni])/g, (_, c: string) => SUP_MAP[c] ?? `^${c}`);
  out = out.replace(/_\{([0-9+\-=aehijklmnoprstuvx]+)\}/g, (_, g: string) =>
    g
      .split("")
      .map((c) => SUB_MAP[c] ?? c)
      .join(""),
  );
  out = out.replace(/_([0-9aehijklmnoprstuvx])/g, (_, c: string) => SUB_MAP[c] ?? `_${c}`);
  return out.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

interface MermaidPalette {
  bg: string;
  nodeFill: string;
  nodeStroke: string;
  nodeAltFill: string;
  nodeAltStroke: string;
  text: string;
  muted: string;
  edge: string;
  labelBg: string;
  groupStroke: string;
}

function paletteFor(theme: "dark" | "light"): MermaidPalette {
  if (theme === "light") {
    return {
      bg: "#f8fafc",
      nodeFill: "#ffffff",
      nodeStroke: "#2563eb",
      nodeAltFill: "#eff6ff",
      nodeAltStroke: "#7c3aed",
      text: "#0f172a",
      muted: "#475569",
      edge: "#3b82f6",
      labelBg: "#f1f5f9",
      groupStroke: "#cbd5e1",
    };
  }
  return {
    bg: "#0d111a",
    nodeFill: "#162033",
    nodeStroke: "#3b82f6",
    nodeAltFill: "#1f1b38",
    nodeAltStroke: "#8b5cf6",
    text: "#f8fafc",
    muted: "#94a3b8",
    edge: "#60a5fa",
    labelBg: "#0f172a",
    groupStroke: "#334155",
  };
}

type FlowNodeShape = "rect" | "round" | "diamond";

/**
 * Self-hosted topological Mermaid SVG renderer (zero external CDN dependencies).
 * Supports `flowchart`/`graph` (DAG BFS layering, Bezier curves, diamond/pill shapes, dark/light)
 * and `sequenceDiagram` (with `alt`/`else`/`end` blocks).
 */
export function renderMermaidToSvg(code: string, theme: "dark" | "light" = "dark"): string | null {
  const lines = code
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("%%"));
  if (lines.length === 0) return null;
  const header = lines[0]!;
  const pal = paletteFor(theme);

  if (/^sequenceDiagram\b/i.test(header)) {
    const actors: string[] = [];
    const ensureActor = (name: string) => {
      const clean = name.trim();
      if (clean && !actors.includes(clean)) actors.push(clean);
      return clean;
    };
    const steps: Array<
      | { kind: "msg"; from: string; to: string; label: string; dashed: boolean }
      | { kind: "frame"; tag: string; label: string }
    > = [];
    for (const ln of lines.slice(1)) {
      const pMatch = /^participant\s+(.+?)(?:\s+as\s+(.+))?$/i.exec(ln);
      if (pMatch) {
        ensureActor(pMatch[2] ?? pMatch[1]!);
        continue;
      }
      const fMatch = /^(alt|else|opt|loop)\s*(.*)$/i.exec(ln);
      if (fMatch) {
        steps.push({
          kind: "frame",
          tag: fMatch[1]!.toUpperCase(),
          label: (fMatch[2] ?? "").trim(),
        });
        continue;
      }
      if (/^end$/i.test(ln)) continue;
      const mMatch = /^([^:\->]+?)\s*(--?>?>?)\s*([^:]+?)\s*:\s*(.+)$/.exec(ln);
      if (mMatch) {
        const from = ensureActor(mMatch[1]!);
        const to = ensureActor(mMatch[3]!);
        steps.push({
          kind: "msg",
          from,
          to,
          label: mMatch[4]!.trim().slice(0, 44),
          dashed: mMatch[2]!.startsWith("--"),
        });
      }
    }
    if (actors.length === 0) return null;
    const colW = 164;
    const padX = 28;
    const width = Math.max(380, actors.length * colW + padX * 2);
    const height = Math.max(168, 94 + steps.length * 42);
    const xOf = (a: string) => padX + actors.indexOf(a) * colW + colW / 2;
    const actorBoxes = actors
      .map((a) => {
        const cx = xOf(a);
        return `<rect x="${cx - 58}" y="14" width="116" height="32" rx="8" fill="${pal.nodeFill}" stroke="${pal.nodeStroke}" stroke-width="1.5"/><text x="${cx}" y="34" text-anchor="middle" fill="${pal.text}" font-size="12" font-weight="600">${escapeXml(a.slice(0, 16))}</text><line x1="${cx}" y1="46" x2="${cx}" y2="${height - 16}" stroke="${pal.groupStroke}" stroke-dasharray="4 4" stroke-width="1.2"/>`;
      })
      .join("");
    const stepSvg = steps
      .map((s, i) => {
        const y = 76 + i * 40;
        if (s.kind === "frame") {
          return `<rect x="14" y="${y - 16}" width="${width - 28}" height="24" rx="5" fill="${pal.nodeAltFill}" stroke="${pal.nodeAltStroke}" stroke-dasharray="3 3" stroke-width="1"/><text x="24" y="${y}" fill="${pal.muted}" font-size="10.5" font-weight="600">${escapeXml(s.tag)}${s.label ? `: ${escapeXml(s.label.slice(0, 38))}` : ""}</text>`;
        }
        const x1 = xOf(s.from);
        const x2 = xOf(s.to);
        const mid = (x1 + x2) / 2;
        const dash = s.dashed ? ' stroke-dasharray="5 3"' : "";
        return `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="${pal.edge}" stroke-width="1.7"${dash} marker-end="url(#arr)"/><text x="${mid}" y="${y - 7}" text-anchor="middle" fill="${pal.muted}" font-size="11">${escapeXml(s.label)}</text>`;
      })
      .join("");
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" style="width:100%;max-width:${width}px;height:auto;font-family:system-ui,sans-serif;background:${pal.bg}"><defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${pal.edge}"/></marker></defs>${actorBoxes}${stepSvg}</svg>`;
  }

  const flowMatch = /^(?:flowchart|graph)\s+(TD|TB|LR|RL)\b/i.exec(header);
  if (!flowMatch) return null;
  const horizontal = flowMatch[1]!.toUpperCase() === "LR" || flowMatch[1]!.toUpperCase() === "RL";
  const nodes = new Map<string, { label: string; shape: FlowNodeShape }>();
  const edges: Array<{ from: string; to: string; label: string }> = [];
  const parseNode = (raw: string): string => {
    const m = /^([A-Za-z0-9_-]+)(?:\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})?/.exec(raw.trim());
    if (!m) return raw.trim();
    const id = m[1]!;
    const shape: FlowNodeShape = m[4] ? "diamond" : m[3] ? "round" : "rect";
    const label = (m[2] ?? m[3] ?? m[4] ?? id).replace(/^["']|["']$/g, "").trim();
    const existing = nodes.get(id);
    if (!existing || (existing.label === id && label !== id)) {
      nodes.set(id, { label: label.slice(0, 26), shape });
    }
    return id;
  };
  for (const ln of lines.slice(1)) {
    if (/^(subgraph|end|style|classDef|class)\b/i.test(ln)) continue;
    const eMatch = /^(.+?)\s*(?:--(?:>|[^>]*-->)|==>|-\.->)\s*(?:\|([^|]+)\|\s*)?(.+)$/.exec(ln);
    if (eMatch) {
      const from = parseNode(eMatch[1]!);
      const to = parseNode(eMatch[3]!);
      edges.push({ from, to, label: (eMatch[2] ?? "").trim().slice(0, 18) });
    }
  }
  const nodeIds = Array.from(nodes.keys());
  if (nodeIds.length === 0) return null;

  // Topological BFS layering so branching DAGs lay out cleanly without cross-row diagonals
  const inDegree = new Map<string, number>(nodeIds.map((id) => [id, 0]));
  const adj = new Map<string, string[]>(nodeIds.map((id) => [id, []]));
  for (const e of edges) {
    if (e.from !== e.to) {
      adj.get(e.from)?.push(e.to);
      inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
    }
  }
  const layerOf = new Map<string, number>();
  const queue = nodeIds.filter((id) => (inDegree.get(id) ?? 0) === 0);
  if (queue.length === 0) queue.push(nodeIds[0]!);
  for (const r of queue) layerOf.set(r, 0);
  const visited = new Set<string>(queue);
  for (let qi = 0; qi < queue.length; qi += 1) {
    const cur = queue[qi]!;
    const curL = layerOf.get(cur) ?? 0;
    for (const nxt of adj.get(cur) ?? []) {
      const nextL = Math.max(layerOf.get(nxt) ?? 0, curL + 1);
      if (nextL <= nodeIds.length) layerOf.set(nxt, nextL);
      if (!visited.has(nxt)) {
        visited.add(nxt);
        queue.push(nxt);
      }
    }
  }
  for (const id of nodeIds) {
    if (!layerOf.has(id)) layerOf.set(id, 0);
  }
  const byLayer = new Map<number, string[]>();
  for (const id of nodeIds) {
    const l = layerOf.get(id) ?? 0;
    const arr = byLayer.get(l) ?? [];
    arr.push(id);
    byLayer.set(l, arr);
  }
  const layerCount = Math.max(...Array.from(byLayer.keys())) + 1;
  const maxPerLayer = Math.max(...Array.from(byLayer.values()).map((a) => a.length));

  const boxW = 156;
  const boxH = 42;
  const mainGap = 52;
  const crossGap = 24;
  const pad = 24;
  const pos = new Map<string, { x: number; y: number }>();

  const totalMain = pad * 2 + layerCount * (horizontal ? boxW : boxH) + (layerCount - 1) * mainGap;
  const totalCross =
    pad * 2 + maxPerLayer * (horizontal ? boxH : boxW) + (maxPerLayer - 1) * crossGap;
  const width = Math.max(360, horizontal ? totalMain : totalCross);
  const height = Math.max(120, horizontal ? totalCross : totalMain);

  for (let l = 0; l < layerCount; l += 1) {
    const group = byLayer.get(l) ?? [];
    const groupSpan =
      group.length * (horizontal ? boxH : boxW) + Math.max(0, group.length - 1) * crossGap;
    const crossOffset = ((horizontal ? height : width) - groupSpan) / 2;
    group.forEach((id, idx) => {
      if (horizontal) {
        pos.set(id, {
          x: pad + l * (boxW + mainGap),
          y: crossOffset + idx * (boxH + crossGap),
        });
      } else {
        pos.set(id, {
          x: crossOffset + idx * (boxW + crossGap),
          y: pad + l * (boxH + mainGap),
        });
      }
    });
  }

  const edgesSvg = edges
    .map((e) => {
      const a = pos.get(e.from);
      const b = pos.get(e.to);
      if (!a || !b) return "";
      const x1 = horizontal ? a.x + boxW : a.x + boxW / 2;
      const y1 = horizontal ? a.y + boxH / 2 : a.y + boxH;
      const x2 = horizontal ? b.x : b.x + boxW / 2;
      const y2 = horizontal ? b.y + boxH / 2 : b.y;
      const cx1 = horizontal ? x1 + (x2 - x1) * 0.45 : x1;
      const cy1 = horizontal ? y1 : y1 + (y2 - y1) * 0.45;
      const cx2 = horizontal ? x2 - (x2 - x1) * 0.45 : x2;
      const cy2 = horizontal ? y2 : y2 - (y2 - y1) * 0.45;
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const lbl = e.label
        ? `<rect x="${mx - e.label.length * 3.4 - 6}" y="${my - 10}" width="${e.label.length * 6.8 + 12}" height="18" rx="4" fill="${pal.labelBg}"/><text x="${mx}" y="${my + 3}" text-anchor="middle" fill="${pal.muted}" font-size="10.5">${escapeXml(e.label)}</text>`
        : "";
      return `<path d="M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}" fill="none" stroke="${pal.edge}" stroke-width="1.8" marker-end="url(#farr)"/>${lbl}`;
    })
    .join("");

  const nodesSvg = nodeIds
    .map((id) => {
      const p = pos.get(id)!;
      const info = nodes.get(id)!;
      const cx = p.x + boxW / 2;
      const cy = p.y + boxH / 2;
      if (info.shape === "diamond") {
        const pts = `${cx},${p.y - 4} ${p.x + boxW + 4},${cy} ${cx},${p.y + boxH + 4} ${p.x - 4},${cy}`;
        return `<polygon points="${pts}" fill="${pal.nodeAltFill}" stroke="${pal.nodeAltStroke}" stroke-width="1.6"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" fill="${pal.text}" font-size="11.5" font-weight="600">${escapeXml(info.label)}</text>`;
      }
      const rx = info.shape === "round" ? boxH / 2 : 10;
      return `<rect x="${p.x}" y="${p.y}" width="${boxW}" height="${boxH}" rx="${rx}" fill="${pal.nodeFill}" stroke="${pal.nodeStroke}" stroke-width="1.6"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" fill="${pal.text}" font-size="12" font-weight="600">${escapeXml(info.label)}</text>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" style="width:100%;max-width:${width}px;height:auto;font-family:system-ui,sans-serif;background:${pal.bg}"><defs><marker id="farr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${pal.edge}"/></marker></defs>${edgesSvg}${nodesSvg}</svg>`;
}

/**
 * Self-hosted procedural SVG concept generator for `/imagine` fallback when no external
 * image-generation API key is configured. Produces deterministic, theme-clean vector visuals.
 */
export function generateProceduralSvgArt(prompt: string, theme: "dark" | "light" = "dark"): string {
  const clean = prompt.trim().slice(0, 72) || "Корпоративная AI-концепция LSM.Comms";
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i += 1) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hueA = Math.abs(hash) % 360;
  const hueB = (hueA + 48) % 360;
  const bg = theme === "light" ? "#f8fafc" : "#0b1120";
  const fg = theme === "light" ? "#0f172a" : "#f8fafc";
  const sub = theme === "light" ? "#475569" : "#94a3b8";
  const nodes = Array.from({ length: 6 }, (_, i) => {
    const angle = (i / 6) * Math.PI * 2 + ((hash >>> i) % 10) * 0.04;
    const x = Math.round(320 + Math.cos(angle) * 145);
    const y = Math.round(145 + Math.sin(angle) * 72);
    return { x, y, r: 10 + ((hash >>> (i + 3)) % 14) };
  });
  const links = nodes
    .map((n, i) => {
      const next = nodes[(i + 1) % nodes.length]!;
      return `<line x1="${n.x}" y1="${n.y}" x2="${next.x}" y2="${next.y}" stroke="hsla(${hueA},85%,65%,0.42)" stroke-width="1.5"/>`;
    })
    .join("");
  const orbs = nodes
    .map(
      (n, i) =>
        `<circle cx="${n.x}" cy="${n.y}" r="${n.r}" fill="hsla(${i % 2 === 0 ? hueA : hueB},82%,62%,0.25)" stroke="hsla(${i % 2 === 0 ? hueA : hueB},85%,68%,0.85)" stroke-width="1.6"/>`,
    )
    .join("");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 310" style="width:100%;height:auto;font-family:system-ui,sans-serif">`,
    `<defs>`,
    `<radialGradient id="g1" cx="35%" cy="35%" r="75%"><stop offset="0%" stop-color="hsla(${hueA},85%,60%,0.32)"/><stop offset="100%" stop-color="${bg}"/></radialGradient>`,
    `<linearGradient id="g2" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="hsl(${hueA},85%,62%)"/><stop offset="100%" stop-color="hsl(${hueB},82%,58%)"/></linearGradient>`,
    `</defs>`,
    `<rect width="640" height="310" rx="16" fill="${bg}"/>`,
    `<rect width="640" height="310" rx="16" fill="url(#g1)"/>`,
    `<g opacity="0.16" stroke="${sub}" stroke-width="0.6">${Array.from({ length: 12 }, (_, i) => `<line x1="${i * 56}" y1="0" x2="${i * 56}" y2="310"/>`).join("")}${Array.from({ length: 6 }, (_, i) => `<line x1="0" y1="${i * 56}" x2="640" y2="${i * 56}"/>`).join("")}</g>`,
    links,
    orbs,
    `<circle cx="320" cy="145" r="36" fill="url(#g2)" opacity="0.92"/>`,
    `<circle cx="320" cy="145" r="52" fill="none" stroke="url(#g2)" stroke-width="1.5" stroke-dasharray="5 5" opacity="0.7"/>`,
    `<text x="320" y="151" text-anchor="middle" fill="#ffffff" font-size="14" font-weight="700">AI</text>`,
    `<rect x="24" y="236" width="592" height="54" rx="12" fill="${theme === "light" ? "rgba(255,255,255,0.88)" : "rgba(15,23,42,0.82)"}" stroke="hsla(${hueA},70%,60%,0.35)"/>`,
    `<text x="42" y="259" fill="${fg}" font-size="13.5" font-weight="700">${escapeXml(clean)}</text>`,
    `<text x="42" y="278" fill="${sub}" font-size="11">Плюшкин Visual Studio · векторный превью (SVG) · скачайте или уточните детали</text>`,
    `</svg>`,
  ].join("");
}
