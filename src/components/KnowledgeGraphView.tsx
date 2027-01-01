import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  FileJson,
  Focus,
  Loader2,
  Maximize2,
  Minus,
  Network,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { api } from "../services/api.ts";
import type { DocumentItem, GraphEdge, GraphNode, OrgRole } from "../types/index.ts";

interface KnowledgeGraphViewProps {
  documents: DocumentItem[];
  userRole: OrgRole;
  onDataChanged: () => void;
  onOpenDocuments?: () => void;
}

type LayoutMode = "force" | "radial" | "cluster" | "hierarchy";
type FocusDepth = "all" | "1" | "2";

interface Point {
  x: number;
  y: number;
}

const CANVAS_W = 1000;
const CANVAS_H = 680;
const CX = CANVAS_W / 2;
const CY = CANVAS_H / 2;

const ENTITY_META: Record<string, { label: string; color: string; softBg: string }> = {
  service: { label: "Service", color: "#2563eb", softBg: "rgba(37, 99, 235, 0.12)" },
  api: { label: "API", color: "#0891b2", softBg: "rgba(8, 145, 178, 0.12)" },
  database: { label: "Database", color: "#7c3aed", softBg: "rgba(124, 58, 237, 0.12)" },
  technology: { label: "Technology", color: "#4f46e5", softBg: "rgba(79, 70, 229, 0.12)" },
  dependency: { label: "Dependency", color: "#d97706", softBg: "rgba(217, 119, 6, 0.12)" },
  team: { label: "Team", color: "#059669", softBg: "rgba(5, 150, 105, 0.12)" },
  person: { label: "Person", color: "#16a34a", softBg: "rgba(22, 163, 74, 0.12)" },
  project: { label: "Project", color: "#ea580c", softBg: "rgba(234, 88, 12, 0.12)" },
  decision: { label: "Decision", color: "#9333ea", softBg: "rgba(147, 51, 234, 0.12)" },
  requirement: { label: "Requirement", color: "#475569", softBg: "rgba(71, 85, 105, 0.12)" },
  incident: { label: "Incident", color: "#dc2626", softBg: "rgba(220, 38, 38, 0.12)" },
  task: { label: "Task", color: "#0d9488", softBg: "rgba(13, 148, 136, 0.12)" },
};

const RELATION_OPTIONS = [
  "all",
  "depends_on",
  "uses",
  "implements",
  "developed_by",
  "maintained_by",
  "related_to",
  "replaced_by",
  "conflicts_with",
  "supersedes",
];

function getEntityMeta(type: string) {
  return ENTITY_META[type] || { label: type, color: "#64748b", softBg: "rgba(100, 116, 139, 0.12)" };
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

function nodeRadius(degree: number): number {
  return Math.min(28, 12 + Math.sqrt(Math.max(1, degree)) * 4.4);
}

function computeLayout(nodes: GraphNode[], edges: GraphEdge[], mode: LayoutMode): Map<string, Point> {
  const pos = new Map<string, Point>();
  if (nodes.length === 0) return pos;

  const sorted = [...nodes].sort((a, b) => b.degree - a.degree || a.name.localeCompare(b.name));

  if (mode === "radial") {
    sorted.forEach((node, idx) => {
      if (idx === 0 && sorted.length > 2) {
        pos.set(node.id, { x: CX, y: CY });
        return;
      }
      const ring = idx < 9 ? 1 : idx < 25 ? 2 : idx < 49 ? 3 : 4;
      const rx = ring === 1 ? 155 : ring === 2 ? 285 : ring === 3 ? 400 : 510;
      const ry = ring === 1 ? 125 : ring === 2 ? 225 : ring === 3 ? 315 : 395;
      const ringStart = ring === 1 ? 1 : ring === 2 ? 9 : ring === 3 ? 25 : 49;
      const ringCap = ring === 1 ? 8 : ring === 2 ? 16 : ring === 3 ? 24 : sorted.length - 49;
      const ringItems = Math.max(1, Math.min(ringCap, sorted.length - ringStart));
      const angle = ((idx - ringStart) / ringItems) * Math.PI * 2 - Math.PI / 2;
      pos.set(node.id, { x: CX + Math.cos(angle) * rx, y: CY + Math.sin(angle) * ry });
    });
    return pos;
  }

  if (mode === "cluster") {
    const groups = new Map<string, GraphNode[]>();
    for (const node of sorted) {
      const list = groups.get(node.entityType) || [];
      list.push(node);
      groups.set(node.entityType, list);
    }
    const entries = Array.from(groups.entries()).sort((a, b) => b[1].length - a[1].length);
    const groupRadius = entries.length <= 2 ? 180 : entries.length <= 5 ? 235 : 290;
    entries.forEach(([, members], gIdx) => {
      const gAngle = (gIdx / Math.max(1, entries.length)) * Math.PI * 2 - Math.PI / 2;
      const gcx = entries.length === 1 ? CX : CX + Math.cos(gAngle) * groupRadius;
      const gcy = entries.length === 1 ? CY : CY + Math.sin(gAngle) * (groupRadius * 0.78);
      members.forEach((m, mIdx) => {
        if (members.length === 1) {
          pos.set(m.id, { x: gcx, y: gcy });
          return;
        }
        const localR = members.length <= 4 ? 52 : Math.min(115, 36 + Math.sqrt(members.length) * 24);
        const angle = (mIdx / members.length) * Math.PI * 2;
        pos.set(m.id, { x: gcx + Math.cos(angle) * localR, y: gcy + Math.sin(angle) * localR });
      });
    });
    return pos;
  }

  if (mode === "hierarchy") {
    const layerOrder: Record<string, number> = {
      person: 0,
      team: 0,
      project: 1,
      decision: 1,
      requirement: 1,
      task: 2,
      api: 2,
      service: 2,
      incident: 3,
      technology: 3,
      database: 4,
      dependency: 4,
    };
    const buckets = new Map<number, GraphNode[]>();
    for (const node of sorted) {
      const layer = layerOrder[node.entityType] ?? 2;
      const arr = buckets.get(layer) || [];
      arr.push(node);
      buckets.set(layer, arr);
    }
    const layers = Array.from(buckets.keys()).sort((a, b) => a - b);
    const totalH = Math.max(360, layers.length * 125);
    const topY = CY - totalH / 2 + 50;
    layers.forEach((layer, lIdx) => {
      const items = buckets.get(layer)!;
      const spacing = Math.max(125, Math.min(200, (CANVAS_W - 120) / Math.max(1, items.length)));
      const rowW = (items.length - 1) * spacing;
      const y = topY + lIdx * (totalH / Math.max(1, layers.length));
      items.forEach((item, idx) => {
        pos.set(item.id, { x: CX - rowW / 2 + idx * spacing, y });
      });
    });
    return pos;
  }

  // Deterministic force-directed physics layout
  const n = sorted.length;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const vx = new Float64Array(n);
  const vy = new Float64Array(n);
  const radii = new Float64Array(n);
  const indexById = new Map<string, number>();

  const initSpread = Math.min(340, 120 + Math.sqrt(n) * 48);
  sorted.forEach((node, i) => {
    indexById.set(node.id, i);
    const angle = (i / Math.max(1, n)) * Math.PI * 2 + hashSeed(node.id) * 0.4;
    const dist = i === 0 && n > 2 ? 0 : initSpread * (0.42 + hashSeed(node.id + ":r") * 0.58);
    xs[i] = CX + Math.cos(angle) * dist;
    ys[i] = CY + Math.sin(angle) * dist * 0.78;
    radii[i] = nodeRadius(node.degree);
  });

  const edgePairs: Array<[number, number]> = [];
  for (const e of edges) {
    const s = indexById.get(e.sourceId);
    const t = indexById.get(e.targetId);
    if (s !== undefined && t !== undefined && s !== t) {
      edgePairs.push([s, t]);
    }
  }

  const iterations = n > 70 ? 110 : 190;
  const repulsion = n > 50 ? 6200 : 7800;
  const idealLinkLen = n > 40 ? 130 : 155;

  for (let iter = 0; iter < iterations; iter++) {
    const temp = 1 - iter / iterations;
    const step = 0.28 + temp * 0.52;

    // Pairwise repulsion + collision prevention
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = xs[j] - xs[i];
        let dy = ys[j] - ys[i];
        let distSq = dx * dx + dy * dy;
        if (distSq < 1) {
          dx = (hashSeed(`${i}-${j}-x`) - 0.5) * 4;
          dy = (hashSeed(`${i}-${j}-y`) - 0.5) * 4;
          distSq = dx * dx + dy * dy + 1;
        }
        const dist = Math.sqrt(distSq);
        const force = repulsion / distSq;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        vx[i] -= fx;
        vy[i] -= fy;
        vx[j] += fx;
        vy[j] += fy;

        const minSep = radii[i] + radii[j] + 44;
        if (dist < minSep) {
          const push = (minSep - dist) * 0.42;
          const px = (dx / dist) * push;
          const py = (dy / dist) * push;
          vx[i] -= px;
          vy[i] -= py;
          vx[j] += px;
          vy[j] += py;
        }
      }
    }

    // Spring attraction along edges
    for (const [s, t] of edgePairs) {
      const dx = xs[t] - xs[s];
      const dy = ys[t] - ys[s];
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const spring = (dist - idealLinkLen) * 0.048;
      const fx = (dx / dist) * spring;
      const fy = (dy / dist) * spring;
      vx[s] += fx;
      vy[s] += fy;
      vx[t] -= fx;
      vy[t] -= fy;
    }

    // Soft center gravity keeps disconnected clusters nicely framed
    for (let i = 0; i < n; i++) {
      vx[i] += (CX - xs[i]) * 0.018;
      vy[i] += (CY - ys[i]) * 0.022;

      const maxMove = 24;
      const moveX = Math.max(-maxMove, Math.min(maxMove, vx[i] * step));
      const moveY = Math.max(-maxMove, Math.min(maxMove, vy[i] * step));
      xs[i] += moveX;
      ys[i] += moveY;
      vx[i] *= 0.48;
      vy[i] *= 0.48;
    }
  }

  sorted.forEach((node, i) => {
    pos.set(node.id, { x: xs[i], y: ys[i] });
  });
  return pos;
}

function getNeighborhood(
  startId: string | null,
  edges: GraphEdge[],
  depth: FocusDepth
): { nodeIds: Set<string>; edgeIds: Set<string> } | null {
  if (!startId || depth === "all") return null;
  const maxHops = depth === "1" ? 1 : 2;
  const nodeIds = new Set<string>([startId]);
  const edgeIds = new Set<string>();
  let frontier = new Set<string>([startId]);

  for (let hop = 0; hop < maxHops; hop++) {
    const nextFrontier = new Set<string>();
    for (const edge of edges) {
      const sIn = frontier.has(edge.sourceId);
      const tIn = frontier.has(edge.targetId);
      if (sIn || tIn) {
        edgeIds.add(edge.id);
        if (sIn && !nodeIds.has(edge.targetId)) {
          nodeIds.add(edge.targetId);
          nextFrontier.add(edge.targetId);
        }
        if (tIn && !nodeIds.has(edge.sourceId)) {
          nodeIds.add(edge.sourceId);
          nextFrontier.add(edge.sourceId);
        }
      }
    }
    frontier = nextFrontier;
    if (frontier.size === 0) break;
  }
  return { nodeIds, edgeIds };
}

export const KnowledgeGraphView: React.FC<KnowledgeGraphViewProps> = ({
  documents,
  userRole,
  onDataChanged,
  onOpenDocuments,
}) => {
  const canEdit = userRole !== "viewer";
  const svgRef = useRef<SVGSVGElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [nodeCountsByType, setNodeCountsByType] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [entityType, setEntityType] = useState("all");
  const [relationType, setRelationType] = useState("all");
  const [documentId, setDocumentId] = useState("");
  const [search, setSearch] = useState("");
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("force");
  const [focusDepth, setFocusDepth] = useState<FocusDepth>("all");
  const [showLabels, setShowLabels] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);

  // Pan/zoom viewport transform
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [positions, setPositions] = useState<Map<string, Point>>(new Map());
  const dragStateRef = useRef<
    | { kind: "pan"; startX: number; startY: number; origX: number; origY: number }
    | { kind: "node"; nodeId: string; startClientX: number; startClientY: number; origPos: Point; moved: boolean }
    | null
  >(null);

  const loadGraph = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.intelligence.graph({
        entityType: entityType === "all" ? undefined : entityType,
        relationType: relationType === "all" ? undefined : relationType,
        documentId: documentId || undefined,
      });
      setNodes(res.nodes);
      setEdges(res.edges);
      const counts: Record<string, number> = {};
      if (res.nodeCountsByType) {
        Object.assign(counts, res.nodeCountsByType);
      } else {
        for (const n of res.nodes) counts[n.entityType] = (counts[n.entityType] || 0) + 1;
      }
      setNodeCountsByType(counts);
      if (selectedNodeId && !res.nodes.some((n) => n.id === selectedNodeId)) {
        setSelectedNodeId(null);
      }
      if (selectedEdgeId && !res.edges.some((e) => e.id === selectedEdgeId)) {
        setSelectedEdgeId(null);
      }
    } catch (err: any) {
      setError(err?.message || "Failed to load knowledge graph.");
    } finally {
      setLoading(false);
    }
  }, [entityType, relationType, documentId, selectedNodeId, selectedEdgeId]);

  useEffect(() => {
    loadGraph();
  }, [entityType, relationType, documentId]);

  // Recompute layout whenever graph structure or layoutMode changes
  useEffect(() => {
    const computed = computeLayout(nodes, edges, layoutMode);
    setPositions(computed);
  }, [nodes, edges, layoutMode]);

  const fitView = useCallback((customPos?: Map<string, Point>, targetIds?: Set<string>) => {
    const pts = customPos || positions;
    if (pts.size === 0) {
      setView({ x: 0, y: 0, k: 1 });
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    pts.forEach((p, id) => {
      if (targetIds && !targetIds.has(id)) return;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    });
    if (!Number.isFinite(minX)) return;
    const pad = 95;
    const bw = Math.max(120, maxX - minX + pad * 2);
    const bh = Math.max(120, maxY - minY + pad * 2);
    const k = Math.max(0.32, Math.min(2.1, Math.min(CANVAS_W / bw, CANVAS_H / bh)));
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    setView({
      x: CX - midX * k,
      y: CY - midY * k,
      k,
    });
  }, [positions]);

  useEffect(() => {
    if (positions.size > 0) {
      fitView(positions);
    }
  }, [positions.size, layoutMode]);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const readyDocs = useMemo(() => documents.filter((d) => d.status === "ready"), [documents]);

  // Search matching (live client highlight + jump)
  const searchLower = search.trim().toLowerCase();
  const matchedNodeIds = useMemo(() => {
    if (!searchLower) return null;
    const set = new Set<string>();
    for (const n of nodes) {
      if (
        n.name.toLowerCase().includes(searchLower) ||
        n.entityType.toLowerCase().includes(searchLower) ||
        n.description.toLowerCase().includes(searchLower)
      ) {
        set.add(n.id);
      }
    }
    return set;
  }, [nodes, searchLower]);

  // Ego-network isolation when depth filter is active
  const isolated = useMemo(
    () => getNeighborhood(selectedNodeId, edges, focusDepth),
    [selectedNodeId, edges, focusDepth]
  );

  const visibleNodes = useMemo(
    () => (isolated ? nodes.filter((n) => isolated.nodeIds.has(n.id)) : nodes),
    [nodes, isolated]
  );
  const visibleEdges = useMemo(
    () => (isolated ? edges.filter((e) => isolated.edgeIds.has(e.id)) : edges),
    [edges, isolated]
  );

  // Active highlight (hover or selection)
  const focusId = hoveredNodeId || selectedNodeId;
  const adjacentSet = useMemo(() => {
    if (!focusId) return null;
    const nSet = new Set<string>([focusId]);
    const eSet = new Set<string>();
    for (const e of visibleEdges) {
      if (e.sourceId === focusId || e.targetId === focusId) {
        eSet.add(e.id);
        nSet.add(e.sourceId);
        nSet.add(e.targetId);
      }
    }
    return { nodes: nSet, edges: eSet };
  }, [focusId, visibleEdges]);

  // Curve offset calculator so parallel/bidirectional edges separate cleanly
  const edgeCurves = useMemo(() => {
    const pairCount = new Map<string, number>();
    const pairSeen = new Map<string, number>();
    for (const e of visibleEdges) {
      const key = e.sourceId < e.targetId ? `${e.sourceId}|${e.targetId}` : `${e.targetId}|${e.sourceId}`;
      pairCount.set(key, (pairCount.get(key) || 0) + 1);
    }
    const map = new Map<string, number>();
    for (const e of visibleEdges) {
      const key = e.sourceId < e.targetId ? `${e.sourceId}|${e.targetId}` : `${e.targetId}|${e.sourceId}`;
      const total = pairCount.get(key) || 1;
      const idx = pairSeen.get(key) || 0;
      pairSeen.set(key, idx + 1);
      if (total === 1) {
        map.set(e.id, 0);
      } else {
        const dir = e.sourceId < e.targetId ? 1 : -1;
        const offset = (idx - (total - 1) / 2) * 34 * dir;
        map.set(e.id, offset);
      }
    }
    return map;
  }, [visibleEdges]);

  const activeDocCount = useMemo(() => {
    const set = new Set<string>();
    edges.forEach((e) => set.add(e.documentId));
    return set.size;
  }, [edges]);

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) || null : null;
  const selectedEdge = selectedEdgeId ? edges.find((e) => e.id === selectedEdgeId) || null : null;

  const selectedNodeEdges = useMemo(() => {
    if (!selectedNode) return { outgoing: [] as GraphEdge[], incoming: [] as GraphEdge[] };
    return {
      outgoing: edges.filter((e) => e.sourceId === selectedNode.id),
      incoming: edges.filter((e) => e.targetId === selectedNode.id),
    };
  }, [edges, selectedNode]);

  const topHubs = useMemo(
    () => [...nodes].sort((a, b) => b.degree - a.degree).slice(0, 8),
    [nodes]
  );

  // Present entity types ordered by frequency
  const presentTypes = useMemo(() => {
    const entries = Object.entries(nodeCountsByType).sort((a, b) => b[1] - a[1]);
    return entries;
  }, [nodeCountsByType]);

  // Coordinate helper: screen pointer -> SVG viewBox coordinates
  const clientToSvg = (clientX: number, clientY: number): Point => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: CX, y: CY };
    return {
      x: ((clientX - rect.left) / rect.width) * CANVAS_W,
      y: ((clientY - rect.top) / rect.height) * CANVAS_H,
    };
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const pt = clientToSvg(e.clientX, e.clientY);
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setView((prev) => {
      const nextK = Math.max(0.28, Math.min(3.2, prev.k * factor));
      const worldX = (pt.x - prev.x) / prev.k;
      const worldY = (pt.y - prev.y) / prev.k;
      return {
        k: nextK,
        x: pt.x - worldX * nextK,
        y: pt.y - worldY * nextK,
      };
    });
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const target = e.target as Element;
    if (target.closest("[data-graph-node]") || target.closest("[data-graph-edge]")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      kind: "pan",
      startX: e.clientX,
      startY: e.clientY,
      origX: view.x,
      origY: view.y,
    };
  };

  const handleNodePointerDown = (e: React.PointerEvent<SVGGElement>, nodeId: string) => {
    e.stopPropagation();
    const origPos = positions.get(nodeId);
    if (!origPos) return;
    svgRef.current?.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      kind: "node",
      nodeId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPos,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const scaleX = CANVAS_W / rect.width;
    const scaleY = CANVAS_H / rect.height;

    if (drag.kind === "pan") {
      setView((prev) => ({
        ...prev,
        x: drag.origX + (e.clientX - drag.startX) * scaleX,
        y: drag.origY + (e.clientY - drag.startY) * scaleY,
      }));
    } else {
      const dxPx = e.clientX - drag.startClientX;
      const dyPx = e.clientY - drag.startClientY;
      if (Math.abs(dxPx) > 3 || Math.abs(dyPx) > 3) drag.moved = true;
      const nx = drag.origPos.x + (dxPx * scaleX) / view.k;
      const ny = drag.origPos.y + (dyPx * scaleY) / view.k;
      setPositions((prev) => {
        const next = new Map(prev);
        next.set(drag.nodeId, { x: nx, y: ny });
        return next;
      });
    }
  };

  const handlePointerUp = () => {
    const drag = dragStateRef.current;
    if (drag?.kind === "node" && !drag.moved) {
      setSelectedNodeId(drag.nodeId);
      setSelectedEdgeId(null);
      setInspectorOpen(true);
    }
    dragStateRef.current = null;
  };

  const focusOnNode = (nodeId: string, isolateOneHop = false) => {
    setSelectedNodeId(nodeId);
    setSelectedEdgeId(null);
    setInspectorOpen(true);
    if (isolateOneHop) setFocusDepth("1");
    const pt = positions.get(nodeId);
    if (pt) {
      const targetK = Math.max(view.k, 1.15);
      setView({ x: CX - pt.x * targetK, y: CY - pt.y * targetK, k: targetK });
    }
  };

  const handleZoomStep = (factor: number) => {
    setView((prev) => {
      const nextK = Math.max(0.28, Math.min(3.2, prev.k * factor));
      const worldX = (CX - prev.x) / prev.k;
      const worldY = (CY - prev.y) / prev.k;
      return { k: nextK, x: CX - worldX * nextK, y: CY - worldY * nextK };
    });
  };

  const handleExtractAll = async () => {
    setExtracting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.intelligence.extractGraphAll();
      setNotice(
        `Processed ${res.processedDocuments} document${res.processedDocuments === 1 ? "" : "s"} — ${res.entitiesCount} entities, ${res.relationshipsCount} verified relationships (${res.rejectedUnsupported} unsupported filtered).`
      );
      await loadGraph();
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || "Knowledge graph extraction failed.");
    } finally {
      setExtracting(false);
    }
  };

  const handleExportJson = () => {
    const payload = JSON.stringify({ nodes: visibleNodes, edges: visibleEdges }, null, 2);
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "pramana-knowledge-graph.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportSvg = () => {
    if (!svgRef.current) return;
    const serialized = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "pramana-knowledge-graph.svg";
    a.click();
    URL.revokeObjectURL(url);
  };

  // Minimap bounds calculation
  const minimap = useMemo(() => {
    if (visibleNodes.length === 0) return null;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    visibleNodes.forEach((n) => {
      const p = positions.get(n.id);
      if (!p) return;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    });
    if (!Number.isFinite(minX)) return null;
    const pad = 60;
    const bw = Math.max(180, maxX - minX + pad * 2);
    const bh = Math.max(140, maxY - minY + pad * 2);
    const mw = 136;
    const mh = 92;
    const scale = Math.min(mw / bw, mh / bh);
    const ox = (mw - bw * scale) / 2 - (minX - pad) * scale;
    const oy = (mh - bh * scale) / 2 - (minY - pad) * scale;

    const vx = (-view.x / view.k) * scale + ox;
    const vy = (-view.y / view.k) * scale + oy;
    const vw = (CANVAS_W / view.k) * scale;
    const vh = (CANVAS_H / view.k) * scale;

    return { mw, mh, scale, ox, oy, vx, vy, vw, vh };
  }, [visibleNodes, positions, view]);

  return (
    <div ref={containerRef} className="flex-1 min-h-0 flex flex-col bg-zinc-50 dark:bg-zinc-950 overflow-hidden">
      {/* Studio Top Bar */}
      <div className="px-4 sm:px-6 py-3 border-b border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-950 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-baseline gap-3 min-w-0">
          <h1 className="text-[18px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50 whitespace-nowrap">
            Knowledge Graph
          </h1>
          <span className="hidden sm:inline text-[12px] font-mono text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap">
            {visibleNodes.length} entities · {visibleEdges.length} links · {activeDocCount} docs
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Search box */}
          <div className="relative w-44 sm:w-52">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matchedNodeIds && matchedNodeIds.size > 0) {
                  const first = Array.from(matchedNodeIds)[0];
                  focusOnNode(first);
                }
              }}
              placeholder="Search entities..."
              aria-label="Search entities"
              className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-[12.5px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400"
            />
          </div>

          {/* Document filter */}
          <select
            aria-label="Filter by document"
            value={documentId}
            onChange={(e) => setDocumentId(e.target.value)}
            className="h-8 max-w-[170px] px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-[12.5px] text-zinc-800 dark:text-zinc-200 truncate"
          >
            <option value="">All documents</option>
            {readyDocs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title}
              </option>
            ))}
          </select>

          {/* Relation filter */}
          <select
            aria-label="Filter by relationship type"
            value={relationType}
            onChange={(e) => setRelationType(e.target.value)}
            className="h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-[12.5px] text-zinc-800 dark:text-zinc-200 capitalize"
          >
            {RELATION_OPTIONS.map((rel) => (
              <option key={rel} value={rel}>
                {rel === "all" ? "All links" : rel.replace(/_/g, " ")}
              </option>
            ))}
          </select>

          {/* Layout selector */}
          <div
            className="hidden md:flex items-center p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800"
            role="group"
            aria-label="Graph layout mode"
          >
            {(["force", "radial", "cluster", "hierarchy"] as LayoutMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setLayoutMode(mode)}
                className={`px-2.5 h-7 rounded-md text-[12px] font-medium capitalize transition-colors cursor-pointer whitespace-nowrap ${
                  layoutMode === mode
                    ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-sm"
                    : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          {canEdit && (
            <button
              type="button"
              disabled={extracting}
              onClick={handleExtractAll}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[12.5px] font-medium disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              {extracting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              <span>{extracting ? "Extracting..." : "Extract"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setInspectorOpen((v) => !v)}
            aria-label={inspectorOpen ? "Hide details panel" : "Show details panel"}
            className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            {inspectorOpen ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Interactive entity-type filter bar */}
      {presentTypes.length > 0 && (
        <div className="px-4 sm:px-6 py-2 border-b border-zinc-200/80 dark:border-zinc-800/70 bg-white/70 dark:bg-zinc-950 flex items-center gap-1.5 overflow-x-auto shrink-0">
          <button
            type="button"
            onClick={() => setEntityType("all")}
            className={`px-2.5 h-7 rounded-md text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
              entityType === "all"
                ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900"
                : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900"
            }`}
          >
            All <span className="font-mono text-[11px] opacity-75 ml-1">{nodes.length}</span>
          </button>
          {presentTypes.map(([type, count]) => {
            const meta = getEntityMeta(type);
            const active = entityType === type;
            return (
              <button
                key={type}
                type="button"
                onClick={() => setEntityType(active ? "all" : type)}
                className={`inline-flex items-center gap-1.5 px-2.5 h-7 rounded-md text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900"
                    : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900"
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: meta.color }}
                  aria-hidden="true"
                />
                <span className="capitalize">{meta.label}</span>
                <span className="font-mono text-[11px] opacity-70 tabular-nums">{count}</span>
              </button>
            );
          })}
          {(focusDepth !== "all" || selectedNodeId || selectedEdgeId || search) && (
            <button
              type="button"
              onClick={() => {
                setFocusDepth("all");
                setSelectedNodeId(null);
                setSelectedEdgeId(null);
                setSearch("");
              }}
              className="ml-auto px-2.5 h-7 rounded-md text-[12px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer whitespace-nowrap"
            >
              Reset selection
            </button>
          )}
        </div>
      )}

      {/* Alerts */}
      {(error || notice) && (
        <div className="px-4 sm:px-6 pt-2.5 shrink-0 space-y-2">
          {error && (
            <div className="px-3.5 py-2 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 text-[12.5px] text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
              <span>{error}</span>
              <button type="button" onClick={() => setError(null)} className="cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {notice && (
            <div className="px-3.5 py-2 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50 dark:bg-emerald-950/35 text-[12.5px] text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Split Studio */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {/* Interactive Graph Canvas */}
        <div className="flex-1 min-w-0 relative bg-zinc-50 dark:bg-zinc-950 overflow-hidden">
          {loading ? (
            <div className="absolute inset-0 flex items-center justify-center text-[13px] text-zinc-500 gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Building graph view...</span>
            </div>
          ) : nodes.length === 0 ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
              <div className="w-12 h-12 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex items-center justify-center mb-4">
                <Network className="w-6 h-6 text-blue-600 dark:text-blue-400" />
              </div>
              <h2 className="text-[16px] font-semibold text-zinc-900 dark:text-zinc-50">
                No verified graph relationships yet
              </h2>
              <p className="mt-1.5 text-[13.5px] text-zinc-500 dark:text-zinc-400 max-w-md leading-relaxed">
                {readyDocs.length > 0
                  ? `You have ${readyDocs.length} ready document${readyDocs.length === 1 ? "" : "s"}. Extract entities and relationships to map how services, concepts, people, and decisions connect.`
                  : "Upload documents in your Knowledge Base first, then extract relationships with verbatim source citations."}
              </p>
              <div className="mt-5 flex items-center gap-2.5">
                {readyDocs.length > 0 && canEdit ? (
                  <button
                    type="button"
                    disabled={extracting}
                    onClick={handleExtractAll}
                    className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium cursor-pointer"
                  >
                    {extracting ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                    <span>Extract from documents</span>
                  </button>
                ) : (
                  onOpenDocuments && (
                    <button
                      type="button"
                      onClick={onOpenDocuments}
                      className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium cursor-pointer"
                    >
                      <span>Open Knowledge Base</span>
                    </button>
                  )
                )}
              </div>
            </div>
          ) : (
            <>
              <svg
                ref={svgRef}
                viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`}
                preserveAspectRatio="xMidYMid meet"
                onWheel={handleWheel}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className="w-full h-full block select-none cursor-grab active:cursor-grabbing"
                role="img"
                aria-label="Interactive force-directed knowledge graph"
              >
                <defs>
                  <pattern id="pramana-grid" width="32" height="32" patternUnits="userSpaceOnUse">
                    <circle cx="1.5" cy="1.5" r="1" className="fill-zinc-300/70 dark:fill-zinc-800" />
                  </pattern>
                  <marker
                    id="arrow-muted"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="5.5"
                    markerHeight="5.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#94a3b8" fillOpacity="0.65" />
                  </marker>
                  <marker
                    id="arrow-active"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 9.5 5 L 0 9 z" fill="#2563eb" />
                  </marker>
                </defs>

                {/* Subtle studio canvas grid */}
                <rect width={CANVAS_W} height={CANVAS_H} fill="url(#pramana-grid)" />

                <g transform={`translate(${view.x}, ${view.y}) scale(${view.k})`}>
                  {/* Edges */}
                  {visibleEdges.map((edge) => {
                    const p1 = positions.get(edge.sourceId);
                    const p2 = positions.get(edge.targetId);
                    const sNode = nodeById.get(edge.sourceId);
                    const tNode = nodeById.get(edge.targetId);
                    if (!p1 || !p2 || !sNode || !tNode) return null;

                    const dx = p2.x - p1.x;
                    const dy = p2.y - p1.y;
                    const dist = Math.hypot(dx, dy) || 1;
                    const ux = dx / dist;
                    const uy = dy / dist;

                    const sr = nodeRadius(sNode.degree) + 2;
                    const tr = nodeRadius(tNode.degree) + 5;
                    const x1 = p1.x + ux * sr;
                    const y1 = p1.y + uy * sr;
                    const x2 = p2.x - ux * tr;
                    const y2 = p2.y - uy * tr;

                    const curve = edgeCurves.get(edge.id) || 0;
                    const nx = -uy;
                    const ny = ux;
                    const cpx = (x1 + x2) / 2 + nx * curve;
                    const cpy = (y1 + y2) / 2 + ny * curve;
                    const labelX = (x1 + 2 * cpx + x2) / 4;
                    const labelY = (y1 + 2 * cpy + y2) / 4;

                    const isSelected = edge.id === selectedEdgeId;
                    const isHovered = edge.id === hoveredEdgeId;
                    const isAdjacent = adjacentSet?.edges.has(edge.id) ?? false;
                    const dimmed =
                      (adjacentSet !== null && !isAdjacent && !isSelected && !isHovered) ||
                      (matchedNodeIds !== null &&
                        !matchedNodeIds.has(edge.sourceId) &&
                        !matchedNodeIds.has(edge.targetId) &&
                        !isSelected);

                    const highlighted = isSelected || isHovered || isAdjacent;
                    const pathD =
                      curve === 0
                        ? `M ${x1} ${y1} L ${x2} ${y2}`
                        : `M ${x1} ${y1} Q ${cpx} ${cpy} ${x2} ${y2}`;

                    return (
                      <g
                        key={edge.id}
                        data-graph-edge="true"
                        onMouseEnter={() => setHoveredEdgeId(edge.id)}
                        onMouseLeave={() => setHoveredEdgeId(null)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedEdgeId(edge.id);
                          setSelectedNodeId(null);
                          setInspectorOpen(true);
                        }}
                        className="cursor-pointer"
                      >
                        {/* Invisible wide hit path */}
                        <path d={pathD} fill="none" stroke="transparent" strokeWidth={12} />
                        <path
                          d={pathD}
                          fill="none"
                          stroke={highlighted ? "#2563eb" : "#94a3b8"}
                          strokeOpacity={dimmed ? 0.1 : highlighted ? 0.92 : 0.36}
                          strokeWidth={isSelected || isHovered ? 2.6 : highlighted ? 2 : 1.25}
                          markerEnd={highlighted ? "url(#arrow-active)" : "url(#arrow-muted)"}
                        />
                        {showLabels && (isSelected || isHovered || (focusId && isAdjacent && view.k > 0.72)) && (
                          <g transform={`translate(${labelX}, ${labelY})`} pointerEvents="none">
                            <rect
                              x={-edge.relationType.length * 3.1 - 7}
                              y={-9}
                              width={edge.relationType.length * 6.2 + 14}
                              height={18}
                              rx={4}
                              className="fill-white/95 dark:fill-zinc-900/95 stroke-zinc-200 dark:stroke-zinc-700"
                              strokeWidth={0.8}
                            />
                            <text
                              textAnchor="middle"
                              dominantBaseline="central"
                              className="fill-blue-700 dark:fill-blue-300 text-[9.5px] font-medium"
                            >
                              {edge.relationType.replace(/_/g, " ")}
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  })}

                  {/* Nodes */}
                  {visibleNodes.map((node) => {
                    const pos = positions.get(node.id);
                    if (!pos) return null;
                    const meta = getEntityMeta(node.entityType);
                    const r = nodeRadius(node.degree);
                    const isSelected = node.id === selectedNodeId;
                    const isHovered = node.id === hoveredNodeId;
                    const isAdjacent = adjacentSet?.nodes.has(node.id) ?? false;
                    const isSearchMatch = matchedNodeIds?.has(node.id) ?? false;

                    const dimmed =
                      (adjacentSet !== null && !isAdjacent && !isSelected) ||
                      (matchedNodeIds !== null && !isSearchMatch && !isSelected);

                    const displayLabel =
                      node.name.length > 22 ? `${node.name.slice(0, 21)}…` : node.name;
                    const initials = node.name
                      .split(/[\s_-]+/)
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((p) => p[0])
                      .join("")
                      .toUpperCase();

                    return (
                      <g
                        key={node.id}
                        data-graph-node="true"
                        transform={`translate(${pos.x}, ${pos.y})`}
                        onPointerDown={(e) => handleNodePointerDown(e, node.id)}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          focusOnNode(node.id, true);
                        }}
                        onMouseEnter={() => setHoveredNodeId(node.id)}
                        onMouseLeave={() => setHoveredNodeId(null)}
                        style={{ opacity: dimmed ? 0.2 : 1, transition: "opacity 160ms ease" }}
                        className="cursor-pointer"
                      >
                        {(isSelected || isHovered || isSearchMatch) && (
                          <circle
                            r={r + (isSelected ? 7 : 5)}
                            fill="none"
                            stroke={isSearchMatch && !isSelected ? "#f59e0b" : meta.color}
                            strokeOpacity={isSelected ? 0.45 : 0.35}
                            strokeWidth={isSelected ? 3 : 2}
                          />
                        )}
                        {/* Soft halo */}
                        <circle r={r + 2} fill={meta.softBg} />
                        {/* Main node body */}
                        <circle
                          r={r}
                          fill={meta.color}
                          className="stroke-white dark:stroke-zinc-950"
                          strokeWidth={isSelected ? 2.5 : 2}
                        />
                        {/* Monogram inside larger nodes */}
                        {r >= 15 && (
                          <text
                            textAnchor="middle"
                            dominantBaseline="central"
                            className="fill-white text-[9.5px] font-semibold pointer-events-none"
                          >
                            {initials}
                          </text>
                        )}
                        {/* Degree pill only for hubs when zoomed */}
                        {node.degree >= 4 && (
                          <g transform={`translate(${r * 0.76}, ${-r * 0.76})`}>
                            <circle
                              r={7.5}
                              className="fill-zinc-900 dark:fill-zinc-100 stroke-white dark:stroke-zinc-950"
                              strokeWidth={1.5}
                            />
                            <text
                              textAnchor="middle"
                              dominantBaseline="central"
                              className="fill-white dark:fill-zinc-900 text-[8px] font-mono font-semibold pointer-events-none"
                            >
                              {node.degree}
                            </text>
                          </g>
                        )}
                        {/* Haloed crisp node label */}
                        {(showLabels || isSelected || isHovered || isSearchMatch) &&
                          (view.k > 0.45 || node.degree >= 3 || isSelected || isHovered || isSearchMatch) && (
                            <text
                              y={r + 14}
                              textAnchor="middle"
                              className="fill-zinc-800 dark:fill-zinc-100 text-[11px] font-medium pointer-events-none"
                              style={{
                                paintOrder: "stroke",
                                strokeWidth: 3.5,
                                strokeLinecap: "round",
                                strokeLinejoin: "round",
                              }}
                              stroke="var(--graph-label-halo, rgba(250,250,250,0.92))"
                            >
                              {displayLabel}
                            </text>
                          )}
                      </g>
                    );
                  })}
                </g>
              </svg>

              {/* Floating canvas controls (bottom-left) */}
              <div className="absolute bottom-4 left-4 flex items-center gap-1 p-1 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm">
                <button
                  type="button"
                  onClick={() => handleZoomStep(0.8)}
                  aria-label="Zoom out"
                  className="w-7 h-7 inline-flex items-center justify-center rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="w-11 text-center font-mono text-[11px] text-zinc-600 dark:text-zinc-400 tabular-nums">
                  {Math.round(view.k * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => handleZoomStep(1.25)}
                  aria-label="Zoom in"
                  className="w-7 h-7 inline-flex items-center justify-center rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <div className="w-px h-4 bg-zinc-200 dark:bg-zinc-800 mx-0.5" />
                <button
                  type="button"
                  onClick={() => fitView()}
                  title="Fit graph to view"
                  aria-label="Fit graph to view"
                  className="w-7 h-7 inline-flex items-center justify-center rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const recomputed = computeLayout(nodes, edges, layoutMode);
                    setPositions(recomputed);
                    fitView(recomputed);
                  }}
                  title="Reset node positions"
                  aria-label="Reset node positions"
                  className="w-7 h-7 inline-flex items-center justify-center rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <div className="w-px h-4 bg-zinc-200 dark:bg-zinc-800 mx-0.5" />
                <button
                  type="button"
                  onClick={() => setShowLabels((v) => !v)}
                  className={`px-2 h-7 rounded-md text-[11.5px] font-medium cursor-pointer whitespace-nowrap ${
                    showLabels
                      ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                      : "text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  Labels
                </button>
                <button
                  type="button"
                  onClick={handleExportSvg}
                  title="Export SVG"
                  aria-label="Export SVG"
                  className="w-7 h-7 inline-flex items-center justify-center rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleExportJson}
                  title="Export JSON"
                  aria-label="Export JSON"
                  className="w-7 h-7 inline-flex items-center justify-center rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <FileJson className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Corner minimap (bottom-right) */}
              {minimap && visibleNodes.length > 3 && (
                <div className="hidden sm:block absolute bottom-4 right-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white/92 dark:bg-zinc-900/92 backdrop-blur-sm p-1.5 shadow-sm pointer-events-none">
                  <svg width={minimap.mw} height={minimap.mh} className="block">
                    {visibleEdges.slice(0, 120).map((e) => {
                      const p1 = positions.get(e.sourceId);
                      const p2 = positions.get(e.targetId);
                      if (!p1 || !p2) return null;
                      return (
                        <line
                          key={e.id}
                          x1={p1.x * minimap.scale + minimap.ox}
                          y1={p1.y * minimap.scale + minimap.oy}
                          x2={p2.x * minimap.scale + minimap.ox}
                          y2={p2.y * minimap.scale + minimap.oy}
                          className="stroke-zinc-300 dark:stroke-zinc-700"
                          strokeWidth={0.7}
                        />
                      );
                    })}
                    {visibleNodes.map((n) => {
                      const p = positions.get(n.id);
                      if (!p) return null;
                      return (
                        <circle
                          key={n.id}
                          cx={p.x * minimap.scale + minimap.ox}
                          cy={p.y * minimap.scale + minimap.oy}
                          r={n.id === selectedNodeId ? 3.2 : 2}
                          fill={getEntityMeta(n.entityType).color}
                        />
                      );
                    })}
                    <rect
                      x={minimap.vx}
                      y={minimap.vy}
                      width={minimap.vw}
                      height={minimap.vh}
                      rx={2}
                      fill="none"
                      stroke="#2563eb"
                      strokeWidth={1.2}
                      strokeOpacity={0.7}
                    />
                  </svg>
                </div>
              )}

              {/* Subtle drag hint */}
              <div className="hidden md:block absolute top-3 left-4 text-[11px] text-zinc-400 dark:text-zinc-500 pointer-events-none">
                Drag canvas to pan · Scroll to zoom · Drag nodes · Double-click to isolate
              </div>
            </>
          )}
        </div>

        {/* Right Inspector Drawer */}
        {inspectorOpen && (
          <aside className="w-full sm:w-[340px] lg:w-[360px] shrink-0 border-l border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-zinc-950 flex flex-col min-h-0">
            {selectedEdge ? (
              <>
                <div className="px-4 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-blue-600 dark:text-blue-400 capitalize">
                      {selectedEdge.relationType.replace(/_/g, " ")}
                    </div>
                    <h2 className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-50 mt-0.5 leading-snug">
                      {nodeById.get(selectedEdge.sourceId)?.name || "Source"} →{" "}
                      {nodeById.get(selectedEdge.targetId)?.name || "Target"}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedEdgeId(null)}
                    aria-label="Close edge details"
                    className="p-1 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                  <div className="space-y-1.5">
                    <div className="text-[11.5px] font-medium text-zinc-500">Verbatim source evidence</div>
                    <blockquote className="text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-300 bg-zinc-50 dark:bg-zinc-900/70 p-3 rounded-lg border border-zinc-200/80 dark:border-zinc-800 italic">
                      "{selectedEdge.evidenceExcerpt}"
                    </blockquote>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div>
                      <div className="text-[11px] text-zinc-500">Confidence</div>
                      <div className="mt-1 flex items-center gap-2">
                        <div className="flex-1 h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                          <div
                            className="h-full bg-blue-600 rounded-full"
                            style={{ width: `${Math.round(selectedEdge.confidence * 100)}%` }}
                          />
                        </div>
                        <span className="font-mono text-[12px] font-medium text-zinc-900 dark:text-zinc-100 tabular-nums">
                          {Math.round(selectedEdge.confidence * 100)}%
                        </span>
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-zinc-500">Source page</div>
                      <div className="mt-1 font-mono text-[12.5px] text-zinc-900 dark:text-zinc-100 tabular-nums">
                        Page {selectedEdge.pageNumber}
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-1">
                    <div className="text-[11px] text-zinc-500">Source document</div>
                    <div className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                      {selectedEdge.documentTitle}
                    </div>
                  </div>

                  <div className="pt-2 flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => focusOnNode(selectedEdge.sourceId)}
                      className="w-full h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-900 text-[12.5px] font-medium text-zinc-800 dark:text-zinc-200 text-left truncate cursor-pointer"
                    >
                      Inspect source: {nodeById.get(selectedEdge.sourceId)?.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => focusOnNode(selectedEdge.targetId)}
                      className="w-full h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-900 text-[12.5px] font-medium text-zinc-800 dark:text-zinc-200 text-left truncate cursor-pointer"
                    >
                      Inspect target: {nodeById.get(selectedEdge.targetId)?.name}
                    </button>
                  </div>
                </div>
              </>
            ) : selectedNode ? (
              <>
                <div className="px-4 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[11.5px] text-zinc-500">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: getEntityMeta(selectedNode.entityType).color }}
                      />
                      <span className="capitalize">{getEntityMeta(selectedNode.entityType).label}</span>
                    </div>
                    <h2 className="text-[15px] font-semibold text-zinc-900 dark:text-zinc-50 mt-0.5 break-words">
                      {selectedNode.name}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedNodeId(null);
                      setFocusDepth("all");
                    }}
                    aria-label="Clear selected node"
                    className="p-1 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Node metrics row */}
                <div className="grid grid-cols-4 border-b border-zinc-200 dark:border-zinc-800 divide-x divide-zinc-200 dark:divide-zinc-800 text-center">
                  <div className="py-2.5">
                    <div className="font-mono text-[14px] font-semibold text-zinc-900 dark:text-zinc-50 tabular-nums">
                      {selectedNode.degree}
                    </div>
                    <div className="text-[10.5px] text-zinc-500">Total</div>
                  </div>
                  <div className="py-2.5">
                    <div className="font-mono text-[14px] font-semibold text-zinc-900 dark:text-zinc-50 tabular-nums">
                      {selectedNode.outDegree ?? selectedNodeEdges.outgoing.length}
                    </div>
                    <div className="text-[10.5px] text-zinc-500">Out</div>
                  </div>
                  <div className="py-2.5">
                    <div className="font-mono text-[14px] font-semibold text-zinc-900 dark:text-zinc-50 tabular-nums">
                      {selectedNode.inDegree ?? selectedNodeEdges.incoming.length}
                    </div>
                    <div className="text-[10.5px] text-zinc-500">In</div>
                  </div>
                  <div className="py-2.5">
                    <div className="font-mono text-[14px] font-semibold text-zinc-900 dark:text-zinc-50 tabular-nums">
                      {selectedNode.documentCount ?? 1}
                    </div>
                    <div className="text-[10.5px] text-zinc-500">Docs</div>
                  </div>
                </div>

                {/* Ego isolation controls */}
                <div className="px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-zinc-500">
                    <Focus className="w-3.5 h-3.5" />
                    Neighborhood
                  </span>
                  <div className="flex items-center p-0.5 rounded-md bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
                    {(
                      [
                        { id: "all", label: "All" },
                        { id: "1", label: "1-hop" },
                        { id: "2", label: "2-hop" },
                      ] as Array<{ id: FocusDepth; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setFocusDepth(opt.id)}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer ${
                          focusDepth === opt.id
                            ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-sm"
                            : "text-zinc-500 dark:text-zinc-400"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-5">
                  {selectedNode.description && (
                    <p className="text-[13px] text-zinc-700 dark:text-zinc-300 leading-relaxed">
                      {selectedNode.description}
                    </p>
                  )}

                  {selectedNodeEdges.outgoing.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11.5px] font-semibold text-zinc-500">
                        Outgoing ({selectedNodeEdges.outgoing.length})
                      </div>
                      <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80 border border-zinc-200 dark:border-zinc-800 rounded-lg overflow-hidden">
                        {selectedNodeEdges.outgoing.map((edge) => {
                          const target = nodeById.get(edge.targetId);
                          return (
                            <button
                              key={edge.id}
                              type="button"
                              onClick={() => setSelectedEdgeId(edge.id)}
                              className="w-full px-3 py-2.5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900 transition-colors cursor-pointer space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2 text-[12.5px]">
                                <span className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                                  <span className="text-blue-600 dark:text-blue-400 font-normal">
                                    {edge.relationType.replace(/_/g, " ")}{" "}
                                  </span>
                                  {target?.name || "Unknown"}
                                </span>
                                <span className="font-mono text-[10.5px] text-zinc-400 shrink-0 tabular-nums">
                                  {Math.round(edge.confidence * 100)}%
                                </span>
                              </div>
                              <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400 line-clamp-2 italic">
                                "{edge.evidenceExcerpt}"
                              </p>
                              <div className="text-[10.5px] text-zinc-400 truncate">
                                {edge.documentTitle}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {selectedNodeEdges.incoming.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11.5px] font-semibold text-zinc-500">
                        Incoming ({selectedNodeEdges.incoming.length})
                      </div>
                      <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80 border border-zinc-200 dark:border-zinc-800 rounded-lg overflow-hidden">
                        {selectedNodeEdges.incoming.map((edge) => {
                          const source = nodeById.get(edge.sourceId);
                          return (
                            <button
                              key={edge.id}
                              type="button"
                              onClick={() => setSelectedEdgeId(edge.id)}
                              className="w-full px-3 py-2.5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900 transition-colors cursor-pointer space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2 text-[12.5px]">
                                <span className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                                  {source?.name || "Unknown"}{" "}
                                  <span className="text-blue-600 dark:text-blue-400 font-normal">
                                    {edge.relationType.replace(/_/g, " ")}
                                  </span>
                                </span>
                                <span className="font-mono text-[10.5px] text-zinc-400 shrink-0 tabular-nums">
                                  {Math.round(edge.confidence * 100)}%
                                </span>
                              </div>
                              <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400 line-clamp-2 italic">
                                "{edge.evidenceExcerpt}"
                              </p>
                              <div className="text-[10.5px] text-zinc-400 truncate">
                                {edge.documentTitle}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="px-4 py-3.5 border-b border-zinc-200 dark:border-zinc-800">
                  <h2 className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-50">
                    Graph overview
                  </h2>
                  <p className="text-[12px] text-zinc-500 mt-0.5">
                    Select any node or link to inspect evidence excerpts.
                  </p>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-5">
                  {topHubs.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11.5px] font-semibold text-zinc-500">Most connected hubs</div>
                      <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80 border border-zinc-200 dark:border-zinc-800 rounded-lg overflow-hidden">
                        {topHubs.map((hub) => {
                          const meta = getEntityMeta(hub.entityType);
                          return (
                            <button
                              key={hub.id}
                              type="button"
                              onClick={() => focusOnNode(hub.id)}
                              className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900 transition-colors cursor-pointer"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: meta.color }}
                                />
                                <span className="text-[12.5px] font-medium text-zinc-800 dark:text-zinc-200 truncate">
                                  {hub.name}
                                </span>
                              </span>
                              <span className="font-mono text-[11px] text-zinc-500 tabular-nums shrink-0">
                                {hub.degree}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {presentTypes.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="text-[11.5px] font-semibold text-zinc-500">Entity distribution</div>
                      <div className="space-y-2">
                        {presentTypes.map(([type, count]) => {
                          const meta = getEntityMeta(type);
                          const pct = Math.round((count / Math.max(1, nodes.length)) * 100);
                          return (
                            <button
                              key={type}
                              type="button"
                              onClick={() => setEntityType(entityType === type ? "all" : type)}
                              className="w-full text-left space-y-1 cursor-pointer group"
                            >
                              <div className="flex items-center justify-between text-[12px]">
                                <span className="capitalize text-zinc-700 dark:text-zinc-300 group-hover:text-zinc-900 dark:group-hover:text-zinc-50">
                                  {meta.label}
                                </span>
                                <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                                  {count} ({pct}%)
                                </span>
                              </div>
                              <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all"
                                  style={{ width: `${pct}%`, backgroundColor: meta.color }}
                                />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {nodes.length === 0 && (
                    <p className="text-[12.5px] text-zinc-500 leading-relaxed">
                      Once relationships are extracted from your documents, hub rankings and entity type distributions will appear here.
                    </p>
                  )}
                </div>
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  );
};
