// The 3D brain on the home screen: a WebGL point cloud you can turn and zoom.
// The shell (thousands of faint dots and their mesh) is only the shape; every bright dot is a note.
// Projects are the big ringed dots, each with its notes around it, and each vault has its own region.
import { FORMA_CEREBRO, FORMA_CENTRO, FORMA_MEDIO } from "./forma-cerebro";

export interface NotaGrafo {
  id: string;
  vault: string;
  ruta: string;
  titulo: string;
  carpeta?: string;
  /** Present on project notes: the project's display name. */
  proyecto?: string;
}

export interface Cerebro3D {
  cargar(notas: NotaGrafo[], enlaces: [string, string][], vaults: string[], color: (vault: string) => string): void;
  /** Light up notes (the assistant just read them). */
  encender(ids: string[]): void;
}

interface Nodo extends NotaGrafo {
  i: number;
  p: [number, number, number];
  n: [number, number, number];
  /** Radius in CSS px at zoom 1 of the whole sprite (core + halo). */
  tam: number;
  grado: number;
  brillo: number;
  vecinos: Nodo[];
  // Per-frame projection.
  sx: number;
  sy: number;
  cara: number;
  r: number;
  ancho?: number;
  texto?: string;
}

type V3 = [number, number, number];

/** The name of a folder cluster, drawn over it. */
interface Zona {
  texto: string;
  p: V3;
  n: V3;
  sx: number;
  sy: number;
  cara: number;
}

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const hex = (c: string): V3 => {
  const n = parseInt(c.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const norm = (x: number, y: number, z: number): V3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};

// ---------- shape ----------
interface Forma {
  n: number;
  pos: Float32Array;
  nor: Float32Array;
  luz: Float32Array;
  parte: Uint8Array;
}

const leerForma = (): Forma => {
  const bin = atob(FORMA_CEREBRO);
  const n = bin.length / 4;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const luz = new Float32Array(n);
  const parte = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const x = (bin.charCodeAt(i * 4) / 255) * 2 - 1;
    const y = (bin.charCodeAt(i * 4 + 1) / 255) * 2 - 1;
    const z = (bin.charCodeAt(i * 4 + 2) / 255) * 2 - 1;
    const b = bin.charCodeAt(i * 4 + 3);
    pos.set([x, y, z], i * 3);
    luz[i] = (b >> 2) / 63;
    parte[i] = b & 3;
    // Outward direction, from the ellipsoids the model was built with (model units).
    const mx = x * FORMA_MEDIO + FORMA_CENTRO[0];
    const my = y * FORMA_MEDIO + FORMA_CENTRO[1];
    const mz = z * FORMA_MEDIO + FORMA_CENTRO[2];
    let v: V3;
    if (parte[i] === 0) v = norm((mx - Math.sign(mx) * 0.29) / 0.096, (my - 0.03) / 0.61, (mz - 0.12) / 0.19);
    else if (parte[i] === 1) v = norm(mx / 0.16, (my - 0.5) / 0.06, (mz + 0.36) / 0.03);
    else v = norm(mx, my - (0.27 + 0.13 * ((-0.22 - mz) / 0.6)), 0);
    nor.set(v, i * 3);
  }
  return { n, pos, nor, luz, parte };
};

/** Pairs of shell points close enough to be joined by the faint mesh. */
const malla = (f: Forma): number[] => {
  const celda = 0.062;
  const rejilla = new Map<number, number[]>();
  const clave = (x: number, y: number, z: number) => (Math.floor(x / celda) + 64) * 16384 + (Math.floor(y / celda) + 64) * 128 + Math.floor(z / celda) + 64;
  for (let i = 0; i < f.n; i++) {
    const k = clave(f.pos[i * 3]!, f.pos[i * 3 + 1]!, f.pos[i * 3 + 2]!);
    const lista = rejilla.get(k);
    if (lista) lista.push(i);
    else rejilla.set(k, [i]);
  }
  const pares: number[] = [];
  for (let i = 0; i < f.n; i++) {
    const x = f.pos[i * 3]!;
    const y = f.pos[i * 3 + 1]!;
    const z = f.pos[i * 3 + 2]!;
    const cerca: [number, number][] = [];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const j of rejilla.get(clave(x + dx * celda, y + dy * celda, z + dz * celda)) ?? []) {
            if (j <= i || f.parte[j] !== f.parte[i]) continue;
            const d = (f.pos[j * 3]! - x) ** 2 + (f.pos[j * 3 + 1]! - y) ** 2 + (f.pos[j * 3 + 2]! - z) ** 2;
            if (d < celda * celda) cerca.push([d, j]);
          }
    cerca.sort((a, b) => a[0] - b[0]);
    for (const [, j] of cerca.slice(0, 3)) pares.push(i, j);
  }
  return pares;
};

// ---------- layout ----------
/** Farthest-point sampling: `cuantos` indices from `de`, spread as evenly as possible. */
const repartir = (de: number[], cuantos: number, pos: Float32Array): number[] => {
  if (cuantos >= de.length) return [...de];
  const dist = new Float32Array(de.length).fill(Infinity);
  const fuera: number[] = [];
  let actual = 0;
  for (let k = 0; k < cuantos; k++) {
    const a = de[actual]!;
    fuera.push(a);
    let mejor = 0;
    let lejos = -1;
    for (let i = 0; i < de.length; i++) {
      const b = de[i]!;
      const d = (pos[a * 3]! - pos[b * 3]!) ** 2 + (pos[a * 3 + 1]! - pos[b * 3 + 1]!) ** 2 + (pos[a * 3 + 2]! - pos[b * 3 + 2]!) ** 2;
      if (d < dist[i]!) dist[i] = d;
      if (dist[i]! > lejos) {
        lejos = dist[i]!;
        mejor = i;
      }
    }
    actual = mejor;
  }
  return fuera;
};

/**
 * Put every note on the cortex so that position means something:
 * each vault owns a region, each project is a cluster with its notes around it,
 * and notes that belong to no project are grouped by folder.
 */
const acomodar = (nodos: Nodo[], vaults: string[], f: Forma): Zona[] => {
  const zonas: Zona[] = [];
  const corteza: number[] = [];
  for (let i = 0; i < f.n; i++) if (f.parte[i] === 0) corteza.push(i);
  const orden = vaults.filter((v) => nodos.some((n) => n.vault === v));
  for (const n of nodos) if (!orden.includes(n.vault)) orden.push(n.vault);
  orden.forEach((vault, vi) => {
    const mias = nodos.filter((n) => n.vault === vault);
    if (!mias.length) return;
    // Region: the whole cortex, one hemisphere each, or wedges around the vertical axis.
    const region = corteza.filter((i) => {
      if (orden.length === 1) return true;
      const x = f.pos[i * 3]!;
      if (orden.length === 2) return vi === 0 ? x > 0 : x < 0;
      const ang = (Math.atan2(f.pos[i * 3 + 1]!, x) + Math.PI) / (Math.PI * 2);
      return Math.min(orden.length - 1, Math.floor(ang * orden.length)) === vi;
    });

    // Groups: a project and its notes, or a folder.
    const proyectos = mias.filter((n) => n.proyecto);
    const grupos = new Map<string, Nodo[]>();
    const meter = (k: string, n: Nodo) => {
      const g = grupos.get(k);
      if (g) g.push(n);
      else grupos.set(k, [n]);
    };
    for (const p of proyectos) meter(`p:${p.id}`, p);
    // Whole words only, so a project called "Tesis" does not claim "Síntesis".
    const palabras = (t: string) => ` ${fold(t).replace(/[^a-z0-9]+/g, " ").trim()} `;
    const titulos = proyectos
      .map((p) => [palabras(p.titulo), p] as const)
      .filter(([t]) => t.length >= 6)
      .sort((a, b) => b[0].length - a[0].length);
    for (const n of mias) {
      if (n.proyecto) continue;
      const cuenta = new Map<Nodo, number>();
      for (const v of n.vecinos) if (v.proyecto && v.vault === vault) cuenta.set(v, (cuenta.get(v) ?? 0) + 1);
      let dueno: Nodo | undefined;
      // A note linked to many projects is an index, not part of any of them.
      if (cuenta.size >= 1 && cuenta.size <= 3) dueno = [...cuenta].sort((a, b) => b[1] - a[1])[0]![0];
      if (!dueno) {
        const t = palabras(n.titulo);
        dueno = titulos.find(([pt]) => t.includes(pt))?.[1];
      }
      meter(dueno ? `p:${dueno.id}` : `c:${n.carpeta ?? ""}`, n);
    }
    const lista = [...grupos.values()].sort((a, b) => b.length - a.length);
    for (const g of lista) {
      const cabeza = g[0]!;
      if (cabeza.proyecto) cabeza.tam = 15 + Math.min(9, Math.log2(g.length) * 1.8);
      g.sort((a, b) => (a === cabeza ? -1 : b === cabeza ? 1 : b.grado - a.grado));
    }

    // Slots: more than notes, so clusters have air between them.
    const huecos = repartir(region, Math.max(lista.length, Math.min(region.length, Math.round(mias.length * 2.4) + 24)), f.pos);
    const anclas = repartir(huecos, Math.min(lista.length, huecos.length), f.pos);
    const libre = new Set(huecos);
    const colas = lista.map((_, gi) => {
      const a = anclas[gi % anclas.length]!;
      return huecos
        .map((h) => [(f.pos[a * 3]! - f.pos[h * 3]!) ** 2 + (f.pos[a * 3 + 1]! - f.pos[h * 3 + 1]!) ** 2 + (f.pos[a * 3 + 2]! - f.pos[h * 3 + 2]!) ** 2, h] as const)
        .sort((x, y) => x[0] - y[0])
        .map(([, h]) => h);
    });
    const cursor = lista.map(() => 0);
    const puesto = lista.map(() => 0);
    let faltan = mias.length;
    // Groups take turns claiming their nearest free slot, so each keeps a compact territory.
    while (faltan > 0) {
      for (let gi = 0; gi < lista.length; gi++) {
        const g = lista[gi]!;
        if (puesto[gi]! >= g.length) continue;
        const cola = colas[gi]!;
        while (cursor[gi]! < cola.length && !libre.has(cola[cursor[gi]!]!)) cursor[gi]!++;
        const nodo = g[puesto[gi]!]!;
        let h = cola[cursor[gi]!];
        let hondo = 0;
        if (h === undefined) {
          // More notes than slots: stack them just under the surface.
          h = cola[puesto[gi]! % cola.length]!;
          hondo = 0.06 + 0.05 * Math.floor(puesto[gi]! / cola.length);
        } else libre.delete(h);
        const alto = (nodo.proyecto ? 0.03 : 0.008) - hondo;
        nodo.n = [f.nor[h * 3]!, f.nor[h * 3 + 1]!, f.nor[h * 3 + 2]!];
        nodo.p = [f.pos[h * 3]! + nodo.n[0] * alto, f.pos[h * 3 + 1]! + nodo.n[1] * alto, f.pos[h * 3 + 2]! + nodo.n[2] * alto];
        puesto[gi]!++;
        faltan--;
      }
    }
    // Folder groups get their folder's name, so a cluster without a project still says what it is.
    for (const g of lista) {
      const cabeza = g[0]!;
      if (cabeza.proyecto || g.length < 5 || !cabeza.carpeta || cabeza.carpeta === ".") continue;
      const nombre = cabeza.carpeta.split("/").pop()!.replace(/^\d+\s*/, "");
      const c: V3 = [0, 0, 0];
      for (const n of g) for (let k = 0; k < 3; k++) c[k]! += n.p[k]! / g.length;
      // The centre of the cluster, pushed back out to the surface.
      const l = Math.hypot(...c) || 1;
      const r = Math.hypot(...cabeza.p);
      zonas.push({ texto: nombre.toUpperCase(), p: [(c[0] / l) * r, (c[1] / l) * r, (c[2] / l) * r], n: norm(c[0], c[1], c[2]), sx: 0, sy: 0, cara: 0 });
    }
  });
  return zonas;
};

// ---------- shaders ----------
const PROYECCION = `
uniform mat3 uR; uniform vec4 uVista; uniform float uD;
vec3 ver(vec3 p, out float k) { vec3 v = uR * p; k = uD / (uD - v.z); return v; }
vec4 clip(vec3 v, float k) { return vec4(v.xy * k * uVista.xy + uVista.zw, 0., 1.); }
float frente(vec3 n) { return (uR * n).z; }
vec3 tono(float y) { return mix(vec3(.42,.62,1.), vec3(.68,.54,1.), clamp(y * .5 + .5, 0., 1.)); }
`;
const LUZ = `
// Premultiplied light: adds to what is behind the canvas.
vec4 luz(vec3 c) { return vec4(c, max(c.r, max(c.g, c.b))); }
`;
const VS_PUNTOS = `
attribute vec3 aPos; attribute vec3 aNor; attribute float aLuz;
uniform float uPx, uT;
varying vec3 vCol;
${PROYECCION}
void main() {
  float k; vec3 v = ver(aPos, k); float f = frente(aNor);
  gl_Position = clip(v, k);
  float borde = 1. - abs(f); borde *= borde;
  float cara = f > 0. ? .55 + .75 * borde : .08 + .22 * borde;
  float chispa = .8 + .2 * sin(uT * 1.3 + dot(aPos, vec3(41., 57., 73.)));
  vCol = tono(aPos.y) * aLuz * cara * chispa;
  gl_PointSize = uPx * k * (.7 + .6 * aLuz);
}`;
const FS_PUNTOS = `
precision mediump float; varying vec3 vCol;
${LUZ}void main() {
  vec2 c = gl_PointCoord - .5;
  gl_FragColor = luz(vCol * smoothstep(1., .15, dot(c, c) * 4.));
}`;
const VS_LINEAS = `
attribute vec3 aPos; attribute vec3 aNor; attribute float aAlfa; attribute float aActivo;
varying vec3 vCol;
${PROYECCION}
void main() {
  float k; vec3 v = ver(aPos, k); float f = frente(aNor);
  gl_Position = clip(v, k);
  float cara = mix(.28, 1., smoothstep(-.25, .3, f));
  vCol = mix(tono(aPos.y) * aAlfa * cara, vec3(.92, .95, 1.), aActivo * .75) ;
}`;
const FS_LINEAS = `
precision mediump float; varying vec3 vCol;
${LUZ}void main() { gl_FragColor = luz(vCol); }`;
const VS_NOTAS = `
attribute vec3 aPos; attribute vec3 aNor; attribute vec2 aEsq; attribute float aTam; attribute vec3 aCol; attribute float aTipo; attribute float aBri;
uniform float uTam, uT; uniform vec2 uPixel;
varying vec2 vUv; varying vec3 vCol; varying float vA; varying float vBri; varying float vTipo;
${PROYECCION}
void main() {
  float k; vec3 v = ver(aPos, k);
  float cara = smoothstep(-.2, .25, frente(aNor));
  float pulso = 1. + .06 * sin(uT * 1.6 + dot(aPos, vec3(17., 29., 43.)));
  // A lit note shows even on the far side.
  cara = max(cara, aBri);
  float tam = aTam * uTam * k * (1. + aBri * .9) * mix(.6, 1., cara) * pulso;
  gl_Position = clip(v, k) + vec4(aEsq * tam * uPixel, 0., 0.);
  vUv = aEsq; vCol = aCol; vBri = aBri; vTipo = aTipo;
  vA = mix(.14, 1., cara);
}`;
const FS_NOTAS = `
precision mediump float;
varying vec2 vUv; varying vec3 vCol; varying float vA; varying float vBri; varying float vTipo;
${LUZ}void main() {
  float r = length(vUv);
  if (r > 1.) discard;
  float nucleo = smoothstep(.36, .24, r);
  float halo = exp(-r * r * 5.5) * (.3 + .25 * vTipo + vBri * 1.2) * (1. - r);
  float anillo = vTipo * smoothstep(.07, .01, abs(r - .6)) * .85;
  vec3 col = mix(vCol, vec3(1.), vBri * .7);
  vec3 rgb = col * (halo + anillo) + mix(col, vec3(1.), .22 + .4 * vTipo + .5 * vBri) * nucleo;
  gl_FragColor = luz(rgb * vA);
}`;

const D = 4.4; // camera distance, in brain radii
const YAW0 = -1.12;
const PITCH0 = 0.24;
const ZOOM_MAX = 6;

export const montarCerebro = (
  caja: HTMLElement,
  lienzo: HTMLCanvasElement,
  al: { abrir(n: NotaGrafo): void; quieto: boolean; desplazable?: HTMLElement | null; libre?: () => boolean },
): Cerebro3D | null => {
  const opciones: WebGLContextAttributes = { alpha: true, antialias: true, premultipliedAlpha: true };
  const gl = (lienzo.getContext("webgl", opciones) ?? lienzo.getContext("experimental-webgl", opciones)) as WebGLRenderingContext | null;
  if (!gl) return null;

  const rotulos = document.createElement("canvas");
  rotulos.className = "cerebro-rotulos";
  rotulos.setAttribute("aria-hidden", "true");
  lienzo.after(rotulos);
  const ctx = rotulos.getContext("2d")!;

  const controles = document.createElement("div");
  controles.className = "cerebro-controles";
  controles.innerHTML =
    '<button type="button" data-z="1" aria-label="Acercar" title="Acercar">+</button>' +
    '<button type="button" data-z="-1" aria-label="Alejar" title="Alejar">−</button>' +
    '<button type="button" data-z="0" aria-label="Volver a la vista inicial" title="Vista inicial">⟲</button>' +
    '<button type="button" data-z="2" aria-label="Ver en grande" title="Ver en grande (Esc para salir)">⤢</button>';
  caja.append(controles);

  const forma = leerForma();
  const paresMalla = malla(forma);
  let nodos: Nodo[] = [];
  let porId = new Map<string, Nodo>();
  let enlaces: [Nodo, Nodo][] = [];
  let proyectos: Nodo[] = [];
  let porTam: Nodo[] = [];
  let zonas: Zona[] = [];

  // Camera state.
  let yaw = YAW0;
  let pitch = PITCH0;
  let velYaw = 0;
  let velPitch = 0;
  let zoom = 1;
  let zoomMeta = 1;
  let panX = 0;
  let panY = 0;
  let ancla: { x: number; y: number } | null = null; // zoom towards this point (px from centre)
  let volviendo = false;
  let ancho = 1;
  let alto = 1;
  let dpr = 1;
  let escala = 1; // px per brain radius at zoom 1
  let hover: Nodo | null = null;
  let encima = false;
  let ultimoToque = 0;
  let ultimo = 0;
  let visible = true;
  let corriendo = false;
  const R = new Float32Array(9);

  // ---------- GL resources (rebuilt if the context is lost) ----------
  interface Programa {
    p: WebGLProgram;
    a: Record<string, number>;
    u: Record<string, WebGLUniformLocation | null>;
  }
  let pPuntos: Programa, pLineas: Programa, pNotas: Programa;
  let bForma: WebGLBuffer, bMalla: WebGLBuffer, bEnlaces: WebGLBuffer, bEnlacesAct: WebGLBuffer, bNotas: WebGLBuffer, bNotasBri: WebGLBuffer, bIndices: WebGLBuffer;
  let nMalla = 0;
  let datosEnlacesAct = new Float32Array(0);
  let datosNotasBri = new Float32Array(0);

  const programa = (vs: string, fs: string, attrs: string[], unis: string[]): Programa => {
    const sh = (tipo: number, src: string) => {
      const s = gl.createShader(tipo)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p) ?? "program");
    return {
      p,
      a: Object.fromEntries(attrs.map((n) => [n, gl.getAttribLocation(p, n)])),
      u: Object.fromEntries(unis.map((n) => [n, gl.getUniformLocation(p, n)])),
    };
  };

  const prepararGL = () => {
    const comunes = ["uR", "uVista", "uD"];
    pPuntos = programa(VS_PUNTOS, FS_PUNTOS, ["aPos", "aNor", "aLuz"], [...comunes, "uPx", "uT"]);
    pLineas = programa(VS_LINEAS, FS_LINEAS, ["aPos", "aNor", "aAlfa", "aActivo"], comunes);
    pNotas = programa(VS_NOTAS, FS_NOTAS, ["aPos", "aNor", "aEsq", "aTam", "aCol", "aTipo", "aBri"], [...comunes, "uTam", "uT", "uPixel"]);
    // Shell points: pos, normal, light.
    const a = new Float32Array(forma.n * 7);
    for (let i = 0; i < forma.n; i++) {
      a.set(forma.pos.subarray(i * 3, i * 3 + 3), i * 7);
      a.set(forma.nor.subarray(i * 3, i * 3 + 3), i * 7 + 3);
      a[i * 7 + 6] = forma.luz[i]!;
    }
    bForma = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, bForma);
    gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW);
    // Shell mesh: pos, normal, alpha.
    const m = new Float32Array(paresMalla.length * 7);
    paresMalla.forEach((i, k) => {
      m.set(forma.pos.subarray(i * 3, i * 3 + 3), k * 7);
      m.set(forma.nor.subarray(i * 3, i * 3 + 3), k * 7 + 3);
      m[k * 7 + 6] = 0.27 * forma.luz[i]!;
    });
    nMalla = paresMalla.length;
    bMalla = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, bMalla);
    gl.bufferData(gl.ARRAY_BUFFER, m, gl.STATIC_DRAW);
    bEnlaces = gl.createBuffer()!;
    bEnlacesAct = gl.createBuffer()!;
    bNotas = gl.createBuffer()!;
    bNotasBri = gl.createBuffer()!;
    bIndices = gl.createBuffer()!;
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    // Additive light over whatever is behind the canvas.
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.clearColor(0, 0, 0, 0);
    subirNotas();
  };

  let colorDe: (vault: string) => string = () => "#6f9bff";
  const subirNotas = () => {
    // Notes: 4 corners each → pos(3) nor(3) esq(2) tam(1) col(3) tipo(1).
    const a = new Float32Array(nodos.length * 4 * 13);
    const idx = new Uint16Array(nodos.length * 6);
    const esquinas = [-1, -1, 1, -1, 1, 1, -1, 1];
    nodos.forEach((n, i) => {
      const c = hex(colorDe(n.vault));
      for (let e = 0; e < 4; e++) {
        const o = (i * 4 + e) * 13;
        a.set(n.p, o);
        a.set(n.n, o + 3);
        a[o + 6] = esquinas[e * 2]!;
        a[o + 7] = esquinas[e * 2 + 1]!;
        a[o + 8] = n.tam;
        a.set(c, o + 9);
        a[o + 12] = n.proyecto ? 1 : 0;
      }
      idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, bNotas);
    gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bIndices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    datosNotasBri = new Float32Array(nodos.length * 4);
    // Links: pos, normal (outward at each end), alpha.
    const l = new Float32Array(enlaces.length * 2 * 7);
    enlaces.forEach(([x, y], i) => {
      const alfa = Math.max(0.035, Math.min(0.2, 0.5 / Math.sqrt(Math.max(x.grado, y.grado))));
      [x, y].forEach((n, e) => {
        const o = (i * 2 + e) * 7;
        l.set(n.p, o);
        l.set(n.n, o + 3);
        l[o + 6] = alfa;
      });
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, bEnlaces);
    gl.bufferData(gl.ARRAY_BUFFER, l, gl.STATIC_DRAW);
    datosEnlacesAct = new Float32Array(enlaces.length * 2);
  };

  // ---------- projection (same maths as the shaders) ----------
  const rotacion = () => {
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    // view = Rx(pitch) · B · Rz(yaw) · model, with B = (x, z, -y): model z is up and at yaw 0
    // the face looks at the camera. Row-major; uploaded transposed.
    R.set([cy, -sy, 0, sp * sy, sp * cy, cp, -cp * sy, -cp * cy, sp]);
  };
  const proyectar = (n: Nodo | Zona) => {
    const [x, y, z] = n.p;
    const vx = R[0]! * x + R[1]! * y + R[2]! * z;
    const vy = R[3]! * x + R[4]! * y + R[5]! * z;
    const vz = R[6]! * x + R[7]! * y + R[8]! * z;
    const k = D / (D - vz);
    n.sx = ancho / 2 + vx * k * escala * zoom + panX;
    n.sy = alto / 2 - vy * k * escala * zoom + panY;
    n.cara = R[6]! * n.n[0] + R[7]! * n.n[1] + R[8]! * n.n[2];
    if ("tam" in n) n.r = n.tam * tamZoom() * k * 0.34;
  };
  const tamZoom = () => Math.pow(zoom, 0.55) * Math.max(0.7, Math.min(1.25, escala / 190));

  const ajustar = () => {
    ancho = lienzo.clientWidth;
    alto = lienzo.clientHeight;
    dpr = Math.min(devicePixelRatio || 1, 2);
    for (const c of [lienzo, rotulos]) {
      c.width = Math.max(1, Math.round(ancho * dpr));
      c.height = Math.max(1, Math.round(alto * dpr));
    }
    // Room for the whole brain at any angle, with the near side enlarged by perspective.
    escala = Math.min(ancho / 2.5, alto / 1.95);
    arrancar();
  };

  const limitar = () => {
    const mx = escala * (zoom - 1) * 1.05;
    const my = escala * (zoom - 1) * 0.85;
    panX = Math.max(-mx, Math.min(mx, panX));
    panY = Math.max(-my, Math.min(my, panY));
  };

  // ---------- frame ----------
  const usar = (p: Programa) => {
    gl.useProgram(p.p);
    gl.uniformMatrix3fv(p.u["uR"]!, false, [R[0]!, R[3]!, R[6]!, R[1]!, R[4]!, R[7]!, R[2]!, R[5]!, R[8]!]);
    gl.uniform4f(p.u["uVista"]!, (escala * zoom * 2) / ancho, (escala * zoom * 2) / alto, (panX * 2) / ancho, (-panY * 2) / alto);
    gl.uniform1f(p.u["uD"]!, D);
  };
  const attr = (p: Programa, nombre: string, tam: number, paso: number, desde: number) => {
    const loc = p.a[nombre]!;
    if (loc < 0) return;
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, tam, gl.FLOAT, false, paso * 4, desde * 4);
  };

  const cuadro = (t: number) => {
    corriendo = false;
    if (!visible || document.hidden || !lienzo.isConnected || ancho < 2 || alto < 2 || gl.isContextLost()) return;
    const dt = ultimo ? Math.min(0.05, (t - ultimo) / 1000) : 0;
    ultimo = t;
    const tiempo = al.quieto ? 0 : t / 1000;

    // Motion: inertia after a drag, a slow turn when left alone, eased zoom.
    if (!arrastre) {
      yaw += velYaw * dt;
      pitch += velPitch * dt;
      const freno = Math.pow(0.04, dt);
      velYaw *= freno;
      velPitch *= freno;
      // It only drifts when left alone: never under the pointer, where it would move what you aim at.
      const quietoYa = t - ultimoToque > 5000 && !encima && zoomMeta < 1.25 && !volviendo;
      if (quietoYa && !al.quieto) yaw += 0.07 * dt;
    }
    if (volviendo) {
      const k = 1 - Math.pow(0.002, dt);
      yaw += (YAW0 - yaw) * k;
      pitch += (PITCH0 - pitch) * k;
      if (Math.abs(YAW0 - yaw) < 0.002 && Math.abs(zoom - 1) < 0.01) volviendo = false;
    }
    pitch = Math.max(-1.35, Math.min(1.35, pitch));
    if (Math.abs(zoomMeta - zoom) > 0.0005) {
      const antes = zoom;
      zoom += (zoomMeta - zoom) * (al.quieto ? 1 : 1 - Math.pow(0.0005, dt));
      if (ancla) {
        panX = ancla.x - ((ancla.x - panX) * zoom) / antes;
        panY = ancla.y - ((ancla.y - panY) * zoom) / antes;
      }
    } else zoom = zoomMeta;
    limitar();
    rotacion();

    gl.viewport(0, 0, lienzo.width, lienzo.height);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // Shell mesh.
    usar(pLineas);
    gl.bindBuffer(gl.ARRAY_BUFFER, bMalla);
    attr(pLineas, "aPos", 3, 7, 0);
    attr(pLineas, "aNor", 3, 7, 3);
    attr(pLineas, "aAlfa", 1, 7, 6);
    gl.disableVertexAttribArray(pLineas.a["aActivo"]!);
    gl.vertexAttrib1f(pLineas.a["aActivo"]!, 0);
    gl.drawArrays(gl.LINES, 0, nMalla);

    // Real links between notes; the ones of a lit or hovered note stand out.
    if (enlaces.length) {
      enlaces.forEach(([x, y], i) => {
        // Lit only when both ends are: the note and its neighbours, not every link of a neighbour.
        const bx = x === hover ? 1 : Math.max(x.brillo, hover && hover.vecinos.includes(x) ? 0.4 : 0);
        const by = y === hover ? 1 : Math.max(y.brillo, hover && hover.vecinos.includes(y) ? 0.4 : 0);
        const v = Math.min(1, Math.min(bx, by) * 2.4);
        datosEnlacesAct[i * 2] = v;
        datosEnlacesAct[i * 2 + 1] = v;
      });
      gl.bindBuffer(gl.ARRAY_BUFFER, bEnlaces);
      attr(pLineas, "aPos", 3, 7, 0);
      attr(pLineas, "aNor", 3, 7, 3);
      attr(pLineas, "aAlfa", 1, 7, 6);
      gl.bindBuffer(gl.ARRAY_BUFFER, bEnlacesAct);
      gl.bufferData(gl.ARRAY_BUFFER, datosEnlacesAct, gl.DYNAMIC_DRAW);
      attr(pLineas, "aActivo", 1, 1, 0);
      gl.drawArrays(gl.LINES, 0, enlaces.length * 2);
    }

    // Shell points.
    usar(pPuntos);
    gl.uniform1f(pPuntos.u["uPx"]!, 2.2 * dpr * Math.pow(zoom, 0.6) * Math.max(0.8, Math.min(1.3, escala / 200)));
    gl.uniform1f(pPuntos.u["uT"]!, tiempo);
    gl.bindBuffer(gl.ARRAY_BUFFER, bForma);
    attr(pPuntos, "aPos", 3, 7, 0);
    attr(pPuntos, "aNor", 3, 7, 3);
    attr(pPuntos, "aLuz", 1, 7, 6);
    gl.drawArrays(gl.POINTS, 0, forma.n);

    // Notes.
    if (nodos.length) {
      nodos.forEach((n, i) => {
        const b = Math.max(n.brillo, n === hover ? 0.8 : hover && hover.vecinos.includes(n) ? 0.3 : 0);
        datosNotasBri.fill(b, i * 4, i * 4 + 4);
        n.brillo = n.brillo < 0.02 ? 0 : n.brillo * Math.pow(0.78, dt);
        proyectar(n);
      });
      usar(pNotas);
      gl.uniform1f(pNotas.u["uTam"]!, tamZoom());
      gl.uniform1f(pNotas.u["uT"]!, tiempo);
      gl.uniform2f(pNotas.u["uPixel"]!, 2 / ancho, 2 / alto);
      gl.bindBuffer(gl.ARRAY_BUFFER, bNotas);
      attr(pNotas, "aPos", 3, 13, 0);
      attr(pNotas, "aNor", 3, 13, 3);
      attr(pNotas, "aEsq", 2, 13, 6);
      attr(pNotas, "aTam", 1, 13, 8);
      attr(pNotas, "aCol", 3, 13, 9);
      attr(pNotas, "aTipo", 1, 13, 12);
      gl.bindBuffer(gl.ARRAY_BUFFER, bNotasBri);
      gl.bufferData(gl.ARRAY_BUFFER, datosNotasBri, gl.DYNAMIC_DRAW);
      attr(pNotas, "aBri", 1, 1, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bIndices);
      gl.drawElements(gl.TRIANGLES, nodos.length * 6, gl.UNSIGNED_SHORT, 0);
      for (const p of [pNotas, pLineas, pPuntos]) for (const loc of Object.values(p.a)) if (loc >= 0) gl.disableVertexAttribArray(loc);
    }

    rotular();
    arrancar();
  };

  // ---------- labels ----------
  const rotular = () => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, ancho, alto);
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    const ocupadas: { x: number; y: number; w: number; h: number }[] = [];
    let cuenta = 0;
    const poner = (n: Nodo, clase: 0 | 1 | 2, alfa: number) => {
      if (cuenta >= 70 || alfa < 0.04) return;
      if (n.sx < -20 || n.sy < 4 || n.sx > ancho + 20 || n.sy > alto - 4) return;
      const fuente = clase === 2 ? "500 11px Inter, system-ui, sans-serif" : "600 12px Inter, system-ui, sans-serif";
      ctx.font = fuente;
      if (n.texto === undefined) {
        const t = n.proyecto ?? n.titulo;
        n.texto = t.length > 34 ? `${t.slice(0, 33)}…` : t;
      }
      const w = (clase === 2 ? (n.ancho ??= ctx.measureText(n.texto).width) : ctx.measureText(n.texto).width) + (clase === 0 ? 16 : 4);
      const sep = Math.max(5, n.r) + 5;
      let x = n.sx + sep;
      if (x + w > ancho - 6) x = n.sx - sep - w;
      const caja = { x, y: n.sy - 10, w, h: 20 };
      if (ocupadas.some((o) => caja.x < o.x + o.w && caja.x + caja.w > o.x && caja.y < o.y + o.h && caja.y + caja.h > o.y)) return;
      ocupadas.push(caja);
      cuenta++;
      ctx.globalAlpha = alfa;
      if (clase === 0) {
        ctx.fillStyle = "rgba(8,13,31,0.9)";
        ctx.strokeStyle = "rgba(111,155,255,0.4)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(caja.x, caja.y - 2, caja.w, 24, 7);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#eef1ff";
        ctx.fillText(n.texto, caja.x + 8, n.sy);
      } else {
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(6,10,24,0.85)";
        ctx.strokeText(n.texto, x + 2, n.sy);
        ctx.fillStyle = clase === 1 ? "#e9edff" : "#b9c3e6";
        ctx.fillText(n.texto, x + 2, n.sy);
      }
    };
    if (hover) poner(hover, 0, 1);
    for (const n of nodos) if (n.brillo > 0.5 && n !== hover) poner(n, 0, 1);
    // Projects are always named; the rest appear as you get closer.
    for (const n of proyectos) if (n !== hover) poner(n, 1, Math.min(1, Math.max(0, (n.cara - 0.12) * 5)));
    ctx.font = "600 10px Inter, system-ui, sans-serif";
    ctx.textAlign = "center";
    for (const z of zonas) {
      proyectar(z);
      const alfa = Math.min(1, Math.max(0, (z.cara - 0.25) * 3)) * 0.75;
      if (alfa < 0.04 || z.sx < 0 || z.sx > ancho || z.sy < 8 || z.sy > alto - 8) continue;
      const w = ctx.measureText(z.texto).width + 10;
      const caja = { x: z.sx - w / 2, y: z.sy - 9, w, h: 18 };
      if (ocupadas.some((o) => caja.x < o.x + o.w && caja.x + caja.w > o.x && caja.y < o.y + o.h && caja.y + caja.h > o.y)) continue;
      ocupadas.push(caja);
      ctx.globalAlpha = alfa;
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(6,10,24,0.85)";
      ctx.strokeText(z.texto, z.sx, z.sy);
      ctx.fillStyle = "#8fa2e6";
      ctx.fillText(z.texto, z.sx, z.sy);
    }
    ctx.textAlign = "left";
    if (zoom > 2) {
      const base = Math.min(1, (zoom - 2) / 0.9);
      for (const n of porTam) if (!n.proyecto && n !== hover && n.cara > 0.3) poner(n, 2, base * Math.min(1, (n.cara - 0.3) * 4));
    }
    ctx.globalAlpha = 1;
  };

  const arrancar = () => {
    if (corriendo) return;
    corriendo = true;
    requestAnimationFrame(cuadro);
  };

  // ---------- interaction ----------
  const nodoEn = (x: number, y: number): Nodo | null => {
    let mejor: Nodo | null = null;
    let distancia = Infinity;
    for (const n of nodos) {
      // Notes on the far side show through, but only near ones can be picked.
      if (n.cara < 0.05) continue;
      const alcance = Math.max(11, n.r + 5);
      const d = Math.hypot(n.sx - x, n.sy - y);
      if (d > alcance) continue;
      const peso = d / alcance - (n.proyecto ? 0.15 : 0);
      if (peso < distancia) {
        distancia = peso;
        mejor = n;
      }
    }
    return mejor;
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = lienzo.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const acercar = (factor: number, en?: { x: number; y: number }) => {
    zoomMeta = Math.max(1, Math.min(ZOOM_MAX, zoomMeta * factor));
    ancla = en ? { x: en.x - ancho / 2, y: en.y - alto / 2 } : { x: 0, y: 0 };
    volviendo = false;
    ultimoToque = performance.now();
    tacto();
    arrancar();
  };

  // On the home card a vertical swipe scrolls the page; zoomed in or full screen, every drag is the brain's.
  const tacto = () => {
    lienzo.style.touchAction = zoomMeta > 1.05 || caja.classList.contains("grande") ? "none" : "pan-y";
  };

  const dedos = new Map<number, { x: number; y: number }>();
  let arrastre: { x: number; y: number; movido: number; t: number } | null = null;
  let pellizco = 0;
  let ruedaPagina = -1000;

  lienzo.addEventListener("pointerdown", (e) => {
    dedos.set(e.pointerId, local(e));
    lienzo.setPointerCapture(e.pointerId);
    ultimoToque = performance.now();
    volviendo = false;
    if (dedos.size === 1) {
      arrastre = { ...local(e), movido: 0, t: performance.now() };
      velYaw = velPitch = 0;
    } else if (dedos.size === 2) {
      const [a, b] = [...dedos.values()];
      pellizco = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      if (arrastre) arrastre.movido = 99;
    }
  });
  lienzo.addEventListener("pointermove", (e) => {
    const p = local(e);
    if (!dedos.has(e.pointerId)) {
      if (e.pointerType === "mouse") {
        encima = true;
        hover = nodoEn(p.x, p.y);
        lienzo.style.cursor = hover ? "pointer" : "grab";
      }
      return;
    }
    dedos.set(e.pointerId, p);
    ultimoToque = performance.now();
    if (dedos.size === 2) {
      const [a, b] = [...dedos.values()];
      const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      if (pellizco > 0 && d > 0) {
        const f = d / pellizco;
        zoomMeta = Math.max(1, Math.min(ZOOM_MAX, zoomMeta * f));
        const antes = zoom;
        zoom = zoomMeta;
        const cx = (a!.x + b!.x) / 2 - ancho / 2;
        const cy = (a!.y + b!.y) / 2 - alto / 2;
        panX = cx - ((cx - panX) * zoom) / antes;
        panY = cy - ((cy - panY) * zoom) / antes;
        tacto();
      }
      pellizco = d;
      return;
    }
    if (!arrastre) return;
    const dx = p.x - arrastre.x;
    const dy = p.y - arrastre.y;
    arrastre.movido += Math.abs(dx) + Math.abs(dy);
    // Turn less per pixel the closer you are, so a surface point follows the finger.
    const paso = 1 / (escala * zoom);
    const ahora = performance.now();
    const dt = Math.max(1, ahora - arrastre.t) / 1000;
    yaw += dx * paso;
    pitch += dy * paso;
    velYaw = (dx * paso) / dt;
    velPitch = (dy * paso) / dt;
    arrastre = { x: p.x, y: p.y, movido: arrastre.movido, t: ahora };
    if (arrastre.movido > 5) {
      lienzo.style.cursor = "grabbing";
      hover = null;
    }
  });
  const soltar = (e: PointerEvent) => {
    const estaba = dedos.delete(e.pointerId);
    if (dedos.size < 2) pellizco = 0;
    if (!estaba || dedos.size > 0) return;
    const a = arrastre;
    arrastre = null;
    lienzo.style.cursor = "grab";
    if (!a) return;
    if (performance.now() - a.t > 120) velYaw = velPitch = 0;
    if (al.quieto) velYaw = velPitch = 0;
    velYaw = Math.max(-6, Math.min(6, velYaw));
    velPitch = Math.max(-6, Math.min(6, velPitch));
    // A tap (not the end of a drag) opens the note under it.
    if (e.type === "pointerup" && a.movido <= 5) {
      const p = local(e);
      const n = nodoEn(p.x, p.y);
      if (n) al.abrir(n);
    }
  };
  lienzo.addEventListener("pointerup", soltar);
  lienzo.addEventListener("pointercancel", soltar);
  lienzo.addEventListener("pointerenter", (e) => {
    if (e.pointerType === "mouse") encima = true;
  });
  lienzo.addEventListener("pointerleave", () => {
    encima = false;
    if (!dedos.size) hover = null;
  });
  lienzo.addEventListener("dblclick", (e) => {
    const p = local(e);
    if (!nodoEn(p.x, p.y)) acercar(1.9, p);
  });
  // The wheel zooms, except where that would trap the page: zoomed all the way out it scrolls
  // down as usual, and it scrolls back up while the page is scrolled. A pinch always zooms.
  lienzo.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey && !caja.classList.contains("grande")) {
        const pagina = zoomMeta <= 1.001 && (e.deltaY > 0 || (al.desplazable?.scrollTop ?? 0) > 0);
        // Once a scroll belongs to the page it stays there, so its momentum never turns into zoom.
        if (pagina || e.timeStamp - ruedaPagina < 300) {
          ruedaPagina = e.timeStamp;
          return;
        }
      }
      e.preventDefault();
      const paso = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      acercar(Math.exp(-paso * (e.ctrlKey ? 0.012 : 0.0022)), local(e));
    },
    { passive: false },
  );
  controles.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!b) return;
    const z = Number(b.dataset["z"]);
    if (z === 2) agrandar(!caja.classList.contains("grande"));
    else if (z === 0) {
      zoomMeta = 1;
      ancla = null;
      volviendo = true;
      velYaw = velPitch = 0;
      // Take the short way round.
      yaw = YAW0 + Math.atan2(Math.sin(yaw - YAW0), Math.cos(yaw - YAW0));
      tacto();
      ultimoToque = performance.now();
      arrancar();
    } else acercar(z > 0 ? 1.6 : 1 / 1.6);
  });

  const agrandar = (si: boolean) => {
    caja.classList.toggle("grande", si);
    ultimoToque = performance.now();
    tacto();
  };
  document.addEventListener("keydown", (e) => {
    // Esc closes what is on top first (a note, the search box), then the full-screen brain.
    if (e.key === "Escape" && caja.classList.contains("grande") && (al.libre?.() ?? true)) agrandar(false);
  });

  lienzo.addEventListener("webglcontextlost", (e) => e.preventDefault());
  lienzo.addEventListener("webglcontextrestored", () => {
    prepararGL();
    arrancar();
  });
  new ResizeObserver(ajustar).observe(lienzo);
  new IntersectionObserver((v) => {
    visible = v.some((x) => x.isIntersecting);
    if (visible) arrancar();
    else if (caja.classList.contains("grande")) agrandar(false);
  }).observe(lienzo);
  document.addEventListener("visibilitychange", () => {
    ultimo = 0;
    if (!document.hidden) arrancar();
  });
  tacto();
  lienzo.style.cursor = "grab";

  prepararGL();
  ajustar();

  return {
    cargar(notas, pares, vaults, color) {
      colorDe = color;
      nodos = notas.map((n, i) => ({ ...n, i, p: [0, 0, 0], n: [0, 0, 1], tam: 7, grado: 0, brillo: 0, vecinos: [], sx: 0, sy: 0, cara: 0, r: 0 }));
      porId = new Map(nodos.map((n) => [n.id, n]));
      enlaces = [];
      const vistos = new Set<string>();
      for (const [a, b] of pares) {
        const na = porId.get(a);
        const nb = porId.get(b);
        if (!na || !nb || na === nb) continue;
        const k = na.i < nb.i ? `${na.i}-${nb.i}` : `${nb.i}-${na.i}`;
        if (vistos.has(k)) continue;
        vistos.add(k);
        enlaces.push([na, nb]);
        na.grado++;
        nb.grado++;
        na.vecinos.push(nb);
        nb.vecinos.push(na);
      }
      for (const n of nodos) n.tam = 3.6 + Math.min(5.4, Math.log2(1 + n.grado) * 0.9);
      zonas = acomodar(nodos, vaults, forma);
      proyectos = nodos.filter((n) => n.proyecto).sort((a, b) => b.tam - a.tam);
      porTam = [...nodos].sort((a, b) => b.tam - a.tam);
      if (!gl.isContextLost()) subirNotas();
      arrancar();
    },
    encender(ids) {
      for (const id of ids) {
        const n = porId.get(id);
        if (!n) continue;
        n.brillo = 1;
        for (const v of n.vecinos) v.brillo = Math.max(v.brillo, 0.35);
      }
      arrancar();
    },
  };
};
