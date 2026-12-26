# Catálogo de códigos agrupadores del SAT

## Qué es y qué no es

El **código agrupador** (Anexo 24) es el catálogo oficial del SAT que clasifica cada cuenta contable. Es **global**: lo comparten todas las empresas y no se edita libremente. El **catálogo de cuentas** de cada empresa es distinto: lo define el contribuyente y sólo se liga al agrupador.

La plataforma **incluye el Anexo 24 completo** en `src/db/sat/codigo_agrupador_SAT_Anexo24_RMF2026.csv` (1,080 códigos) y lo carga sola en la migración cuando la tabla sólo tiene la semilla de grupos.

| Dato | Valor |
|---|---|
| Fuente | Anexo 24 de la Resolución Miscelánea Fiscal 2026, publicado en el DOF el 13/01/2026 (información pública del SAT) |
| Archivo | `src/db/sat/codigo_agrupador_SAT_Anexo24_RMF2026.csv` |
| Contenido | 1,080 códigos: 13 de nivel 1, 139 de nivel 2 y 928 de nivel 3 |
| Cuándo se carga | `npm run migrate`, el arranque del servidor y la creación del catálogo base, si no hay códigos importados |
| Si ya hay códigos suyos | No se sobrescriben: la carga se omite cuando existe al menos un registro con `source = 'importado'` |

## Formato exacto del archivo

CSV (UTF-8, separador coma o punto y coma) o XLSX. Primera fila: encabezados. Cuatro columnas:

| Columna | Obligatoria | Tipo | Ejemplo | Regla |
|---|---|---|---|---|
| `codigo` | Sí | texto | `102` | Clave del agrupador tal como la publica el SAT. Se conserva como texto para no perder ceros |
| `descripcion` | Sí | texto | `Bancos` | Nombre oficial del agrupador |
| `nivel` | No | entero | `2` | 1 = grupo, 2 = subgrupo, 3 = subcuenta. Si falta se deduce por la longitud del código |
| `codigo_padre` | No | texto | `100` | Código del agrupador del que depende. Vacío en los de primer nivel |

### Ejemplo (datos de referencia, no oficiales)

```csv
codigo,descripcion,nivel,codigo_padre
100,Activo,1,
102,Bancos,2,100
201,Proveedores,2,200
```

> Los tres renglones anteriores sólo ilustran el **formato**. No los use como catálogo oficial: cargue el archivo del Anexo 24 vigente.

## Cómo se carga

```bash
curl -X POST https://<su-dominio>/api/sat-groups/import \
  -H "X-CSRF-Token: <token>" \
  -b cookies.txt \
  -F "files=@anexo24.csv"
```

Requiere sesión de **superadministrador**. La respuesta informa cuántos códigos se importaron.

En la interfaz: *Catálogos → Código agrupador SAT → Importar*.

## Reglas de validación

- `codigo` y `descripcion` vacíos: la fila se omite y se reporta.
- Código repetido: se **actualiza** la descripción y el padre (idempotente).
- `codigo_padre` inexistente: se acepta la fila, pero el agrupador queda sin padre; la pantalla lo marca.
- Todo lo importado se marca con `source = 'importado'` y `is_verified = 1`, distinto de la semilla inicial.

## Qué pasa después

Toda cuenta de último nivel con movimientos debe tener agrupador para generar contabilidad electrónica. El validador de la balanza y del catálogo lo exige antes de permitir la descarga del XML.
