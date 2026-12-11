import type { Game, GameNode, Goto } from "@oyun/schema";

/**
 * Story map: only nodes the player has seen, joined by the steps actually
 * taken. Rows come from the distance to the start in the full graph, which
 * places nodes without revealing anything unseen.
 */

function targets(goto: Goto): string[] {
  return typeof goto === "string" ? [goto] : [...goto.cases.map((c) => c.to), goto.else];
}

export function exitsOf(node: GameNode): string[] {
  if (node.type === "ending") return [];
  const i = node.interaction;
  switch (i.type) {
    case "choice":
      return i.options.flatMap((o) => targets(o.next));
    case "freeText":
      return i.intents.flatMap((o) => targets(o.next));
    case "explore":
      return targets(i.exit.next);
    case "continue":
      return targets(i.next);
  }
}

export function depths(game: Game): Map<string, number> {
  const byId = new Map(game.nodes.map((n) => [n.id, n]));
  const depth = new Map<string, number>([[game.start, 0]]);
  const queue = [game.start];
  while (queue.length) {
    const id = queue.shift()!;
    const node = byId.get(id);
    if (!node) continue;
    for (const to of exitsOf(node)) {
      if (!depth.has(to)) {
        depth.set(to, depth.get(id)! + 1);
        queue.push(to);
      }
    }
  }
  return depth;
}

export interface MapInput {
  game: Game;
  depth: Map<string, number>;
  seen: readonly string[];
  edges: readonly string[];
  path: readonly string[];
  current: string;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function renderMap(input: MapInput, width: number): string {
  const { game, depth, seen, edges, path, current } = input;
  const byId = new Map(game.nodes.map((n) => [n.id, n]));
  const rows = new Map<number, string[]>();
  for (const id of seen) {
    const d = depth.get(id) ?? 0;
    if (!rows.has(d)) rows.set(d, []);
    rows.get(d)!.push(id);
  }
  const rowKeys = [...rows.keys()].sort((a, b) => a - b);
  const rowGap = 76;
  const top = 28;
  const pos = new Map<string, { x: number; y: number }>();
  rowKeys.forEach((d, r) => {
    const ids = rows.get(d)!;
    ids.forEach((id, i) => {
      const x = ((i + 1) / (ids.length + 1)) * width;
      pos.set(id, { x, y: top + r * rowGap });
    });
  });
  const height = top * 2 + Math.max(0, rowKeys.length - 1) * rowGap + 24;
  const onPath = new Set(path);
  const pathEdges = new Set(path.slice(1).map((to, i) => `${path[i]}>${to}`));

  const lines = edges
    .map((e) => {
      const [a, b] = e.split(">");
      const pa = pos.get(a!);
      const pb = pos.get(b!);
      if (!pa || !pb) return "";
      const live = pathEdges.has(e);
      const my = (pa.y + pb.y) / 2;
      return `<path class="map-edge${live ? " is-live" : ""}" d="M${pa.x},${pa.y} C${pa.x},${my} ${pb.x},${my} ${pb.x},${pb.y}"/>`;
    })
    .join("");

  const nodes = seen
    .map((id) => {
      const p = pos.get(id);
      const node = byId.get(id);
      if (!p || !node) return "";
      const cls = ["map-node", onPath.has(id) ? "is-path" : "is-past", id === current ? "is-here" : "", node.type === "ending" ? "is-end" : ""].join(" ");
      const shape =
        node.type === "ending"
          ? `<rect x="-6" y="-6" width="12" height="12" transform="rotate(45)"/>`
          : `<circle r="6"/>`;
      const title = node.title.length > 22 ? `${node.title.slice(0, 21)}…` : node.title;
      const anchor = p.x > width * 0.62 ? "end" : p.x < width * 0.38 ? "start" : "middle";
      const dx = anchor === "end" ? -12 : anchor === "start" ? 12 : 0;
      const dy = anchor === "middle" ? 24 : 4;
      return `<g class="${cls}" transform="translate(${p.x},${p.y})">${id === current ? '<circle class="map-ring" r="12"/>' : ""}${shape}<text x="${dx}" y="${dy}" text-anchor="${anchor}">${esc(title)}</text></g>`;
    })
    .join("");

  return `<svg class="map" viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img" aria-label="Gördüğün sahneler">${lines}${nodes}</svg>`;
}
