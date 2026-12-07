import DOMPurify from "dompurify";
import { marked } from "marked";

// ---------- types ----------
interface Estado {
  version: string;
  nombre: string;
  asistente: boolean;
  modelo: string | null;
  bandeja: string | null;
  soloLectura: boolean;
  vaults: { nombre: string; notas: number }[];
}
interface Resumen {
  id: string;
  vault: string;
  ruta: string;
  titulo: string;
  etiquetas: string[];
  modificada: number;
  fragmento?: string;
}
interface TareaNota {
  linea: number;
  raw: string;
  texto: string;
  hecha: boolean;
  fecha: string | null;
}
interface Nota extends Resumen {
  propiedades: Record<string, unknown>;
  contenido: string;
  enlaces: Resumen[];
  adjuntos: string[];
  rotos: string[];
  menciones: Resumen[];
  tareas: TareaNota[];
}
interface Tarea {
  id: string;
  vault: string;
  ruta: string;
  nota: string;
  linea: number;
  raw: string;
  texto: string;
  hecha: boolean;
  fecha: string | null;
  seccion: string | null;
}
interface Proyecto {
  id: string;
  vault: string;
  ruta: string;
  titulo: string;
  area: string | null;
  prioridad: string | null;
  estado: string | null;
  revisado: string | null;
  siguiente: string | null;
  pendientes: number;
  modificada: number;
}
interface Turno {
  rol: "usuario" | "asistente";
  texto: string;
}
type Vista = "inicio" | "busqueda" | "hoy" | "agenda" | "proyectos" | "tareas";

// ---------- helpers ----------
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const COLORES = ["#6f9bff", "#b18cff", "#6fd3ff", "#ff9ec7"];
let estado: Estado;
const colorVault = (v: string) => COLORES[Math.max(0, estado?.vaults.findIndex((x) => x.nombre === v) ?? 0) % COLORES.length]!;

const guardar = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
};
const leer = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};

const api = async <T>(ruta: string, init?: RequestInit): Promise<T> => {
  const r = await fetch(ruta, { ...init, headers: { "x-cerebro": "1", "content-type": "application/json", ...(init?.headers ?? {}) } });
  if (r.status === 401) {
    location.reload();
    throw new Error("Sesión cerrada.");
  }
  const body = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(body.error ?? `Error ${r.status}`);
  return body;
};

const escapar = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const hace = (ms: number) => {
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return "ahora";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  if (d < 31) return `hace ${d} d`;
  return new Date(ms).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
};

const isoHoy = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const deIso = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
};
const fechaCorta = (iso: string) => {
  if (iso === isoHoy()) return "Hoy";
  if (iso === isoHoy(1)) return "Mañana";
  if (iso === isoHoy(-1)) return "Ayer";
  const d = deIso(iso);
  const mismoAno = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short", ...(mismoAno ? {} : { year: "numeric" }) });
};
const fechaLarga = (iso: string) => deIso(iso).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" });

// ---------- markdown with wikilinks ----------
const ATTACHMENT = /\.(?!md$)[a-z0-9]{1,8}$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;

const enlazar = (texto: string, vault?: string) =>
  texto.replace(/(!?)\[\[([^\]\n]+?)\]\]/g, (_m, embed: string, inner: string) => {
    const [destinoCompleto, alias] = inner.split("|");
    const destino = (destinoCompleto ?? "").split("#")[0]!.trim();
    const etiqueta = escapar((alias ?? destinoCompleto ?? "").trim());
    const v = vault ? ` data-vault="${escapar(vault)}"` : "";
    if (ATTACHMENT.test(destino)) {
      const src = `/api/adjunto?ruta=${encodeURIComponent(destino)}${vault ? `&vault=${encodeURIComponent(vault)}` : ""}`;
      if (embed && IMAGE.test(destino)) return `<img src="${src}" alt="${etiqueta}" loading="lazy">`;
      return `<a class="adjunto" href="${src}" target="_blank" rel="noopener">${etiqueta.split("/").pop()}</a>`;
    }
    return `<a class="nota" href="#" data-ref="${escapar(destino)}"${v}>${etiqueta}</a>`;
  });

const limpiar = (html: string) => DOMPurify.sanitize(html, { ADD_ATTR: ["target", "data-ref", "data-vault"] });
const renderMarkdown = (texto: string, vault?: string) =>
  limpiar(marked.parse(enlazar(texto, vault), { gfm: true, breaks: false, async: false }) as string);
const renderLinea = (texto: string, vault?: string) =>
  limpiar(marked.parseInline(enlazar(texto, vault), { gfm: true, async: false }) as string);

const sinTitulo = (md: string, titulo: string) => {
  const m = /^\s*#\s+(.+?)\s*(?:\n|$)/.exec(md);
  return m && m[1]!.trim().toLowerCase() === titulo.trim().toLowerCase() ? md.slice(m[0].length) : md;
};

// ---------- brain canvas ----------
// Brain silhouette (side view, front to the left) in a 100 × 82 box.
const SILUETA: [number, number][] = [
  [14, 52], [8, 44], [6, 34], [9, 24], [16, 15], [26, 9], [38, 5], [50, 4], [62, 5], [73, 9], [82, 15], [89, 23],
  [93, 32], [94, 41], [91, 49], [85, 54], [80, 57], [81, 62], [77, 67], [70, 69], [62, 68], [58, 64], [56, 67],
  [55, 74], [52, 80], [48, 80], [47, 72], [46, 64], [40, 62], [32, 62], [24, 60], [18, 57],
];
// Folds (sulci) as quadratic curves [x0, y0, cx, cy, x1, y1]: they are what makes the cloud read as a brain.
const SURCOS: number[][] = [
  [26, 52, 44, 40, 64, 38], // lateral fissure
  [52, 6, 46, 22, 44, 40], // central sulcus
  [58, 7, 54, 22, 52, 36],
  [12, 30, 22, 16, 38, 12],
  [10, 42, 22, 30, 38, 24],
  [16, 50, 26, 42, 40, 34],
  [64, 12, 74, 14, 82, 22],
  [60, 24, 74, 24, 88, 32],
  [62, 34, 78, 36, 90, 44],
  [30, 58, 46, 50, 66, 46],
  [36, 61, 52, 58, 70, 54],
  [60, 62, 74, 58, 86, 53], // cerebellum boundary
  [62, 65, 72, 62, 81, 60],
  [64, 67, 72, 66, 79, 64],
];
const dentro = (x: number, y: number) => {
  let c = false;
  for (let i = 0, j = SILUETA.length - 1; i < SILUETA.length; j = i++) {
    const [xi, yi] = SILUETA[i]!;
    const [xj, yj] = SILUETA[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const enCurva = (c: number[], t: number): [number, number] => {
  const u = 1 - t;
  return [u * u * c[0]! + 2 * u * t * c[2]! + t * t * c[4]!, u * u * c[1]! + 2 * u * t * c[3]! + t * t * c[5]!];
};
// Seeded random so the brain looks the same on every visit.
let semilla = 7;
const azar = () => {
  semilla = (semilla * 16807) % 2147483647;
  return (semilla - 1) / 2147483646;
};
const puntoDentro = (cx = 50, cy = 33, r = 46): [number, number] => {
  for (let i = 0; i < 400; i++) {
    const x = cx + (azar() * 2 - 1) * r;
    const y = cy + (azar() * 2 - 1) * r * 0.8;
    if (dentro(x, y)) return [x, y];
  }
  return [50, 33];
};

interface Nodo extends Resumen {
  x: number;
  y: number;
  grado: number;
  brillo: number;
  fase: number;
}
interface Polvo {
  x: number;
  y: number;
  fase: number;
  r: number;
}

const cerebro = {
  canvas: null as unknown as HTMLCanvasElement,
  nodos: [] as Nodo[],
  porId: new Map<string, Nodo>(),
  enlaces: [] as [Nodo, Nodo][],
  vecinos: new Map<Nodo, Nodo[]>(),
  polvo: [] as Polvo[],
  malla: [] as [Polvo, Polvo][],
  puentes: [] as [Nodo, Polvo][],
  estrellas: [] as Polvo[],
  filamentos: [] as { x0: number; y0: number; cx: number; cy: number; x1: number; y1: number; fase: number }[],
  escala: 1,
  ox: 0,
  oy: 0,
  hover: null as Nodo | null,
  ultimo: 0,
  quieto: matchMedia("(prefers-reduced-motion: reduce)").matches,
  sprite: null as HTMLCanvasElement | null,
};

const crearSprite = () => {
  const s = document.createElement("canvas");
  s.width = s.height = 64;
  const g = s.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.18, "rgba(200,215,255,0.65)");
  grad.addColorStop(0.45, "rgba(120,140,255,0.18)");
  grad.addColorStop(1, "rgba(120,140,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return s;
};

const iniciarCerebro = async () => {
  const datos = await api<{ nodos: Resumen[]; enlaces: [string, string][] }>("/api/grafo");
  semilla = 7;
  const vaults = estado.vaults.map((v) => v.nombre);
  // Each vault gets its own region (first one the front lobes, second the back) but they overlap.
  const centros: [number, number][] = [[32, 32], [68, 34], [50, 20], [50, 50]];
  cerebro.nodos = datos.nodos.map((n) => {
    const c = centros[Math.max(0, vaults.indexOf(n.vault)) % centros.length]!;
    const [x, y] = puntoDentro(c[0], c[1], 30);
    return { ...n, x, y, grado: 0, brillo: 0, fase: azar() * Math.PI * 2 };
  });
  cerebro.porId = new Map(cerebro.nodos.map((n) => [n.id, n]));
  cerebro.enlaces = [];
  cerebro.vecinos = new Map();
  for (const [a, b] of datos.enlaces) {
    const na = cerebro.porId.get(a);
    const nb = cerebro.porId.get(b);
    if (!na || !nb || na === nb) continue;
    cerebro.enlaces.push([na, nb]);
    na.grado++;
    nb.grado++;
    cerebro.vecinos.set(na, [...(cerebro.vecinos.get(na) ?? []), nb]);
    cerebro.vecinos.set(nb, [...(cerebro.vecinos.get(nb) ?? []), na]);
  }
  // Force layout constrained to the silhouette.
  const n = cerebro.nodos;
  for (let paso = 0; paso < 220; paso++) {
    const t = 1 - paso / 220;
    const fx = new Float64Array(n.length);
    const fy = new Float64Array(n.length);
    for (let i = 0; i < n.length; i++) {
      for (let j = i + 1; j < n.length; j++) {
        const dx = n[i]!.x - n[j]!.x;
        const dy = n[i]!.y - n[j]!.y;
        const d2 = Math.max(dx * dx + dy * dy, 0.5);
        if (d2 > 900) continue;
        const f = 2.4 / d2;
        fx[i]! += dx * f;
        fy[i]! += dy * f;
        fx[j]! -= dx * f;
        fy[j]! -= dy * f;
      }
    }
    const indice = new Map(n.map((x, i) => [x, i]));
    for (const [a, b] of cerebro.enlaces) {
      const ia = indice.get(a)!;
      const ib = indice.get(b)!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = ((d - 9) / d) * 0.012;
      fx[ia]! += dx * f;
      fy[ia]! += dy * f;
      fx[ib]! -= dx * f;
      fy[ib]! -= dy * f;
    }
    n.forEach((nodo, i) => {
      const nx = nodo.x + Math.max(-2, Math.min(2, fx[i]!)) * t;
      const ny = nodo.y + Math.max(-2, Math.min(2, fy[i]!)) * t;
      if (dentro(nx, ny)) {
        nodo.x = nx;
        nodo.y = ny;
      }
    });
  }
  // Fine mesh that gives the brain its texture, plus filaments reaching outward.
  const mota = (x: number, y: number, r = 0.5 + azar() * 0.9): Polvo => ({ x, y, fase: azar() * Math.PI * 2, r });
  const borde: Polvo[] = [];
  for (let i = 0; i < SILUETA.length; i++) {
    const [x0, y0] = SILUETA[i]!;
    const [x1, y1] = SILUETA[(i + 1) % SILUETA.length]!;
    const pasos = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / 2.2));
    for (let k = 0; k < pasos; k++) {
      const t = k / pasos;
      const x = x0 + (x1 - x0) * t + (azar() - 0.5) * 1.2;
      const y = y0 + (y1 - y0) * t + (azar() - 0.5) * 1.2;
      borde.push(mota(x, y, 0.6 + azar() * 1.1));
    }
  }
  const pliegues = SURCOS.flatMap((c) =>
    Array.from({ length: 14 }, (_, k) => {
      const [x, y] = enCurva(c, (k + azar() * 0.6) / 14);
      return mota(x + (azar() - 0.5) * 1.4, y + (azar() - 0.5) * 1.4);
    }),
  );
  const interior = Array.from({ length: 300 }, () => {
    const [x, y] = puntoDentro();
    return mota(x, y);
  });
  cerebro.polvo = [...borde, ...pliegues, ...interior];
  cerebro.estrellas = Array.from({ length: 90 }, () => mota(-40 + azar() * 180, -20 + azar() * 120, 0.3 + azar() * 0.8)).filter(
    (p) => !dentro(p.x, p.y),
  );
  const cerca = <T extends { x: number; y: number }>(p: { x: number; y: number }, lista: T[], k: number) =>
    lista
      .filter((q) => q !== p)
      .map((q) => [q, (q.x - p.x) ** 2 + (q.y - p.y) ** 2] as const)
      .sort((a, b) => a[1] - b[1])
      .slice(0, k)
      .map(([q]) => q);
  cerebro.malla = cerebro.polvo.flatMap((p) => cerca(p, cerebro.polvo, 2).map((q) => [p, q] as [Polvo, Polvo]));
  cerebro.puentes = cerebro.nodos.flatMap((nodo) => cerca(nodo, cerebro.polvo, 2).map((q) => [nodo, q] as [Nodo, Polvo]));
  cerebro.filamentos = Array.from({ length: 22 }, () => {
    const [x0, y0] = SILUETA[Math.floor(azar() * SILUETA.length)]!;
    const ang = Math.atan2(y0 - 38, x0 - 50) + (azar() - 0.5) * 0.9;
    const largo = 18 + azar() * 40;
    const x1 = x0 + Math.cos(ang) * largo;
    const y1 = y0 + Math.sin(ang) * largo;
    return { x0, y0, cx: (x0 + x1) / 2 + (azar() - 0.5) * 16, cy: (y0 + y1) / 2 + (azar() - 0.5) * 16, x1, y1, fase: azar() * 6 };
  });
  cerebro.sprite = crearSprite();
  $("cerebro-pie").textContent = `${cerebro.nodos.length} notas y ${cerebro.enlaces.length} conexiones. Cada punto brillante es una nota.`;
  ajustarCerebro();
  requestAnimationFrame(dibujarCerebro);
};

const ajustarCerebro = () => {
  const c = cerebro.canvas;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const w = c.clientWidth;
  const h = c.clientHeight;
  c.width = Math.round(w * dpr);
  c.height = Math.round(h * dpr);
  const margen = Math.min(w, h) * 0.08;
  cerebro.escala = Math.min((w - margen * 2) / 92, (h - margen * 2) / 78);
  cerebro.ox = w / 2 - 50 * cerebro.escala;
  cerebro.oy = h / 2 - 42 * cerebro.escala;
};

const aPantalla = (x: number, y: number) => ({ x: cerebro.ox + x * cerebro.escala, y: cerebro.oy + y * cerebro.escala });
const mezcla = (x: number, a: number) => {
  // Blue at the front, violet at the back, like the reference image.
  const t = Math.max(0, Math.min(1, (x - 10) / 80));
  return `rgba(${Math.round(111 + (169 - 111) * t)},${Math.round(155 + (139 - 155) * t)},255,${a})`;
};

const dibujarCerebro = (t: number) => {
  const c = cerebro.canvas;
  if (!c.isConnected) return;
  const ctx = c.getContext("2d")!;
  const dpr = c.width / Math.max(1, c.clientWidth);
  const dt = cerebro.ultimo ? Math.min(0.1, (t - cerebro.ultimo) / 1000) : 0;
  cerebro.ultimo = t;
  const tiempo = cerebro.quieto ? 0 : t / 1000;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, c.width, c.height);
  const s = cerebro.escala;

  // Faint stars around it.
  for (const p of cerebro.estrellas) {
    const a = aPantalla(p.x, p.y);
    if (a.x < 0 || a.y < 0 || a.x > c.clientWidth || a.y > c.clientHeight) continue;
    ctx.fillStyle = mezcla(p.x, 0.18 + 0.18 * Math.sin(tiempo * 0.9 + p.fase));
    ctx.beginPath();
    ctx.arc(a.x, a.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Outline and folds, very soft.
  ctx.lineWidth = 1;
  ctx.beginPath();
  SILUETA.forEach(([x, y], i) => {
    const p = aPantalla(x, y);
    if (i) ctx.lineTo(p.x, p.y);
    else ctx.moveTo(p.x, p.y);
  });
  ctx.closePath();
  const contorno = ctx.createLinearGradient(aPantalla(6, 0).x, 0, aPantalla(94, 0).x, 0);
  contorno.addColorStop(0, mezcla(10, 0.32));
  contorno.addColorStop(1, mezcla(90, 0.32));
  ctx.strokeStyle = contorno;
  ctx.stroke();
  ctx.fillStyle = "rgba(70,90,220,0.05)";
  ctx.fill();
  ctx.lineWidth = 0.9;
  for (const cv of SURCOS) {
    const a = aPantalla(cv[0]!, cv[1]!);
    const k = aPantalla(cv[2]!, cv[3]!);
    const b = aPantalla(cv[4]!, cv[5]!);
    ctx.strokeStyle = mezcla(cv[2]!, 0.2);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(k.x, k.y, b.x, b.y);
    ctx.stroke();
  }

  // Filaments reaching out of the brain.
  ctx.lineWidth = 0.8;
  for (const f of cerebro.filamentos) {
    const a = aPantalla(f.x0, f.y0);
    const b = aPantalla(f.x1, f.y1);
    const k = aPantalla(f.cx, f.cy);
    const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
    g.addColorStop(0, mezcla(f.x0, 0.22 + 0.08 * Math.sin(tiempo + f.fase)));
    g.addColorStop(1, mezcla(f.x1, 0));
    ctx.strokeStyle = g;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(k.x, k.y, b.x, b.y);
    ctx.stroke();
  }

  ctx.globalCompositeOperation = "lighter";
  // Mesh.
  ctx.lineWidth = 0.6;
  for (const [p, q] of cerebro.malla) {
    const a = aPantalla(p.x, p.y);
    const b = aPantalla(q.x, q.y);
    ctx.strokeStyle = mezcla((p.x + q.x) / 2, 0.16);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  for (const [nodo, q] of cerebro.puentes) {
    const a = aPantalla(nodo.x, nodo.y);
    const b = aPantalla(q.x, q.y);
    ctx.strokeStyle = mezcla(nodo.x, 0.14 + nodo.brillo * 0.4);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  for (const p of cerebro.polvo) {
    const a = aPantalla(p.x, p.y);
    ctx.fillStyle = mezcla(p.x, 0.35 + 0.3 * Math.sin(tiempo * 1.3 + p.fase));
    ctx.beginPath();
    ctx.arc(a.x, a.y, p.r * Math.max(0.8, s / 5.5), 0, Math.PI * 2);
    ctx.fill();
  }
  // Real links between notes.
  ctx.lineWidth = 0.9;
  for (const [x, y] of cerebro.enlaces) {
    const a = aPantalla(x.x, x.y);
    const b = aPantalla(y.x, y.y);
    const activo = Math.max(x.brillo, y.brillo);
    ctx.strokeStyle = activo > 0.05 ? `rgba(235,240,255,${0.15 + activo * 0.6})` : mezcla((x.x + y.x) / 2, 0.22);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  // Notes, with a glow that flares when the assistant reads them.
  for (const n of cerebro.nodos) {
    const a = aPantalla(n.x, n.y);
    const r = (1.3 + Math.sqrt(n.grado) * 0.55) * Math.max(0.9, s / 5);
    const pulso = 0.75 + 0.25 * Math.sin(tiempo * 1.6 + n.fase);
    const halo = r * (4 + n.brillo * 6) * pulso;
    ctx.globalAlpha = 0.35 + n.brillo * 0.65;
    ctx.drawImage(cerebro.sprite!, a.x - halo, a.y - halo, halo * 2, halo * 2);
    ctx.globalAlpha = 1;
    ctx.fillStyle = n.brillo > 0.4 ? "#ffffff" : colorVault(n.vault);
    ctx.beginPath();
    ctx.arc(a.x, a.y, r, 0, Math.PI * 2);
    ctx.fill();
    n.brillo = n.brillo < 0.02 ? 0 : n.brillo * Math.pow(0.78, dt);
  }
  ctx.globalCompositeOperation = "source-over";

  // Labels: hovered and lit notes, without overlapping each other.
  const etiquetas = [...(cerebro.hover ? [cerebro.hover] : []), ...cerebro.nodos.filter((n) => n.brillo > 0.5).sort((a, b) => b.brillo - a.brillo)];
  const ocupadas: { x: number; y: number; w: number; h: number }[] = [];
  ctx.font = "500 12px Inter, system-ui, sans-serif";
  ctx.textBaseline = "middle";
  const vistas = new Set<Nodo>();
  for (const n of etiquetas) {
    if (vistas.has(n) || vistas.size >= 7) continue;
    const a = aPantalla(n.x, n.y);
    const texto = n.titulo.length > 32 ? `${n.titulo.slice(0, 31)}…` : n.titulo;
    const w = ctx.measureText(texto).width + 16;
    let x = a.x + 10;
    if (x + w > c.clientWidth - 6) x = a.x - 10 - w;
    const caja = { x, y: a.y - 12, w, h: 24 };
    if (ocupadas.some((o) => caja.x < o.x + o.w && caja.x + caja.w > o.x && caja.y < o.y + o.h && caja.y + caja.h > o.y)) continue;
    ocupadas.push(caja);
    vistas.add(n);
    ctx.fillStyle = "rgba(8,13,31,0.88)";
    ctx.strokeStyle = "rgba(111,155,255,0.35)";
    ctx.beginPath();
    ctx.roundRect(caja.x, caja.y, caja.w, caja.h, 7);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#e7eaf8";
    ctx.fillText(texto, caja.x + 8, a.y);
  }
  requestAnimationFrame(dibujarCerebro);
};

const encender = (ids: string[]) => {
  for (const id of ids) {
    const n = cerebro.porId.get(id);
    if (!n) continue;
    n.brillo = 1;
    for (const v of cerebro.vecinos.get(n) ?? []) v.brillo = Math.max(v.brillo, 0.35);
  }
};

const nodoEn = (x: number, y: number): Nodo | null => {
  let mejor: Nodo | null = null;
  let distancia = 16 * 16;
  for (const n of cerebro.nodos) {
    const p = aPantalla(n.x, n.y);
    const d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d < distancia) {
      distancia = d;
      mejor = n;
    }
  }
  return mejor;
};

// ---------- toasts ----------
const avisar = (texto: string, deshacer?: () => void) => {
  document.querySelector(".tostada")?.remove();
  const t = document.createElement("div");
  t.className = "tostada";
  t.setAttribute("role", "status");
  t.innerHTML = `<span>${escapar(texto)}</span>${deshacer ? '<button type="button">Deshacer</button>' : ""}`;
  t.querySelector("button")?.addEventListener("click", () => {
    t.remove();
    deshacer?.();
  });
  document.body.append(t);
  setTimeout(() => t.remove(), 5000);
};

// ---------- data ----------
let tareas: Tarea[] = [];
let proyectos: Proyecto[] = [];

const cargarResumen = async () => {
  const r = await api<{ hoy: number; agenda: number; tareas: number }>("/api/resumen");
  const hoy = $("cuenta-hoy");
  hoy.textContent = r.hoy ? String(r.hoy) : "";
  hoy.classList.toggle("urgente", r.hoy > 0);
  $("cuenta-agenda").textContent = r.agenda ? String(r.agenda) : "";
  $("cuenta-tareas").textContent = r.tareas ? String(r.tareas) : "";
};
const cargarTareas = async (estadoTareas: "abiertas" | "hechas" = "abiertas") => {
  const r = await api<{ tareas: Tarea[] }>(`/api/tareas?estado=${estadoTareas}`);
  if (estadoTareas === "abiertas") tareas = r.tareas;
  return r.tareas;
};
const cargarProyectos = async () => {
  proyectos = (await api<{ proyectos: Proyecto[] }>("/api/proyectos")).proyectos;
  $("cuenta-proyectos").textContent = proyectos.length ? String(proyectos.length) : "";
  return proyectos;
};

// ---------- task rows ----------
const filaTarea = (t: Tarea, conNota = true) => {
  const hoy = isoHoy();
  const clase = t.fecha ? (t.fecha < hoy ? "vencida" : t.fecha === hoy ? "hoy" : "") : "";
  const fecha = t.fecha ? `<span class="fecha-pill ${clase}">${t.fecha < hoy ? "Venció " : ""}${escapar(fechaCorta(t.fecha))}</span>` : "";
  const nota = conNota
    ? `<button type="button" class="ir-nota" data-ref="${escapar(t.ruta)}" data-vault="${escapar(t.vault)}"><i style="background:${colorVault(t.vault)}"></i>${escapar(t.nota)}${t.seccion ? ` › ${escapar(t.seccion)}` : ""}</button>`
    : t.seccion
      ? `<span>${escapar(t.seccion)}</span>`
      : "";
  return `<li class="tarea${t.hecha ? " hecha" : ""}" data-id="${escapar(t.id)}">
    <input type="checkbox" class="check" aria-label="Marcar como hecha: ${escapar(t.texto)}" ${t.hecha ? "checked" : ""} ${estado.soloLectura ? "disabled" : ""}>
    <div class="tarea-cuerpo"><div class="tarea-texto">${renderLinea(t.texto, t.vault)}</div>
    ${fecha || nota ? `<div class="tarea-meta">${fecha}${nota}</div>` : ""}</div></li>`;
};

const indiceTareas = new Map<string, Tarea>();
const pintarTareas = (lista: Tarea[], conNota = true) => {
  for (const t of lista) indiceTareas.set(t.id, t);
  return lista.map((t) => filaTarea(t, conNota)).join("");
};

const alternarTarea = async (t: Tarea, hecha: boolean, li?: HTMLElement | null) => {
  li?.classList.toggle("hecha", hecha);
  try {
    const r = await api<{ tarea: Tarea | null }>("/api/tareas/marcar", {
      method: "POST",
      body: JSON.stringify({ vault: t.vault, ruta: t.ruta, linea: t.linea, raw: t.raw, hecha }),
    });
    if (r.tarea) Object.assign(t, { raw: r.tarea.raw, hecha: r.tarea.hecha, linea: r.tarea.linea });
    void cargarResumen();
    encender([`${t.vault}:${t.ruta}`]);
    if (hecha) avisar(`Hecha: ${t.texto}`, () => void alternarTarea(t, false).then(() => refrescarVista()));
    return true;
  } catch (e) {
    li?.classList.toggle("hecha", !hecha);
    const check = li?.querySelector<HTMLInputElement>(".check");
    if (check) check.checked = !hecha;
    avisar((e as Error).message);
    return false;
  }
};

// ---------- note panel ----------
const historialNotas: { ref: string; vault?: string }[] = [];

const filaNota = (n: Resumen, extra?: string) => `
  <li><button type="button" class="fila-nota" data-ref="${escapar(n.ruta)}" data-vault="${escapar(n.vault)}">
    <i style="background:${colorVault(n.vault)}"></i>
    <span class="t">${escapar(n.titulo)}</span>
    <span class="c">${hace(n.modificada)}</span>
    ${extra ? `<span class="f">${escapar(extra)}</span>` : ""}
  </button></li>`;

const abrirNota = async (ref: string, vault?: string, apilar = true) => {
  const panel = $("panel-nota");
  const cuerpo = $("nota-cuerpo");
  if (!panel.classList.contains("abierto")) historialNotas.length = 0;
  $("nota-cabeza").textContent = "";
  cuerpo.innerHTML = `<p class="subtitulo">Abriendo…</p>`;
  panel.classList.add("abierto");
  panel.querySelector<HTMLElement>("[data-cerrar]")?.focus();
  try {
    const q = new URLSearchParams({ ref, ...(vault ? { vault } : {}) });
    const nota = await api<Nota>(`/api/nota?${q}`);
    if (apilar) historialNotas.push({ ref: nota.ruta, vault: nota.vault });
    encender([nota.id]);
    $("nota-cabeza").textContent = nota.vault;
    const carpeta = nota.ruta.split("/").slice(0, -1);
    cuerpo.innerHTML = `
      <h1 class="nota-titulo">${escapar(nota.titulo)}</h1>
      <p class="nota-ruta"><i style="background:${colorVault(nota.vault)}"></i>${[nota.vault, ...carpeta].map(escapar).join(" › ")}</p>
      <p class="nota-ruta">Actualizada ${hace(nota.modificada)}</p>
      ${nota.etiquetas.length ? `<div class="etiquetas">${nota.etiquetas.map((t) => `<span>#${escapar(t)}</span>`).join("")}</div>` : ""}
      <article class="prosa" id="nota-prosa">${renderMarkdown(sinTitulo(nota.contenido, nota.titulo), nota.vault)}</article>
      ${estado.asistente ? `<button class="boton-texto" type="button" id="preguntar-nota">Preguntar sobre esta nota</button>` : ""}
      <div class="conexiones">
        ${nota.menciones.length ? `<h3>La mencionan (${nota.menciones.length})</h3><ul class="lista-notas">${nota.menciones.map((n) => filaNota(n)).join("")}</ul>` : ""}
        ${nota.enlaces.length ? `<h3>Enlaza a (${nota.enlaces.length})</h3><ul class="lista-notas">${nota.enlaces.map((n) => filaNota(n)).join("")}</ul>` : ""}
      </div>`;
    const prosa = $("nota-prosa");
    const rotos = new Set(nota.rotos.map((r) => r.toLowerCase()));
    prosa.querySelectorAll<HTMLAnchorElement>("a.nota").forEach((a) => {
      if (rotos.has((a.dataset["ref"] ?? "").toLowerCase())) a.classList.add("roto");
    });
    // The note's checkboxes map one to one to its tasks; make them work.
    const casillas = [...prosa.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    if (casillas.length === nota.tareas.length && !estado.soloLectura) {
      casillas.forEach((c, i) => {
        const tn = nota.tareas[i]!;
        const t: Tarea = { id: `${nota.vault}:${nota.ruta}:${tn.linea}`, vault: nota.vault, ruta: nota.ruta, nota: nota.titulo, seccion: null, ...tn };
        c.disabled = false;
        c.classList.add("check");
        c.addEventListener("change", () => void alternarTarea(t, c.checked).then(() => refrescarVista()));
      });
    }
    cuerpo.scrollTop = 0;
    $("preguntar-nota")?.addEventListener("click", () => {
      cerrarNota();
      irA("inicio");
      fijarModo("preguntar");
      const entrada = $<HTMLTextAreaElement>("entrada");
      entrada.value = `Sobre [[${nota.titulo}]]: `;
      ajustarEntrada();
      entrada.focus();
    });
  } catch (e) {
    cuerpo.innerHTML = `<p class="aviso">${escapar((e as Error).message)}</p>`;
  }
};
const cerrarNota = () => {
  historialNotas.length = 0;
  $("panel-nota").classList.remove("abierto");
};

// ---------- views ----------
let vista: Vista = "inicio";
const VISTAS: Vista[] = ["inicio", "busqueda", "hoy", "agenda", "proyectos", "tareas"];

const irA = (v: Vista) => {
  if (location.hash !== `#${v}`) history.replaceState(null, "", `#${v}`);
  mostrar(v);
};

const mostrar = (v: Vista) => {
  vista = v;
  document.querySelectorAll<HTMLElement>(".vista").forEach((s) => (s.hidden = s.dataset["vista"] !== v));
  document.querySelectorAll<HTMLAnchorElement>(".menu a").forEach((a) =>
    a.dataset["vista"] === v ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"),
  );
  $("app").classList.remove("menu-abierto");
  $("contenido").scrollTop = 0;
  void refrescarVista();
};

const refrescarVista = async () => {
  try {
    if (vista === "inicio") await pintarInicio();
    else if (vista === "busqueda") await buscar($<HTMLInputElement>("buscar").value);
    else if (vista === "hoy") await pintarHoy();
    else if (vista === "agenda") await pintarAgenda();
    else if (vista === "proyectos") await pintarProyectos();
    else if (vista === "tareas") await pintarTareasVista();
  } catch (e) {
    avisar((e as Error).message);
  }
};

const pintarInicio = async () => {
  const [lista, pr, rec] = await Promise.all([
    cargarTareas(),
    cargarProyectos(),
    api<{ notas: Resumen[] }>("/api/recientes?limite=6"),
  ]);
  const hoy = isoHoy();
  const urgentes = lista.filter((t) => t.fecha && t.fecha <= hoy);
  const mostrarTareas = (urgentes.length ? urgentes : lista).slice(0, 5);
  $("inicio-hoy").innerHTML = mostrarTareas.length
    ? pintarTareas(mostrarTareas)
    : `<li><p class="vacio">No tienes pendientes abiertos.</p></li>`;
  const tarjetaHoy = $("inicio-hoy").closest(".tarjeta")!.querySelector("h2")!;
  tarjetaHoy.textContent = urgentes.length ? "Para hoy" : "Pendientes";
  $("inicio-proyectos").innerHTML = pr.length
    ? pr
        .slice(0, 4)
        .map(
          (p) => `<li><button type="button" class="proyecto-mini" data-ref="${escapar(p.ruta)}" data-vault="${escapar(p.vault)}">
            <span class="t"><i style="background:${colorVault(p.vault)}"></i>${escapar(p.titulo)}</span>
            ${p.siguiente ? `<span class="s">${escapar(p.siguiente)}</span>` : ""}</button></li>`,
        )
        .join("")
    : `<li><p class="vacio">Marca tus proyectos con <code>tipo: proyecto</code> para verlos aquí.</p></li>`;
  $("inicio-recientes").innerHTML = rec.notas.map((n) => filaNota(n)).join("");
};

const filtroVaults = (contenedor: string, actual: string, alCambiar: (v: string) => void) => {
  const el = $(contenedor);
  if (estado.vaults.length < 2) {
    el.innerHTML = "";
    return;
  }
  el.innerHTML = [`<button type="button" data-v="" aria-pressed="${!actual}">Todos</button>`, ...estado.vaults.map(
    (v) => `<button type="button" data-v="${escapar(v.nombre)}" aria-pressed="${actual === v.nombre}"><i style="background:${colorVault(v.nombre)}"></i>${escapar(v.nombre)}</button>`,
  )].join("");
  el.querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.addEventListener("click", () => alCambiar(b.dataset["v"] ?? "")));
};

let vaultBusqueda = "";
let temporizador = 0;
const buscar = async (q: string) => {
  filtroVaults("filtros-busqueda", vaultBusqueda, (v) => {
    vaultBusqueda = v;
    void buscar($<HTMLInputElement>("buscar").value);
  });
  if (!q.trim()) {
    const { notas } = await api<{ notas: Resumen[] }>("/api/recientes?limite=40");
    const filtradas = notas.filter((n) => !vaultBusqueda || n.vault === vaultBusqueda);
    $("buscar-subtitulo").textContent = "Cambios recientes";
    $("buscar-lista").innerHTML = filtradas.map((n) => filaNota(n, n.fragmento)).join("");
    return;
  }
  const params = new URLSearchParams({ q, ...(vaultBusqueda ? { vault: vaultBusqueda } : {}) });
  const { resultados } = await api<{ resultados: Resumen[] }>(`/api/buscar?${params}`);
  $("buscar-subtitulo").textContent = `${resultados.length} ${resultados.length === 1 ? "nota" : "notas"} para "${q}"`;
  $("buscar-lista").innerHTML = resultados.length
    ? resultados.map((n) => filaNota(n, n.fragmento)).join("")
    : `<li><p class="vacio">Nada coincide. Prueba con otra palabra o con menos palabras.</p></li>`;
  encender(resultados.slice(0, 12).map((r) => r.id));
};

const GUIA_FECHAS = `<div class="guia"><strong>Ponle fecha a un pendiente</strong> para verlo aquí: usa <strong>Crear tarea</strong> en Inicio y elige el día, o escribe <code>📅 2026-10-25</code> al final de un <code>- [ ]</code> en Obsidian. También funcionan <code>[due:: 2026-10-25]</code> y <code>@2026-10-25</code>, y los pendientes de una nota diaria toman la fecha de esa nota.</div>`;

const pintarHoy = async () => {
  const lista = await cargarTareas();
  const hoy = isoHoy();
  $("hoy-fecha").textContent = fechaLarga(hoy);
  const vencidas = lista.filter((t) => t.fecha && t.fecha < hoy);
  const deHoy = lista.filter((t) => t.fecha === hoy);
  const { notas } = await api<{ notas: Resumen[] }>("/api/recientes?limite=50");
  const inicioDia = new Date().setHours(0, 0, 0, 0);
  const notasHoy = notas.filter((n) => n.modificada >= inicioDia);
  const sinFecha = lista.filter((t) => !t.fecha).slice(0, 8);
  let html = "";
  if (vencidas.length) html += `<section class="grupo"><h2>Vencidas <small>${vencidas.length}</small></h2><ul class="lista-tareas">${pintarTareas(vencidas)}</ul></section>`;
  html += `<section class="grupo"><h2>Para hoy <small>${deHoy.length}</small></h2>${deHoy.length ? `<ul class="lista-tareas">${pintarTareas(deHoy)}</ul>` : `<p class="vacio">Nada con fecha de hoy.</p>`}</section>`;
  if (!vencidas.length && !deHoy.length && sinFecha.length)
    html += `<section class="grupo"><h2>Pendientes sin fecha más recientes</h2><ul class="lista-tareas">${pintarTareas(sinFecha)}</ul></section>`;
  html += `<section class="grupo"><h2>Notas que cambiaron hoy <small>${notasHoy.length}</small></h2>${notasHoy.length ? `<ul class="lista-notas">${notasHoy.map((n) => filaNota(n)).join("")}</ul>` : `<p class="vacio">Ninguna todavía.</p>`}</section>`;
  if (!lista.some((t) => t.fecha)) html += GUIA_FECHAS;
  $("hoy-contenido").innerHTML = html;
};

const pintarAgenda = async () => {
  const lista = await cargarTareas();
  const hoy = isoHoy();
  const vencidas = lista.filter((t) => t.fecha && t.fecha < hoy);
  const proximas = lista.filter((t) => t.fecha && t.fecha >= hoy);
  const porDia = new Map<string, Tarea[]>();
  for (const t of proximas) porDia.set(t.fecha!, [...(porDia.get(t.fecha!) ?? []), t]);
  let html = "";
  if (vencidas.length) html += `<section class="grupo"><h2>Vencidas <small>${vencidas.length}</small></h2><ul class="lista-tareas">${pintarTareas(vencidas)}</ul></section>`;
  for (const [dia, items] of porDia)
    html += `<section class="grupo"><h2>${escapar(fechaCorta(dia))} <small>${escapar(fechaLarga(dia))}</small></h2><ul class="lista-tareas">${pintarTareas(items)}</ul></section>`;
  if (!html) html = `<p class="vacio">No hay pendientes con fecha.</p>`;
  $("agenda-contenido").innerHTML = html + (proximas.length + vencidas.length < 3 ? GUIA_FECHAS : "");
};

let vaultProyectos = "";
const pintarProyectos = async () => {
  const lista = await cargarProyectos();
  filtroVaults("filtros-proyectos", vaultProyectos, (v) => {
    vaultProyectos = v;
    void pintarProyectos();
  });
  const visibles = lista.filter((p) => !vaultProyectos || p.vault === vaultProyectos);
  $("proyectos-lista").innerHTML = visibles.length
    ? visibles
        .map((p) => {
          const principal = /principal|alta|high|urgente/i.test(p.prioridad ?? "");
          const prioridad = p.prioridad ? p.prioridad.replace(/_/g, " ") : null;
          return `<button type="button" class="proyecto" data-ref="${escapar(p.ruta)}" data-vault="${escapar(p.vault)}">
            <div class="proyecto-cabeza"><i style="background:${colorVault(p.vault)}"></i><h3>${escapar(p.titulo)}</h3>
            ${prioridad ? `<span class="etiqueta${principal ? " destacada" : ""}">${escapar(prioridad.length > 22 ? `${prioridad.slice(0, 21)}…` : prioridad)}</span>` : ""}</div>
            ${p.siguiente ? `<p>${escapar(p.siguiente)}</p>` : `<p>Sin siguiente paso anotado.</p>`}
            <div class="proyecto-pie">${p.area ? `<span>${escapar(p.area)}</span>` : ""}${p.pendientes ? `<span>${p.pendientes} ${p.pendientes === 1 ? "pendiente" : "pendientes"}</span>` : ""}<span>${p.revisado ? `Revisado ${escapar(String(p.revisado))}` : `Editado ${hace(p.modificada)}`}</span></div>
          </button>`;
        })
        .join("")
    : `<p class="vacio">No encontré notas de proyecto. Agrega <code>tipo: proyecto</code> a sus propiedades.</p>`;
};

let estadoTareas: "abiertas" | "hechas" = "abiertas";
let vaultTareas = "";
const pintarTareasVista = async () => {
  const lista = (await cargarTareas(estadoTareas)).filter((t) => !vaultTareas || t.vault === vaultTareas);
  const filtros = $("filtros-tareas");
  filtros.innerHTML = `<button type="button" data-e="abiertas" aria-pressed="${estadoTareas === "abiertas"}">Abiertas</button><button type="button" data-e="hechas" aria-pressed="${estadoTareas === "hechas"}">Hechas</button>`;
  filtros.querySelectorAll<HTMLButtonElement>("button").forEach((b) =>
    b.addEventListener("click", () => {
      estadoTareas = b.dataset["e"] as typeof estadoTareas;
      void pintarTareasVista();
    }),
  );
  if (estado.vaults.length > 1) {
    const extra = document.createElement("span");
    extra.style.display = "contents";
    const separador = document.createElement("span");
    separador.className = "separador";
    filtros.append(separador, extra);
    extra.innerHTML = [`<button type="button" data-v="" aria-pressed="${!vaultTareas}">Todos</button>`, ...estado.vaults.map(
      (v) => `<button type="button" data-v="${escapar(v.nombre)}" aria-pressed="${vaultTareas === v.nombre}"><i style="background:${colorVault(v.nombre)}"></i>${escapar(v.nombre)}</button>`,
    )].join("");
    extra.querySelectorAll<HTMLButtonElement>("button").forEach((b) =>
      b.addEventListener("click", () => {
        vaultTareas = b.dataset["v"] ?? "";
        void pintarTareasVista();
      }),
    );
  }
  const porNota = new Map<string, Tarea[]>();
  for (const t of lista) porNota.set(`${t.vault}:${t.ruta}`, [...(porNota.get(`${t.vault}:${t.ruta}`) ?? []), t]);
  $("tareas-contenido").innerHTML = porNota.size
    ? [...porNota.values()]
        .map(
          (items) => `<section class="grupo"><h2><button type="button" class="ir-nota" data-ref="${escapar(items[0]!.ruta)}" data-vault="${escapar(items[0]!.vault)}">${escapar(items[0]!.nota)}</button> <small>${escapar(items[0]!.vault)} · ${items.length}</small></h2>
          <ul class="lista-tareas">${pintarTareas(items, false)}</ul></section>`,
        )
        .join("")
    : `<p class="vacio">${estadoTareas === "abiertas" ? "No tienes pendientes abiertos. Buen trabajo." : "Todavía no hay tareas hechas."}</p>`;
};

// ---------- composer ----------
const conversacion: Turno[] = [];
type Modo = "preguntar" | "tarea" | "idea";
let modo: Modo = "preguntar";
let web = false;
let ocupado = false;

const setEstado = (t: string) => ($("estado").textContent = t);

const fijarModo = (m: Modo) => {
  modo = m;
  const entrada = $<HTMLTextAreaElement>("entrada");
  const bandeja = estado.bandeja ? estado.bandeja.split(":").slice(1).join(":").replace(/\.md$/, "").split("/").pop() : "la Bandeja";
  const corto = matchMedia("(max-width: 480px)").matches;
  entrada.placeholder =
    m === "tarea"
      ? corto ? "Escribe la tarea..." : `Escribe la tarea; se guardará en ${bandeja}`
      : m === "idea"
        ? corto ? "Anota una idea..." : `Anota una idea para ${bandeja}`
        : estado.asistente
          ? web
            ? corto ? "Pregunta (con la web)..." : "Pregunta; también buscaré en la web..."
            : corto ? "Pregunta o usa la voz..." : "Pregunta, escribe o usa la voz..."
          : "Falta tu llave de la API de Claude";
  $("fecha-tarea").hidden = m !== "tarea";
  document.querySelectorAll<HTMLButtonElement>("#chips button").forEach((b) => {
    const a = b.dataset["accion"];
    b.setAttribute("aria-pressed", String((a === "tarea" && m === "tarea") || (a === "idea" && m === "idea") || (a === "web" && web && m === "preguntar")));
  });
  const aviso = $("modo-activo");
  const textos: Record<string, string> = {
    tarea: "Creando una tarea. Elige una fecha si quieres verla en la Agenda.",
    idea: `Guardando en ${bandeja}.`,
    web: "Búsqueda web activada: cada búsqueda cuesta alrededor de un centavo de dólar.",
  };
  const clave = m !== "preguntar" ? m : web ? "web" : "";
  aviso.hidden = !clave;
  if (clave) {
    aviso.innerHTML = `<span>${escapar(textos[clave]!)}</span><button type="button">${clave === "web" ? "Desactivar" : "Cancelar"}</button>`;
    aviso.querySelector("button")!.addEventListener("click", () => {
      if (clave === "web") web = false;
      fijarModo(estado.asistente ? "preguntar" : "idea");
    });
  }
  actualizarEnviar();
};

const actualizarEnviar = () => {
  const vacio = !$<HTMLTextAreaElement>("entrada").value.trim();
  $<HTMLButtonElement>("enviar").disabled = vacio || ocupado || (modo === "preguntar" && !estado.asistente);
};

const ajustarEntrada = () => {
  const e = $<HTMLTextAreaElement>("entrada");
  e.style.height = "auto";
  e.style.height = `${Math.min(e.scrollHeight, 150)}px`;
  actualizarEnviar();
};

const zonaConversacion = () => {
  const zona = $("conversacion");
  if (zona.hidden) {
    zona.hidden = false;
    zona.innerHTML = `<header><h2>Conversación</h2><button class="boton-texto" type="button" id="limpiar" style="margin:0">Nueva conversación</button></header>`;
    $("limpiar").addEventListener("click", () => {
      conversacion.length = 0;
      zona.hidden = true;
      zona.innerHTML = "";
    });
  }
  return zona;
};

const preguntar = async (pregunta: string, conWeb = web) => {
  if (ocupado || !pregunta.trim()) return;
  ocupado = true;
  detenerVoz();
  const zona = zonaConversacion();
  const turno = document.createElement("div");
  turno.className = "turno";
  turno.innerHTML = `<p class="pregunta"></p><ul class="actividad"></ul><div class="respuesta prosa escribiendo"></div><div class="fuentes"></div>`;
  turno.querySelector(".pregunta")!.textContent = pregunta.replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, "$2");
  zona.append(turno);
  turno.scrollIntoView({ behavior: cerebro.quieto ? "auto" : "smooth", block: "nearest" });
  const actividad = turno.querySelector<HTMLElement>(".actividad")!;
  const respuesta = turno.querySelector<HTMLElement>(".respuesta")!;
  const fuentes = turno.querySelector<HTMLElement>(".fuentes")!;
  const vistas = new Set<string>();
  setEstado("Pensando…");
  actualizarEnviar();

  let texto = "";
  let pendiente = false;
  const pintar = () => {
    if (pendiente) return;
    pendiente = true;
    requestAnimationFrame(() => {
      pendiente = false;
      respuesta.innerHTML = renderMarkdown(texto);
    });
  };
  try {
    const r = await fetch("/api/preguntar", {
      method: "POST",
      headers: { "content-type": "application/json", "x-cerebro": "1" },
      body: JSON.stringify({ pregunta, historial: conversacion.slice(-12), web: conWeb }),
    });
    if (!r.ok || !r.body) {
      const error = (await r.json().catch(() => ({}))) as { error?: string };
      throw new Error(error.error ?? `Error ${r.status}`);
    }
    const lector = r.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await lector.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let corte: number;
      while ((corte = buffer.indexOf("\n\n")) >= 0) {
        const linea = buffer.slice(0, corte).replace(/^data: ?/, "");
        buffer = buffer.slice(corte + 2);
        if (!linea) continue;
        const ev = JSON.parse(linea) as { tipo: string; texto?: string; resumen?: string; notas?: string[]; mensaje?: string; titulo?: string; url?: string };
        if (ev.tipo === "texto") {
          texto += ev.texto;
          setEstado("");
          pintar();
        } else if (ev.tipo === "herramienta") {
          const li = document.createElement("li");
          li.textContent = ev.resumen ?? "";
          actividad.append(li);
          setEstado(`${ev.resumen}…`);
        } else if (ev.tipo === "tocadas") encender(ev.notas ?? []);
        else if (ev.tipo === "fuente" && ev.url && !vistas.has(ev.url)) {
          vistas.add(ev.url);
          const a = document.createElement("a");
          a.href = ev.url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = ev.titulo ?? ev.url;
          a.title = ev.url;
          fuentes.append(a);
        } else if (ev.tipo === "error") throw new Error(ev.mensaje);
      }
    }
    respuesta.classList.remove("escribiendo");
    respuesta.innerHTML = renderMarkdown(texto || "No obtuve respuesta.");
    conversacion.push({ rol: "usuario", texto: pregunta }, { rol: "asistente", texto });
    setEstado("");
    if (vozActiva) hablar(texto);
    void cargarResumen();
    if (/Marcó|Escribió|Creó|Editó|Reabrió/.test(actividad.textContent ?? "")) void refrescarVista();
  } catch (e) {
    respuesta.classList.remove("escribiendo");
    respuesta.innerHTML = `${texto ? renderMarkdown(texto) : ""}<p class="aviso">${escapar((e as Error).message)}</p>`;
    setEstado("");
  } finally {
    ocupado = false;
    actualizarEnviar();
  }
};

const capturar = async (texto: string, tipo: "tarea" | "nota", fecha: string | null) => {
  if (ocupado || !texto.trim()) return;
  ocupado = true;
  actualizarEnviar();
  try {
    const r = await api<{ destino: string; linea: string }>("/api/capturar", {
      method: "POST",
      body: JSON.stringify({ texto, tipo, fecha }),
    });
    encender([r.destino]);
    const destino = r.destino.split(":").slice(1).join(":").replace(/\.md$/, "").split("/").pop();
    avisar(tipo === "tarea" ? `Tarea guardada en ${destino}${fecha ? ` para ${fechaCorta(fecha)}` : ""}` : `Guardado en ${destino}`);
    void cargarResumen();
    void refrescarVista();
  } catch (e) {
    avisar((e as Error).message);
  } finally {
    ocupado = false;
    actualizarEnviar();
  }
};

const enviar = () => {
  const entrada = $<HTMLTextAreaElement>("entrada");
  const texto = entrada.value.trim();
  if (!texto || ocupado) return;
  if (modo === "preguntar" && !estado.asistente) return;
  entrada.value = "";
  ajustarEntrada();
  if (modo === "preguntar") void preguntar(texto);
  else if (modo === "tarea") {
    const fecha = $<HTMLInputElement>("fecha-tarea").value || null;
    $<HTMLInputElement>("fecha-tarea").value = "";
    void capturar(texto, "tarea", fecha);
  } else void capturar(texto, "nota", null);
};

// ---------- note picker (Resumir nota) ----------
const elegirNota = (): Promise<Resumen | null> =>
  new Promise((resolve) => {
    const sel = $("selector");
    const input = $<HTMLInputElement>("selector-buscar");
    const lista = $("selector-lista");
    sel.hidden = false;
    input.value = "";
    let ultimo: Resumen[] = [];
    const pintar = (items: Resumen[]) => {
      ultimo = items;
      lista.innerHTML = items.map((n) => filaNota(n, n.fragmento)).join("");
    };
    const cargar = async (q: string) => {
      if (!q.trim()) pintar((await api<{ notas: Resumen[] }>("/api/recientes?limite=12")).notas);
      else pintar((await api<{ resultados: Resumen[] }>(`/api/buscar?q=${encodeURIComponent(q)}`)).resultados.slice(0, 15));
    };
    const cerrar = (n: Resumen | null) => {
      sel.hidden = true;
      sel.removeEventListener("click", alClic, true);
      input.removeEventListener("input", alEscribir);
      resolve(n);
    };
    let t = 0;
    const alEscribir = () => {
      clearTimeout(t);
      t = window.setTimeout(() => void cargar(input.value), 160);
    };
    const alClic = (e: Event) => {
      const el = e.target as HTMLElement;
      if (el === sel || el.closest("[data-cerrar-selector]")) {
        e.stopPropagation();
        cerrar(null);
        return;
      }
      const fila = el.closest<HTMLElement>(".fila-nota");
      if (fila) {
        e.preventDefault();
        e.stopPropagation();
        cerrar(ultimo.find((n) => n.ruta === fila.dataset["ref"] && n.vault === fila.dataset["vault"]) ?? null);
      }
    };
    sel.addEventListener("click", alClic, true);
    input.addEventListener("input", alEscribir);
    void cargar("");
    setTimeout(() => input.focus(), 30);
  });

// ---------- voice ----------
type Reconocimiento = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};
const Reconocedor = ((window as unknown as Record<string, unknown>)["SpeechRecognition"] ??
  (window as unknown as Record<string, unknown>)["webkitSpeechRecognition"]) as (new () => Reconocimiento) | undefined;
let escuchando: Reconocimiento | null = null;
let vozActiva = leer("cerebro_voz") === "1";

const dictar = () => {
  if (!Reconocedor) {
    setEstado("Este navegador no permite dictar. En el celular, abre Cerebro con su enlace HTTPS de Tailscale.");
    return;
  }
  if (escuchando) {
    escuchando.stop();
    return;
  }
  detenerVoz();
  const rec = new Reconocedor();
  rec.lang = "es-MX";
  rec.interimResults = true;
  rec.continuous = false;
  const entrada = $<HTMLTextAreaElement>("entrada");
  const previo = entrada.value ? `${entrada.value.trim()} ` : "";
  let final = "";
  rec.onresult = (e) => {
    let interino = "";
    final = "";
    for (let i = 0; i < e.results.length; i++) {
      const r = e.results[i]!;
      if (r.isFinal) final += r[0]!.transcript;
      else interino += r[0]!.transcript;
    }
    entrada.value = previo + final + interino;
    ajustarEntrada();
  };
  rec.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed")
      setEstado("El navegador no tiene permiso para usar el micrófono. Actívalo en los ajustes del sitio.");
    else if (e.error !== "aborted" && e.error !== "no-speech") setEstado(`No pude escuchar (${e.error}).`);
  };
  rec.onend = () => {
    escuchando = null;
    $("microfono").classList.remove("escuchando");
    if (($("estado").textContent ?? "") === "Escuchando…") setEstado("");
    if (final.trim()) enviar();
  };
  escuchando = rec;
  $("microfono").classList.add("escuchando");
  setEstado("Escuchando…");
  rec.start();
};

const textoPlano = (md: string) =>
  md
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, (_m, t: string) => t.split("/").pop()!.replace(/\.md$/, ""))
    .replace(/[*_`#>|]/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");

const hablar = (md: string) => {
  if (!("speechSynthesis" in window)) return;
  const u = new SpeechSynthesisUtterance(textoPlano(md));
  const voces = speechSynthesis.getVoices();
  u.voice = voces.find((v) => v.lang === "es-MX") ?? voces.find((v) => v.lang.startsWith("es")) ?? null;
  u.lang = u.voice?.lang ?? "es-MX";
  u.rate = 1.05;
  speechSynthesis.speak(u);
};
const detenerVoz = () => {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
};

// ---------- start ----------
const saludo = () => {
  const nombre = estado.nombre ? `, ${estado.nombre}` : "";
  return `Hola${nombre}.`;
};

const iniciar = async () => {
  estado = await api<Estado>("/api/estado");
  $("saludo").textContent = saludo();
  $("vaults").innerHTML = estado.vaults
    .map((v) => `<span><i style="background:${colorVault(v.nombre)};color:${colorVault(v.nombre)}"></i>${escapar(v.nombre)}<b>${v.notas}</b></span>`)
    .join("");
  $("modelo").textContent = estado.asistente ? `Asistente: ${estado.modelo}` : "Asistente apagado: falta la llave de la API";

  // Sidebar.
  const app = $("app");
  if (leer("cerebro_plegado") === "1") app.classList.add("plegado");
  $("plegar").addEventListener("click", () => {
    app.classList.toggle("plegado");
    guardar("cerebro_plegado", app.classList.contains("plegado") ? "1" : "0");
    requestAnimationFrame(ajustarCerebro);
  });
  $("abrir-menu").addEventListener("click", () => app.classList.add("menu-abierto"));
  $("velo").addEventListener("click", () => app.classList.remove("menu-abierto"));
  const voz = $<HTMLInputElement>("voz");
  voz.checked = vozActiva;
  if (!("speechSynthesis" in window)) voz.closest("label")!.hidden = true;
  voz.addEventListener("change", () => {
    vozActiva = voz.checked;
    guardar("cerebro_voz", vozActiva ? "1" : "0");
    if (!vozActiva) detenerVoz();
  });

  // Brain.
  cerebro.canvas = $<HTMLCanvasElement>("cerebro");
  new ResizeObserver(() => ajustarCerebro()).observe(cerebro.canvas);
  cerebro.canvas.addEventListener("pointermove", (e) => {
    const r = cerebro.canvas.getBoundingClientRect();
    cerebro.hover = nodoEn(e.clientX - r.left, e.clientY - r.top);
    cerebro.canvas.style.cursor = cerebro.hover ? "pointer" : "default";
  });
  cerebro.canvas.addEventListener("pointerleave", () => (cerebro.hover = null));
  cerebro.canvas.addEventListener("click", (e) => {
    const r = cerebro.canvas.getBoundingClientRect();
    const n = nodoEn(e.clientX - r.left, e.clientY - r.top);
    if (n) void abrirNota(n.ruta, n.vault);
  });
  void iniciarCerebro().catch((e: Error) => ($("cerebro-pie").textContent = e.message));

  // Composer.
  if (!estado.asistente) document.querySelectorAll<HTMLButtonElement>('#chips [data-accion="resumir"], #chips [data-accion="web"], #chips [data-accion="viaje"]').forEach((b) => (b.disabled = true));
  if (estado.soloLectura) document.querySelectorAll<HTMLButtonElement>('#chips [data-accion="tarea"], #chips [data-accion="idea"]').forEach((b) => (b.disabled = true));
  fijarModo(estado.asistente ? "preguntar" : "idea");
  const entrada = $<HTMLTextAreaElement>("entrada");
  entrada.addEventListener("input", ajustarEntrada);
  entrada.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      enviar();
    }
  });
  $("entrada-form").addEventListener("submit", (e) => {
    e.preventDefault();
    enviar();
  });
  $("microfono").addEventListener("click", dictar);
  document.querySelectorAll<HTMLButtonElement>("#chips button").forEach((b) =>
    b.addEventListener("click", async () => {
      const accion = b.dataset["accion"];
      if (accion === "resumir") {
        const nota = await elegirNota();
        if (nota) {
          fijarModo("preguntar");
          void preguntar(`Resume [[${nota.titulo}]] en pocas frases y dime cuál es el siguiente paso.`, false);
        }
      } else if (accion === "tarea") fijarModo(modo === "tarea" ? (estado.asistente ? "preguntar" : "idea") : "tarea");
      else if (accion === "idea") fijarModo(modo === "idea" ? (estado.asistente ? "preguntar" : "idea") : "idea");
      else if (accion === "web") {
        web = !(web && modo === "preguntar");
        fijarModo("preguntar");
      } else if (accion === "viaje") {
        web = true;
        fijarModo("preguntar");
        entrada.value = "Ayúdame a planear un viaje a ";
        ajustarEntrada();
      }
      entrada.focus();
      entrada.setSelectionRange(entrada.value.length, entrada.value.length);
    }),
  );

  // Search.
  const arriba = $<HTMLInputElement>("buscar-arriba");
  const abajo = $<HTMLInputElement>("buscar");
  arriba.addEventListener("input", () => {
    abajo.value = arriba.value;
    if (vista !== "busqueda") irA("busqueda");
    clearTimeout(temporizador);
    temporizador = window.setTimeout(() => void buscar(abajo.value).catch((e: Error) => avisar(e.message)), 180);
  });
  arriba.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      irA("busqueda");
      abajo.focus();
    }
  });
  abajo.addEventListener("input", () => {
    arriba.value = abajo.value;
    clearTimeout(temporizador);
    temporizador = window.setTimeout(() => void buscar(abajo.value).catch((e: Error) => avisar(e.message)), 180);
  });

  // Global clicks: notes, tasks, links.
  document.addEventListener("click", (e) => {
    const el = e.target as HTMLElement;
    const enlace = el.closest<HTMLElement>("a.nota, .fila-nota, .proyecto, .proyecto-mini, .ir-nota");
    if (enlace && !el.closest("#selector")) {
      e.preventDefault();
      if (enlace.classList.contains("roto")) return;
      void abrirNota(enlace.dataset["ref"] ?? "", enlace.dataset["vault"]);
    }
  });
  document.addEventListener("change", (e) => {
    const check = e.target as HTMLInputElement;
    if (!check.classList.contains("check") || check.closest("#nota-prosa")) return;
    const li = check.closest<HTMLElement>(".tarea");
    const t = li ? indiceTareas.get(li.dataset["id"] ?? "") : undefined;
    if (!t) return;
    void alternarTarea(t, check.checked, li).then((ok) => {
      if (ok && vista !== "inicio" && !(vista === "tareas" && estadoTareas === "hechas" && !check.checked)) setTimeout(() => void refrescarVista(), 700);
      else if (ok && vista === "inicio") setTimeout(() => void refrescarVista(), 700);
    });
  });
  document.querySelector<HTMLElement>("#panel-nota [data-cerrar]")!.addEventListener("click", () => {
    if (historialNotas.length > 1) {
      historialNotas.pop();
      const previa = historialNotas[historialNotas.length - 1]!;
      void abrirNota(previa.ref, previa.vault, false);
    } else cerrarNota();
  });
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      irA("busqueda");
      setTimeout(() => abajo.focus(), 20);
    } else if (e.key === "Escape") {
      if (!$("selector").hidden) return;
      if ($("panel-nota").classList.contains("abierto")) cerrarNota();
      else app.classList.remove("menu-abierto");
    } else if (e.key === "/" && document.activeElement === document.body) {
      e.preventDefault();
      irA("busqueda");
      abajo.focus();
    }
  });

  // Router.
  window.addEventListener("hashchange", () => {
    const v = location.hash.slice(1) as Vista;
    if (VISTAS.includes(v) && v !== vista) mostrar(v);
  });
  const inicial = location.hash.slice(1) as Vista;
  mostrar(VISTAS.includes(inicial) ? inicial : "inicio");
  void cargarResumen();
};

iniciar().catch((e: Error) => {
  document.body.innerHTML = `<p style="padding:2rem;font-family:system-ui;color:#ff8f8f">No pude iniciar Cerebro: ${escapar(e.message)}</p>`;
});
