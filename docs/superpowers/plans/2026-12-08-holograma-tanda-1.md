# Holograma, tanda 1 — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Estilo holográfico general, Inicio (rejilla y aro HUD tras el cerebro, saludo descifrado, caja con borde de energía, tarjetas con foco) y menú lateral con indicador deslizante.

**Architecture:** Un módulo nuevo `src/app/cliente/efectos.ts` con los efectos portados de React Bits como funciones sin dependencias; `main.ts` los llama. Lo visual que no necesita JS va en `estilos.css` (sección `/* ---------- holograma ---------- */`).

**Tech Stack:** TypeScript sin frameworks, CSS, esbuild (`npm run build`).

**Spec:** `docs/superpowers/specs/2026-12-08-interfaz-holograma-design.md`

## Global Constraints

- Sin React, Preact, GSAP, Three ni OGL. Sin fondos WebGL nuevos.
- App ≤ ~215 KB (`APP_HTML` en `src/app/recursos.generated.ts`).
- `prefers-reduced-motion: reduce` → todo estático; los textos aparecen completos y los contadores en su valor final.
- Aviso de copyright de React Bits (MIT + Commons Clause, © David Haz) en la cabecera de `efectos.ts`.

## Review Focus

1. Lector de pantalla con el saludo descifrándose: debe oír "Hola, Ricardo." una sola vez, no basura → `aria-label` fijo en el elemento y caracteres aleatorios con `aria-hidden`.
2. Celular sin puntero: foco/brillo no debe quedarse pegado ni romper el desplazamiento → solo `pointermove` con `pointerType === "mouse"`.
3. Menú plegado y menú móvil: el indicador debe seguir la opción activa al plegar, al cambiar de vista y al cambiar el tamaño.
4. Contraste: el texto secundario sobre vidrio translúcido sigue legible (≥ 4.5:1 en texto normal).
5. Pantalla completa del cerebro (`.cerebro.grande`): la rejilla y el aro no tapan las etiquetas ni los controles.

---

### Task 1: Módulo de efectos

**Files:** Create `src/app/cliente/efectos.ts`. Test: `test/app.mjs`.

**Produces:**
- `descifrar(el: HTMLElement, texto: string, quieto: boolean): void` — Decrypted Text: revela de izquierda a derecha en ~700 ms con glifos aleatorios; al final agrega la clase `glitch` 450 ms.
- `contar(el: HTMLElement, hasta: number, quieto: boolean): void` — Count Up en ~900 ms con easing out.
- `activarFoco(raiz: Document | HTMLElement): void` — Spotlight Card: escribe `--mx`/`--my` en el elemento `[data-foco]` bajo el ratón.
- `indicadorMenu(menu: HTMLElement): () => void` — Line Sidebar: crea `.menu-luz` y devuelve una función que la mueve a `a[aria-current]`.

- [ ] Prueba en `test/app.mjs`: el HTML servido contiene `React Bits` y `David Haz` (aviso) y `APP_HTML` mide ≤ 215 000 bytes.
- [ ] Implementar, `npm run build`, `npm test` pasa.

### Task 2: CSS holograma + conexión en main.ts

**Files:** Modify `src/app/cliente/estilos.css`, `src/app/cliente/index.html`, `src/app/cliente/main.ts`.

- [ ] Variables `--cian`, vidrio (`backdrop-filter`), borde degradado cian→violeta en `.portada`, `.tarjeta`, `.entrada`; esquinas HUD en `.portada`; líneas de escaneo fijas en `body::after`.
- [ ] Rejilla con barrido y aro HUD como pseudo-elementos de `.cerebro` detrás del lienzo.
- [ ] `.entrada.pensando`: borde cónico giratorio (Electric Border); `.estado.brillo`: Shiny Text.
- [ ] `main.ts`: `descifrar` en el saludo, `contar` en vaults y cuentas del menú, `activarFoco(document)`, `indicadorMenu` en `mostrar()` y al plegar o redimensionar, clases `pensando`/`brillo` mientras `ocupado`.
- [ ] `npm run typecheck && npm run build && npm test` pasa.

### Task 3: Verificación visual

- [ ] `cerebro-real` en el navegador integrado: escritorio, menú plegado, celular (375 px), pantalla completa del cerebro, `prefers-reduced-motion`.
- [ ] Revisar los cinco puntos de Review Focus. Captura para Ricardo.
