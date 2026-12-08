/*
 * Efectos de interfaz portados a TypeScript sin dependencias desde React Bits
 * (Decrypted Text, Glitch Text, Count Up, Spotlight Card, Line Sidebar, Holo Card, Swipe Toast).
 * https://reactbits.dev
 *
 * React Bits — MIT + Commons Clause License Condition v1.0
 * Copyright (c) 2026 David Haz
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 */

const GLIFOS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<>/\\[]{}=+*#%";
const azar = () => GLIFOS[Math.floor(Math.random() * GLIFOS.length)]!;

/** Decrypted Text + Glitch: reveals `texto` left to right over glyph noise, then a short glitch. */
export const descifrar = (el: HTMLElement, texto: string, quieto: boolean) => {
  if (quieto) {
    el.textContent = texto;
    return;
  }
  // Screen readers get the real text once; the noise and the glitch copies stay hidden.
  const leible = document.createElement("span");
  leible.className = "sr";
  leible.textContent = texto;
  const visible = document.createElement("span");
  visible.className = "descifrado";
  visible.setAttribute("aria-hidden", "true");
  visible.dataset["texto"] = texto;
  el.replaceChildren(leible, visible);
  const inicio = performance.now();
  const duracion = 700;
  const paso = (ahora: number) => {
    const hechas = Math.floor(Math.min(1, (ahora - inicio) / duracion) * texto.length);
    let s = texto.slice(0, hechas);
    for (let i = hechas; i < texto.length; i++) s += texto[i] === " " ? " " : azar();
    visible.textContent = s;
    if (hechas < texto.length) requestAnimationFrame(paso);
    else {
      visible.classList.add("glitch");
      setTimeout(() => visible.classList.remove("glitch"), 450);
    }
  };
  requestAnimationFrame(paso);
};

/** Count Up: animates the number in `el` from 0 to `hasta`. */
export const contar = (el: HTMLElement, hasta: number, quieto: boolean) => {
  const final = hasta.toLocaleString("es-MX");
  if (quieto || hasta <= 0) {
    el.textContent = hasta > 0 ? final : el.textContent;
    return;
  }
  const inicio = performance.now();
  const duracion = 900;
  const paso = (ahora: number) => {
    const t = Math.min(1, (ahora - inicio) / duracion);
    const suave = 1 - Math.pow(1 - t, 3);
    el.textContent = t < 1 ? Math.round(hasta * suave).toLocaleString("es-MX") : final;
    if (t < 1) requestAnimationFrame(paso);
  };
  requestAnimationFrame(paso);
};

/** Spotlight Card: writes the mouse position into --mx/--my on the [data-foco] element under it. */
export const activarFoco = (raiz: Document | HTMLElement) => {
  raiz.addEventListener("pointermove", (e) => {
    const ev = e as PointerEvent;
    if (ev.pointerType !== "mouse") return;
    const caja = (ev.target as HTMLElement).closest<HTMLElement>("[data-foco]");
    if (!caja) return;
    const r = caja.getBoundingClientRect();
    caja.style.setProperty("--mx", `${ev.clientX - r.left}px`);
    caja.style.setProperty("--my", `${ev.clientY - r.top}px`);
  });
};

/** Line Sidebar: a glowing bar that slides to the menu's current link. Returns the function that moves it. */
export const indicadorMenu = (menu: HTMLElement) => {
  const luz = document.createElement("span");
  luz.className = "menu-luz";
  luz.setAttribute("aria-hidden", "true");
  menu.prepend(luz);
  const mover = () => {
    const actual = menu.querySelector<HTMLElement>("a[aria-current]");
    if (!actual) {
      luz.style.opacity = "0";
      return;
    }
    luz.style.opacity = "1";
    luz.style.transform = `translateY(${actual.offsetTop}px)`;
    luz.style.height = `${actual.offsetHeight}px`;
  };
  new ResizeObserver(mover).observe(menu);
  return mover;
};

/** Holo Card: tilts the [data-holo] card under the mouse and moves its iridescent sheen. */
export const activarHolo = (raiz: Document | HTMLElement) => {
  raiz.addEventListener("pointermove", (e) => {
    const ev = e as PointerEvent;
    if (ev.pointerType !== "mouse") return;
    const carta = (ev.target as HTMLElement).closest<HTMLElement>("[data-holo]");
    if (!carta) return;
    const r = carta.getBoundingClientRect();
    const x = (ev.clientX - r.left) / r.width;
    const y = (ev.clientY - r.top) / r.height;
    carta.style.setProperty("--ry", `${((x - 0.5) * 10).toFixed(2)}deg`);
    carta.style.setProperty("--rx", `${((0.5 - y) * 8).toFixed(2)}deg`);
    carta.style.setProperty("--px", `${(x * 100).toFixed(1)}%`);
    carta.style.setProperty("--py", `${(y * 100).toFixed(1)}%`);
  });
  raiz.addEventListener("pointerout", (e) => {
    const ev = e as PointerEvent;
    const carta = (ev.target as HTMLElement).closest<HTMLElement>("[data-holo]");
    if (!carta || carta.contains(ev.relatedTarget as Node | null)) return;
    for (const v of ["--rx", "--ry", "--px", "--py"]) carta.style.removeProperty(v);
  });
};

/** Swipe Toast: drag `el` sideways past 80 px to dismiss it. */
export const deslizable = (el: HTMLElement, cerrar: () => void) => {
  let inicio: number | null = null;
  el.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest("button")) return;
    inicio = e.clientX;
    el.setPointerCapture(e.pointerId);
    el.classList.add("arrastrando");
  });
  el.addEventListener("pointermove", (e) => {
    if (inicio === null) return;
    const dx = e.clientX - inicio;
    el.style.setProperty("--dx", `${dx}px`);
    el.style.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / 220));
  });
  const soltar = (e: PointerEvent) => {
    if (inicio === null) return;
    const dx = e.clientX - inicio;
    inicio = null;
    el.classList.remove("arrastrando");
    if (Math.abs(dx) > 80) cerrar();
    else {
      el.style.removeProperty("--dx");
      el.style.opacity = "";
    }
  };
  el.addEventListener("pointerup", soltar);
  el.addEventListener("pointercancel", soltar);
};
