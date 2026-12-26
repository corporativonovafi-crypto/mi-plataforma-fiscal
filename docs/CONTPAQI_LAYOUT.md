# Layout CONTPAQi (medido, no supuesto)

El exportador no arma los registros a partir de la especificación teórica: usa las posiciones medidas en un archivo real que carga correctamente. La diferencia importa porque la especificación y el archivo no coinciden.

## Diferencias verificadas

| Registro | Especificación | Archivo real | Qué hace el exportador |
|---|---|---|---|
| `P` | 185 | 185 | Coincide |
| `P.Impresa` | posición 145 | **144** | Escribe en 144 |
| `P.Ajuste` | posición 147 | **146** | Escribe en 146 |
| `P.Guid` | 149-184 | **148-183** | Escribe en 148 |
| `M1` | 271 | **272** | Escribe 272 (relleno final) |
| `M1.IdSegNeg` | 221-224 | **vacío** | No lo llena |
| `AM` / `AD` | 39 | **40** | Escribe 40 |
| `AP` | 110 | **111** | Implementado con 111 (no se emite por omisión) |
| `I` | 576 | **692** en esta instalación, 576 en otra | No se genera |

## Comportamientos que el exportador debe soportar

Detectados al validar contra archivos de distintas instalaciones de CONTPAQi. Se reproducen en las pruebas con fixtures ficticios:

| Comportamiento | Trato en el código |
|---|---|
| `TipoPol` fuera de 1-4 (cada instalación configura sus tipos) | La importación **se detiene** y pide asignar cada tipo a Ingresos, Egresos, Diario u Orden. El exportador sólo emite 1-4 |
| Importes con uno y dos decimales en el mismo archivo (`3500.0`, `765.00`) | Al importar se normaliza a centavos; al exportar se escribe siempre con dos decimales |
| Partidas con importe cero (cuentas de control) | Se conservan y se avisan; no son error |
| Asociaciones AM/AD intercaladas, no una por partida | Se leen y se usan para ligar CFDI por UUID; al exportar se emiten junto a su partida |
| Acentos y ñ | Se leen y escriben en Windows-1252, un byte por carácter |

## Posiciones que usa el exportador

Registro `P` (185):

| Campo | Posición | Largo |
|---|---|---|
| literal | 0 | 1 (`P`) |
| Fecha | 3 | 8 |
| TipoPol | 12 | 4 (derecha) |
| Folio | 17 | 9 (derecha) |
| Clase | 27 | 1 |
| IdDiario | 29 | 10 |
| Concepto | 40 | 100 |
| SistOrig | 141 | 3 (derecha) |
| Impresa | 144 | 1 |
| Ajuste | 146 | 1 |
| Guid | 148 | 36 |

Registro `M1` (272):

| Campo | Posición | Largo |
|---|---|---|
| literal | 0 | 2 (`M1`) |
| Cuenta | 3 | 30 |
| Referencia | 34 | 30 |
| TipoMovto | 65 | 1 (`0` cargo, `1` abono) |
| Importe | 67 | 20 (izquierda) |
| IdDiario | 88 | 10 |
| ImporteME | 99 | 20 |
| Concepto | 120 | 100 |
| IdSegNeg | 221 | 4 (vacío) |
| Guid | 226 | 36 |
| FechaAplicacion | 263 | 8 |

`AM` y `AD` (40): literal en 0-1, UUID en 3-38.

## Reglas de formato

- Importes sin separador de miles, con dos decimales; cero se escribe `0.0`.
- Fechas `AAAAMMDD`.
- El sentido se expresa con `TipoMovto`, nunca con signo.
- El concepto se recorta a 100 caracteres y se colapsan espacios.
- Si un valor no cabe en su campo, el exportador **falla** en lugar de truncar en silencio.
- **Codificación Windows-1252**, un byte por carácter. CONTPAQi cuenta bytes: si el archivo va en UTF-8, una "ó" ocupa dos y el registro de 185 caracteres llega como 186 bytes y no carga. Los caracteres fuera de esa página (guion largo, comillas tipográficas, emoji) se sustituyen por su equivalente ASCII y se conservan acentos y ñ.
- Verificación: el archivo descargado mide exactamente 185 / 272 / 40 bytes por registro, con acentos incluidos.

## Cómo re-medir si cambia la instalación

```bash
curl -X POST http://localhost:3000/api/c/1/sat/measure \
  -b cookies.txt -F "files=@export_real.txt"
```

La respuesta compara los largos medidos contra el layout implementado y dice si es compatible. Si su CONTPAQi cambia de versión, repita esta medición antes de cargar el archivo; la interfaz muestra la misma comparación en **Descarga de facturas SAT → Validar layout de pólizas**.

## Pruebas que lo cubren

- Largo y contenido de cada campo en `P`, `M1` y `AM`.
- Exportación de pólizas reales: cada bloque cuadra (cargos = abonos) y todos los registros tienen el largo correcto.
- Comparación contra el archivo real del cliente cuando está disponible en el entorno de pruebas.
