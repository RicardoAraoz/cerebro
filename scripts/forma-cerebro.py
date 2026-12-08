# Modela el cerebro 3D de la app y lo exporta como nube de puntos.
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P scripts/forma-cerebro.py
#
# Escribe src/app/cliente/forma-cerebro.ts (se versiona; `npm run build` NO corre este script,
# así que no hace falta Blender para compilar) y, con --vista <carpeta>, tres PNG para revisar.
#
# Ejes: x izquierda-derecha, y de la frente (-) a la nuca (+), z hacia arriba.
import base64
import math
import os
import random
import sys

import bpy
from mathutils import Vector, noise

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SALIDA = os.path.join(RAIZ, "src", "app", "cliente", "forma-cerebro.ts")
args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
VISTA = args[args.index("--vista") + 1] if "--vista" in args else None

random.seed(7)
noise.seed_set(7)

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)


def campo(elementos, p):
    """Campo tipo metabola: los elipsoides se funden en una superficie lisa donde vale 1."""
    total = 0.0
    for (cx, cy, cz), (sx, sy, sz) in elementos:
        q = ((p.x - cx) / sx) ** 2 + ((p.y - cy) / sy) ** 2 + ((p.z - cz) / sz) ** 2
        total += math.exp(-3.2 * (q - 1.0))
    return total


def superficie(elementos, origen, rayos):
    """Lanza rayos desde `origen` y devuelve el punto donde cada uno sale de la superficie."""
    fuera = []
    for _ in range(rayos):
        while True:
            d = Vector((random.uniform(-1, 1), random.uniform(-1, 1), random.uniform(-1, 1)))
            if 0.05 < d.length_squared <= 1:
                break
        d.normalize()
        lejos, cerca = 2.0, 0.0
        for _ in range(26):
            medio = (lejos + cerca) / 2
            if campo(elementos, origen + d * medio) >= 1.0:
                cerca = medio
            else:
                lejos = medio
        p = origen + d * cerca
        e = 0.004
        g = Vector((
            campo(elementos, p + Vector((e, 0, 0))) - campo(elementos, p - Vector((e, 0, 0))),
            campo(elementos, p + Vector((0, e, 0))) - campo(elementos, p - Vector((0, e, 0))),
            campo(elementos, p + Vector((0, 0, e))) - campo(elementos, p - Vector((0, 0, e))),
        ))
        fuera.append((p, -g.normalized() if g.length_squared else d))
    return fuera


# Un hemisferio (el derecho): cuerpo, lóbulo frontal, occipital y temporal.
HEMISFERIO = [
    ((0.29, 0.03, 0.17), (0.31, 0.78, 0.44)),
    ((0.26, -0.47, 0.10), (0.27, 0.36, 0.38)),
    ((0.25, 0.50, 0.13), (0.26, 0.34, 0.36)),
    ((0.40, -0.15, -0.24), (0.19, 0.43, 0.17)),
]
ESPEJO = [((-c[0], c[1], c[2]), s) for c, s in HEMISFERIO]
CEREBELO = [
    ((0.21, 0.50, -0.35), (0.25, 0.23, 0.165)),
    ((-0.21, 0.50, -0.35), (0.25, 0.23, 0.165)),
    ((0.0, 0.47, -0.33), (0.14, 0.2, 0.15)),
]


def suave(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def pliegue(p):
    """0 en el fondo de un surco, 1 en la cresta de una circunvolución."""
    d = noise.noise_vector(p * 2.1) * 0.2
    n = noise.noise(Vector((p.x * 5.6, p.y * 4.4, p.z * 5.6)) + d * 5.0)
    return suave(0.05, 0.2, abs(n))


candidatos = []  # (posición, luz, parte)  parte: 0 corteza, 1 cerebelo, 2 tallo

for co, nor in superficie(HEMISFERIO, Vector((0.3, 0.0, 0.06)), 42000):
    # Sin cara interna: deja la fisura entre los dos hemisferios.
    if co.x < 0.03:
        continue
    luz = pliegue(co)
    co = co - nor * (1 - luz) * 0.03
    # La fisura lateral (de Silvio) separa el lóbulo temporal.
    if -0.6 < co.y < 0.22 and co.x > 0.3:
        luz *= suave(0.012, 0.045, abs(co.z - (-0.075 + 0.17 * (co.y + 0.1))))
    for lado in (1, -1):
        candidatos.append((Vector((co.x * lado, co.y, co.z)), luz, 0))

for co, nor in superficie(CEREBELO, Vector((0.0, 0.5, -0.36)), 16000):
    if campo(HEMISFERIO, co) > 0.9 or campo(ESPEJO, co) > 0.9:
        continue  # la parte tapada por la corteza
    # Láminas finas horizontales, como las del cerebelo real.
    luz = suave(0.2, 0.6, abs(math.sin((co.z + 0.3 * (co.y - 0.5)) * 62)))
    candidatos.append((co, luz * 0.85, 1))

for _ in range(5000):
    t = random.random()
    ang = random.uniform(0, math.tau)
    r = 0.105 - 0.035 * t
    co = Vector((math.cos(ang) * r, 0.27 + 0.13 * t + math.sin(ang) * r, -0.22 - 0.6 * t))
    if campo(HEMISFERIO, co) > 0.9 or campo(ESPEJO, co) > 0.9 or campo(CEREBELO, co) > 0.9:
        continue
    candidatos.append((co, 0.55 + 0.25 * abs(math.sin(ang * 3 + t * 9)), 2))


def adelgazar(puntos, radio, cuantos):
    """Muestreo parejo: prefiere las crestas y nunca deja dos puntos a menos de `radio`."""
    orden = sorted(puntos, key=lambda c: -(c[1] ** 1.5) * random.random())
    celdas = {}
    fuera = []
    for co, luz, parte in orden:
        if luz < 0.5:
            continue
        k = (int(co.x // radio), int(co.y // radio), int(co.z // radio))
        libre = True
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for dz in (-1, 0, 1):
                    for q in celdas.get((k[0] + dx, k[1] + dy, k[2] + dz), ()):
                        if (q - co).length_squared < radio * radio:
                            libre = False
        if not libre:
            continue
        celdas.setdefault(k, []).append(co)
        fuera.append((co, luz, parte))
        if len(fuera) >= cuantos:
            break
    return fuera


puntos = (
    adelgazar([c for c in candidatos if c[2] == 0], 0.0285, 4200)
    + adelgazar([c for c in candidatos if c[2] == 1], 0.026, 520)
    + adelgazar([c for c in candidatos if c[2] == 2], 0.034, 160)
)

# Centrar y normalizar: el cerebro queda dentro de una esfera de radio 1.
mins = [min(p[0][i] for p in puntos) for i in range(3)]
maxs = [max(p[0][i] for p in puntos) for i in range(3)]
centro = Vector(((mins[0] + maxs[0]) / 2, (mins[1] + maxs[1]) / 2, (mins[2] + maxs[2]) / 2))
centro.x = 0.0
medio = max(max(maxs[i] - centro[i], centro[i] - mins[i]) for i in range(3))
datos = bytearray()
for co, luz, parte in puntos:
    for i in range(3):
        datos.append(max(0, min(255, round(((co[i] - centro[i]) / medio * 0.5 + 0.5) * 255))))
    # 6 bits de luz y 2 de parte.
    datos.append((max(0, min(63, round(luz * 63))) << 2) | parte)

with open(SALIDA, "w", encoding="utf8") as f:
    f.write("// Generado por scripts/forma-cerebro.py con Blender. No editar a mano.\n")
    f.write("// Por punto, 4 bytes: x, y, z (0-255 → -1..1) y luz (6 bits) + parte (2 bits: 0 corteza, 1 cerebelo, 2 tallo).\n")
    f.write("// Ejes: x izquierda-derecha, y de la frente (-) a la nuca (+), z hacia arriba.\n")
    f.write("// Para volver a las unidades del modelo: p * FORMA_MEDIO + FORMA_CENTRO.\n")
    f.write(f"export const FORMA_CENTRO = [{centro.x:.4f}, {centro.y:.4f}, {centro.z:.4f}] as const;\n")
    f.write(f"export const FORMA_MEDIO = {medio:.4f};\n")
    f.write(f'export const FORMA_CEREBRO = "{base64.b64encode(bytes(datos)).decode()}";\n')
print(f"forma-cerebro.ts: {len(puntos)} puntos, {len(datos)} bytes")

if VISTA:
    os.makedirs(VISTA, exist_ok=True)
    T = 520
    for nombre, (a, b, sa, sb) in {"lado": (1, 2, 1, 1), "arriba": (0, 1, 1, -1), "frente": (0, 2, 1, 1)}.items():
        pix = [0.02, 0.03, 0.08, 1.0] * (T * T)
        oculto = {"lado": lambda c: c.x < 0, "arriba": lambda c: c.z < centro.z, "frente": lambda c: c.y > 0}[nombre]
        for co, luz, parte in puntos:
            if oculto(co):
                continue
            u = int(((co[a] - centro[a]) / medio * sa * 0.46 + 0.5) * T)
            v = int(((co[b] - centro[b]) / medio * sb * 0.46 + 0.5) * T)
            for du in (0, 1):
                for dv in (0, 1):
                    if 0 <= u + du < T and 0 <= v + dv < T:
                        i = ((v + dv) * T + u + du) * 4
                        pix[i] = min(1, pix[i] + 0.35 * luz)
                        pix[i + 1] = min(1, pix[i + 1] + 0.45 * luz)
                        pix[i + 2] = min(1, pix[i + 2] + 0.8 * luz)
        img = bpy.data.images.new(nombre, T, T)
        img.pixels = pix
        img.filepath_raw = os.path.join(VISTA, f"{nombre}.png")
        img.file_format = "PNG"
        img.save()
