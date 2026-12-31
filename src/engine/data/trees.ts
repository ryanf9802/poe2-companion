// The passive tree and the atlas tree as graphs (decision 0022): which passive is connected to which, so routes are counted in code and never by
// the model. The graphs come from the export's passive_skill_trees files (the `groups` list each passive's connections). They are stored in the
// tables file in a compact form and rebuilt into maps when the tables load.

/** A node as stored: [hash, name, kind, area, oracleOnly (0/1), connected hashes]. `area` is the ascendancy (main tree) or the atlas subtree. */
export type StoredNode = [number, string, string, string, 0 | 1, number[], (0 | 1)?];

export interface StoredTree {
  /** Where a route can start: a class (main tree) or a subtree's start (atlas). The six starts of the main tree are each shared by two classes: `classes` lists every class whose ascendancies hang off it. */
  roots: Array<{ hash: number; name: string; classes?: string[] }>;
  nodes: StoredNode[];
}

export interface RawTreeNode {
  hash: number;
  id?: string;
  name?: string;
  ascendancy?: string;
  is_keystone?: boolean;
  is_notable?: boolean;
  is_jewel_socket?: boolean;
  is_multiple_choice?: boolean;
  is_multiple_choice_option?: boolean;
  is_ascendancy_starting_node?: boolean;
  is_atlas_root?: boolean;
  is_free?: boolean;
  atlas_subtree?: { id?: string };
  /** The picks of a choice, by hash. They are passives of their own in the export, but are not placed in the tree. */
  variants?: number[];
}

export interface RawTree {
  passives: Record<string, RawTreeNode>;
  groups: Record<string, { passives: Array<{ hash: number; connections: number[] }> }>;
  roots: number[];
}

/** Every connection of the tree, both ways (the export lists each one once). */
export function adjacency(tree: RawTree): Map<number, Set<number>> {
  const adj = new Map<number, Set<number>>();
  const link = (a: number, b: number): void => {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };
  for (const g of Object.values(tree.groups)) for (const p of g.passives) for (const c of p.connections) if (tree.passives[String(c)] && tree.passives[String(p.hash)]) link(p.hash, c);
  return adj;
}

/** What a node is called in a route when it has no name (a plain connecting point of an ascendancy). */
export const UNNAMED = "(unnamed connecting passive)";

export interface TreeNode {
  hash: number;
  name: string;
  kind: string;
  area: string;
  oracle: boolean;
  /** Costs no point to take: some ascendancy passives are free (the weapon masteries), and the options of a choice. */
  free: boolean;
  links: number[];
}

export interface RouteOptions {
  /** Oracle-only passives can be walked through (the player is an Oracle). */
  oracle?: boolean;
}

export interface Route {
  from: string;
  to: string;
  /** The nodes to allocate after the start, in order, the target last. Free ones are in it, marked `free`. */
  steps: TreeNode[];
  /** What the route costs: the steps that aren't free. */
  points: number;
  /** The target's area is an ascendancy: the steps cost ascendancy points, not passive points. */
  ascendancy: string | undefined;
}

const SPECIAL_KINDS = new Set(["notable", "keystone", "choice", "choice option"]);

export class TreeRoutes {
  readonly nodes = new Map<number, TreeNode>();
  private readonly byName = new Map<string, TreeNode[]>();
  readonly roots: Array<{ hash: number; name: string; classes?: string[] }>;

  constructor(
    stored: StoredTree,
    private readonly norm: (s: string) => string,
    /** The atlas: its subtrees are one connected tree, so a route may cross from one area to another. */
    private readonly anyArea = false,
  ) {
    this.roots = stored.roots;
    for (const [hash, name, kind, area, oracle, links, free] of stored.nodes) {
      const n: TreeNode = { hash, name, kind, area, oracle: oracle === 1, free: free === 1, links };
      this.nodes.set(hash, n);
      if (name) this.byName.set(norm(name), [...(this.byName.get(norm(name)) ?? []), n]);
    }
  }

  /** Nodes with this name (a small passive such as "Attack Speed" exists in many places). */
  find(name: string): TreeNode[] {
    return this.byName.get(this.norm(name)) ?? [];
  }

  /** The start of a class: by the start's own name, or by any class that shares it (Sorceress starts where Witch does). */
  rootNamed(name: string): { hash: number; name: string; classes?: string[] } | undefined {
    const key = this.norm(name);
    return this.roots.find((r) => this.norm(r.name) === key) ?? this.roots.find((r) => r.classes?.some((c) => this.norm(c) === key));
  }

  /** A node can be walked through when it is in the route's area (the main tree, or one ascendancy), not a class start, and not Oracle-only (unless the player is one). The atlas has one area. */
  private open(n: TreeNode, area: string, o: RouteOptions, start: number): boolean {
    if (n.hash === start) return true;
    if (!this.anyArea && (n.area !== area || this.roots.some((r) => r.hash === n.hash))) return false;
    return !n.oracle || !!o.oracle;
  }

  /**
   * Lowest-cost search from a start: a free passive costs 0 and any other 1 (a point). Returns the visit order (cheapest first), the cost of reaching each
   * node (counting the node itself) and how to trace back.
   */
  private bfs(start: number, area: string, o: RouteOptions, goal?: (n: TreeNode) => boolean): { prev: Map<number, number>; order: number[]; cost: Map<number, number>; hit?: number } {
    const prev = new Map<number, number>([[start, -1]]);
    const cost = new Map<number, number>([[start, 0]]);
    const order: number[] = [];
    const done = new Set<number>();
    let level: number[] = [start];
    let points = 0;
    while (level.length) {
      const next: number[] = [];
      for (let i = 0; i < level.length; i++) {
        const h = level[i]!;
        if (done.has(h) || cost.get(h) !== points) continue;
        done.add(h);
        order.push(h);
        const cur = this.nodes.get(h)!;
        if (h !== start && goal?.(cur)) return { prev, order, cost, hit: h };
        for (const link of cur.links) {
          const n = this.nodes.get(link);
          if (!n || done.has(link) || !this.open(n, area, o, start)) continue;
          const c = points + (n.free ? 0 : 1);
          if (cost.has(link) && cost.get(link)! <= c) continue;
          cost.set(link, c);
          prev.set(link, h);
          (c === points ? level : next).push(link);
        }
      }
      level = next;
      points++;
    }
    return { prev, order, cost };
  }

  private trace(prev: Map<number, number>, end: number): TreeNode[] {
    const out: TreeNode[] = [];
    for (let h = end; h !== -1; h = prev.get(h)!) out.unshift(this.nodes.get(h)!);
    return out;
  }

  /**
   * The shortest route from a start (a class, or a named passive already taken) to a passive. Targets with the same name (small passives) give the nearest one.
   * Inside an ascendancy the start is its start node. Returns undefined when there is no way (an Oracle-only target for someone who isn't an Oracle, say).
   */
  route(from: string, to: string, o: RouteOptions = {}): { route?: Route; why?: string; instances: number } {
    const targets = this.find(to);
    if (!targets.length) return { why: `No passive is named "${to}".`, instances: 0 };
    const startRoot = this.rootNamed(from);
    const startNodes = startRoot ? [this.nodes.get(startRoot.hash)!] : this.find(from);
    if (!startNodes.length) return { why: `No class start or passive is named "${from}".`, instances: targets.length };
    let best: Route | undefined;
    let blocked: string | undefined;
    for (const target of targets) {
      for (const start of startNodes) {
        const area = this.anyArea ? "" : target.area;
        let begin = start;
        // Inside an ascendancy the route starts at its start node: you reach the ascendancy through it.
        if (area) {
          const asc = [...this.nodes.values()].find((n) => n.area === area && n.kind === "ascendancy start");
          if (!asc) continue;
          if (start.area !== area) begin = asc;
        } else if (start.area && !this.anyArea) {
          blocked = `"${from}" is an ascendancy passive: a route from it can't reach the main passive tree.`;
          continue;
        }
        if (target.oracle && !o.oracle) {
          blocked = `${target.name} is Oracle only: only an Oracle with The Unseen Path can take it, so there is no route for anyone else.`;
          continue;
        }
        const { prev, hit } = this.bfs(begin.hash, area, o, (n) => n.hash === target.hash);
        if (hit === undefined) continue;
        const path = this.trace(prev, hit).slice(1);
        const points = path.filter((n) => !n.free).length;
        if (!best || points < best.points || (points === best.points && path.length < best.steps.length)) best = { from: (startRoot && begin === start ? startRoot.name : begin.name) || from, to: target.name, steps: path, points, ascendancy: area || undefined };
      }
    }
    return best ? { route: best, instances: targets.length } : { why: blocked ?? `No route from "${from}" to "${to}" through passives that can be taken.`, instances: targets.length };
  }

  /** Every passive reachable from a start (a class, atlas start or passive) and what each costs to take, cheapest first. For overviews. */
  reachFrom(from: string, o: RouteOptions = {}): Array<{ node: TreeNode; cost: number }> {
    const root = this.rootNamed(from);
    const start = root ? this.nodes.get(root.hash) : this.find(from)[0];
    if (!start) return [];
    const { order, cost } = this.bfs(start.hash, this.anyArea ? "" : start.area, o);
    return order.slice(1).map((h) => ({ node: this.nodes.get(h)!, cost: cost.get(h)! }));
  }

  /**
   * What each passive costs to take when some are already taken (a class start, and the player's own passives when they are known): the cheapest
   * way to each, counting a free passive as nothing. `limit` stops the search past that many points. Used to group and cost build advice (#hook for allocated passives).
   */
  private multiSource(taken: Iterable<number>, o: RouteOptions, limit: number, goal?: number): { prev: Map<number, number>; cost: Map<number, number>; hit?: number } {
    const prev = new Map<number, number>();
    const cost = new Map<number, number>();
    let level: number[] = [];
    for (const h of taken) {
      if (!this.nodes.has(h) || cost.has(h)) continue;
      prev.set(h, -1);
      cost.set(h, 0);
      level.push(h);
    }
    const done = new Set<number>();
    let points = 0;
    while (level.length && points <= limit) {
      const next: number[] = [];
      for (let i = 0; i < level.length; i++) {
        const h = level[i]!;
        if (done.has(h) || cost.get(h) !== points) continue;
        done.add(h);
        if (h === goal) return { prev, cost, hit: h };
        for (const link of this.nodes.get(h)!.links) {
          const n = this.nodes.get(link);
          if (!n || done.has(link) || !this.open(n, "", o, -1)) continue;
          const c = points + (n.free ? 0 : 1);
          if (cost.has(link) && cost.get(link)! <= c) continue;
          cost.set(link, c);
          prev.set(link, h);
          (c === points ? level : next).push(link);
        }
      }
      level = next;
      points++;
    }
    return { prev, cost };
  }

  /** What every passive of the main tree within `limit` points costs from the passives already taken. */
  costsFrom(taken: Iterable<number>, o: RouteOptions = {}, limit = 99): Map<number, number> {
    return this.multiSource(taken, o, limit).cost;
  }

  /** The passives to take, in order, to reach one passive of the main tree from those already taken, and what that costs. Undefined when there is no way. */
  pathFrom(taken: Iterable<number>, to: number, o: RouteOptions = {}): { steps: TreeNode[]; points: number } | undefined {
    const { prev, hit } = this.multiSource(taken, o, 99, to);
    if (hit === undefined) return undefined;
    const steps = this.trace(prev, hit).slice(1);
    return { steps, points: steps.filter((n) => !n.free).length };
  }

  /** The notables and keystones nearest to a passive, with their distance in passives to allocate from it. Nearest first. */
  nearest(name: string, limit: number, o: RouteOptions = {}): { from?: TreeNode; found: Array<{ node: TreeNode; distance: number }>; why?: string; instances: number } {
    const starts = this.find(name);
    if (!starts.length) return { found: [], why: `No passive is named "${name}".`, instances: 0 };
    const start = starts[0]!;
    const { order, cost: dist } = this.bfs(start.hash, this.anyArea ? "" : start.area, o);
    const found = order
      .slice(1)
      .map((h) => this.nodes.get(h)!)
      .filter((n) => SPECIAL_KINDS.has(n.kind) && n.kind !== "choice option")
      .slice(0, limit)
      .map((node) => ({ node, distance: dist.get(node.hash)! }));
    return { from: start, found, instances: starts.length };
  }
}

/**
 * A question about which atlas nodes to take or the way through the atlas tree ("what's the best route on the atlas skill tree"): the first search
 * then puts an overview of the tree in front of the model, and the answer must have looked at the game data.
 */
export function asksAboutAtlasTree(question: string): boolean {
  const q = question.toLowerCase();
  if (!/\batlas\b/.test(q)) return false;
  return /\b(tree|nodes?|passives?|route|path|points?|skill tree)\b/.test(q);
}

/** A question about the passive tree itself (which nodes, what route), as opposed to a single passive. */
export function asksAboutPassiveTree(question: string): boolean {
  const q = question.toLowerCase();
  return /\b(passive|skill) tree\b/.test(q) && /\b(route|path|best|which|take|worth|nodes?|points?|allocate)\b/.test(q);
}
