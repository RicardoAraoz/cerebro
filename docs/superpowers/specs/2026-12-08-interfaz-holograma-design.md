# Interfaz tipo holograma para la app web de Cerebro

Fecha: 2026-12-08 · Aprobado por Ricardo en chat.

## Intención

Que toda la app (no solo Inicio) se vea al nivel del cerebro 3D: estética de holograma tipo Jarvis, con componentes inspirados en React Bits (reactbits.dev) puestos donde aportan.

## Metas

- Estilo general holográfico: vidrio translúcido, bordes cian/violeta, líneas de escaneo tenues.
- Componentes por lugar: Decrypted/Glitch Text (saludo), Electric Border + Shiny Text (caja de pregunta mientras piensa), Holo Card (Proyectos), Spotlight Card + Glare Hover (tablero), Count Up (contadores), Spring Check + Animated List (tareas), Swipe Toast (avisos), Voice Pill (dictado), Line Sidebar (menú), rejilla con escaneo y aro HUD detrás del cerebro.

## No metas / anti-metas

- Nada de React, Preact ni librerías de animación (GSAP, Three, OGL).
- Ningún fondo WebGL adicional: el cerebro ya usa la GPU; en el celular se trabaría.
- No sacrificar legibilidad: el texto mantiene contraste suficiente.

## Restricciones

- Cliente en TypeScript sin frameworks, empaquetado en `dist/cerebro.mjs`. Presupuesto: app ≤ ~215 KB (hoy 194 KB).
- `prefers-reduced-motion`: todo estático.
- Licencia React Bits (MIT + Commons Clause): conservar el aviso de copyright en el código portado.

## Enfoques considerados

1. **Portar a mano a TypeScript + CSS (elegido).** Mantiene el archivo único y el peso bajo.
2. Meter React/Preact como isla: 3–4× más peso, rompe la filosofía sin dependencias.
3. Solo CSS: pierde inclinación con el puntero, conteos y descifrado.

## Entrega

En dos tandas, revisadas por Ricardo:

1. Estilo general, Inicio y menú lateral.
2. Proyectos, Tareas, avisos y dictado.

## Decisiones del constructor

Paleta exacta, tiempos de animación y la implementación concreta de cada efecto.
