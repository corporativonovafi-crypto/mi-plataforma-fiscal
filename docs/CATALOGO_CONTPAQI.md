# Importar catálogo de cuentas (CONTPAQi / Excel)

## Para qué sirve

Al crear la empresa se elige el catálogo inicial: **base estándar**, **vacío** o **importar**. Esta página define el formato exacto del archivo para la tercera opción, que sirve tanto para un catálogo exportado de CONTPAQi como para una hoja de Excel armada a mano.

El importador **no adivina**: si un código no respeta la máscara de la empresa o la cuenta superior no existe, la fila se reporta y no se escribe nada por ella.

## Dónde se carga

- Interfaz: **Catálogos → Catálogo de cuentas → Importar CSV/XLSX**.
- API: `POST /api/c/:cid/accounts/import` con `multipart/form-data` y el campo `files`.

```bash
curl -X POST https://<su-dominio>/api/c/1/accounts/import \
  -H "X-CSRF-Token: <token>" -b cookies.txt \
  -F "files=@catalogo.csv"
```

La respuesta trae `{ created, updated, errors }`. `errors` es una lista de texto con el motivo por fila.

## Formato del archivo

CSV en UTF-8 (separador coma o punto y coma) o XLSX (se lee la **primera hoja**). La primera fila son encabezados; el orden de las columnas es libre, porque cada columna se localiza por su nombre.

| Columna | Alias aceptados | Obligatoria | Ejemplo | Regla |
|---|---|---|---|---|
| Código de cuenta | `codigo` | Sí | `1100001001` | Debe respetar la máscara de la empresa. Se conserva como texto |
| Descripción | `descripcion`, `nombre` | No | `BANCOS MONEDA NACIONAL` | Si falta, se usa el código |
| Cuenta superior | `cuenta_superior`, `superior` | No | `1100001` | Si viene vacía se deduce del prefijo del código; si viene y no existe, la fila se difiere |
| Naturaleza | `naturaleza` | No | `D` | `D` deudora, `A` acreedora. Cualquier otro valor se trata como `D` |
| Tipo | `tipo` | No | `activo` | `activo`, `pasivo`, `capital`, `ingresos`, `gastos`, `costos`, `orden`. Por omisión `activo` |
| Código agrupador | `codigo_agrupador`, `agrupador` | No | `102` | Debe existir en el catálogo SAT de la plataforma; si no, la fila se reporta |
| Acepta movimientos | `acepta`, `acepta_movimientos` | No | `Si` / `No` | `No` deja la cuenta como agrupadora. Por omisión `Si` |
| Activa | `activa` | No | `Si` / `No` | Sólo informativo en la importación; se crea activa |

### Ejemplo mínimo (ficticio)

```csv
codigo,descripcion,cuenta_superior,naturaleza,tipo,codigo_agrupador
1300,OTROS ACTIVOS,,D,activo,100
1300001,GASTOS POR COMPROBAR,1300,D,activo,
1300001001,GASTOS POR COMPROBAR ADMINISTRACION,1300001,D,activo,
```

> Estos renglones son ficticios y sólo ilustran el formato. No son un catálogo oficial ni provienen de ningún cliente.

## Reglas de la máscara

La máscara se define al crear la empresa y no cambia si ya hay movimientos.

| Máscara | Niveles | Códigos válidos |
|---|---|---|
| `4-3-3` | 3 | 4 dígitos · 7 dígitos · 10 dígitos |
| `3-2-3-3` | 4 | 3 · 5 · 8 · 11 dígitos |

- Un código cuya longitud no corresponde a un nivel se rechaza con *«no respeta la máscara»*.
- La cuenta superior se deduce del prefijo: en `4-3-3`, `1100001` cuelga de `1100` y `1100001001` de `1100001`.
- Sólo el último nivel acepta movimientos. Al crear una subcuenta, la superior deja de aceptarlos.
- Un código con padre inexistente se **difiere**: se reintenta después de crear las demás filas (hasta 20 pasadas), de modo que el archivo puede venir desordenado.
- Un código repetido se reporta y **no se sobrescribe**: la cuenta existente se conserva.

## Prueba con archivo ficticio

`test/fixtures-catalogo.js` genera el CSV ficticio de 8 cuentas en tres niveles que usa `test/catalogo.test.js`:

```
importadas: 8 · errores: 0
```

Se cubren tres casos: importación completa con jerarquía, columnas en orden distinto (el agrupador antes que el código) y rechazo de un código fuera de máscara (`55555` en `4-3-3`).

## Qué pasa después

Las cuentas importadas quedan ligadas a su agrupador si el archivo lo trae y el código existe en el catálogo SAT. Las que no lo traen aparecen marcadas en **Catálogos → Código agrupador SAT** y en el validador de contabilidad electrónica, que exige agrupador a toda cuenta de último nivel con movimientos.

El **mapeo del motor** (qué cuenta es banco, IVA acreditable, proveedores, sueldos por pagar, etc.) no se deduce del nombre: se confirma en **Catálogos → Mapeo de cuentas**.
