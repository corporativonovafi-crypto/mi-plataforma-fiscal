/**
 * Escribe docs/MAPA_PRODUCTO.md a partir de src/domain/mapa.js.
 *
 *   node scripts/generar-mapa.js
 *
 * Se genera (no se escribe a mano) para que el documento, la pantalla
 * «Próximamente» y las rutas 501 no se contradigan.
 */

import fs from 'node:fs';
import path from 'node:path';
import { MODULOS } from '../src/domain/mapa.js';

const ETIQUETA = { hecho: '[YA] funcional', en_proceso: '[YA] en proceso', esqueleto: '[ESQ] esqueleto' };
const grupos = [];
for (const m of MODULOS) {
  let g = grupos.find((x) => x.g === m.grupo);
  if (!g) { g = { g: m.grupo, mods: [] }; grupos.push(g); }
  g.mods.push(m);
}

const cuenta = (estado) => MODULOS.filter((m) => m.estado === estado).length;

let md = `# Mapa de la herramienta

Generado con \`node scripts/generar-mapa.js\` desde \`src/domain/mapa.js\`. No editar a mano:
el mismo origen alimenta el menú, la pantalla de cada esqueleto y las rutas que responden 501.

Fecha de generación: ${new Date().toISOString().slice(0, 10)}

## Cómo leer el estado

| Marca | Significado |
|---|---|
| **[YA] funcional** | Funciona, guarda datos y tiene pruebas que lo demuestran. |
| **[YA] en proceso** | La pantalla existe y hace parte del trabajo; al final se dice qué falta. |
| **[ESQ] esqueleto** | Aparece en el menú con la etiqueta «Próximamente». La pantalla describe el alcance, **no** hay tablas ni botones que aparenten funcionar y las rutas del módulo responden **501**. |

Resumen: ${cuenta('hecho')} módulos funcionales · ${cuenta('en_proceso')} en proceso · ${cuenta('esqueleto')} esqueletos (${MODULOS.length} en total).

## Reglas generales que aplican a todo el mapa

1. **Valores oficiales en tablas configurables.** UMA, INPC, tasas de ISN por estado, umbrales de PLD,
   listas 69 y 69-B y salarios mínimos se cargan con fuente, fecha de publicación y vigencia. Nunca van
   escritos en el código. Si el valor falta, el cálculo se detiene y lo dice.
2. **Ningún portal se automatiza.** SAT, IMSS, IDSE, SIPARE, Infonavit, Fonacot, SPPLD y finanzas
   estatales se abren por enlace editable; lo que se registra aquí es el archivo y el acuse. Nada de
   evadir captcha.
3. **Secretos cifrados con \`APP_SECRET\`.** No se devuelven completos al navegador sin reautenticación,
   no se envían al modelo de IA y no salen en exportaciones ni respaldos en claro.
4. **Sólo datos ficticios** en código, pruebas y capturas. RFC \`XAXX010101000\`, empresas «FICTICIA».
5. **Nada se declara terminado sin prueba.** Lo que no está probado se reporta como no probado.

## Módulos por bloque

`;

for (const { g, mods } of grupos) {
  md += `### ${g}\n\n`;
  md += '| Módulo | Estado | Fase | Objetivo | Depende de |\n|---|---|---|---|---|\n';
  for (const m of mods) {
    md += `| ${m.nombre} | ${ETIQUETA[m.estado]} | ${m.fase} | ${m.objetivo.replace(/\|/g, '\\|')} | ${(m.depende || []).join(', ') || '—'} |\n`;
  }
  md += '\n';
}

md += `## Detalle

`;

for (const { g, mods } of grupos) {
  md += `### ${g}\n\n`;
  for (const m of mods) {
    md += `#### ${m.nombre} — ${ETIQUETA[m.estado]} (fase ${m.fase})\n\n`;
    md += `- **Objetivo:** ${m.objetivo}\n`;
    md += `- **Datos que usa:** ${m.datos}\n`;
    md += `- **De qué depende:** ${(m.depende || []).join(', ') || 'nada'}\n`;
    if (m.estado === 'esqueleto' && m.prefijo) md += `- **Rutas:** \`${m.prefijo}\` responden 501\n`;
    if (m.falta) md += `- **Falta:** ${m.falta}\n`;
    md += `- **Pantallas:** ${(m.pantallas || []).join(' · ') || 'por definir'}\n\n`;
  }
}

md += `## Orden de trabajo comprometido

1. Correcciones A–D (reversión de pólizas, ciclo del cierre, carga de leyes por artículo, pantallas de IA).
2. Mapa y esqueletos (este documento, menú completo con «Próximamente», rutas 501).
3. Conciliación bancaria (E2) · Contabilizador y saldos acumulados · IVA en flujo de efectivo.
4. Cumplimiento E1 a, b y c; después d y f.
5. Depreciación, pérdidas y contabilidad electrónica; después E3 b a g.
6. Actividades vulnerables (E4 PLD).

## Lo que este mapa no promete

Los módulos marcados [ESQ] no tienen tablas, ni rutas funcionales, ni cálculos. Si alguno necesita un
modelo de datos —Nómina, por ejemplo— se documenta aquí, pero no se crea todavía: una tabla vacía se
confunde con una función a medio hacer.
`;

const destino = path.join(process.cwd(), 'docs', 'MAPA_PRODUCTO.md');
fs.mkdirSync(path.dirname(destino), { recursive: true });
fs.writeFileSync(destino, md, 'utf8');
console.log(`docs/MAPA_PRODUCTO.md escrito: ${MODULOS.length} módulos (${cuenta('hecho')} funcionales, ${cuenta('en_proceso')} en proceso, ${cuenta('esqueleto')} esqueletos)`);
