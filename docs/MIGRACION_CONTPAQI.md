# Migrar un despacho desde CONTPAQi

La plataforma **no es un generador de pólizas para CONTPAQi**: su objetivo es que el despacho traiga su información y trabaje aquí. La exportación a TXT/Excel queda como salida y respaldo para el cliente.

El asistente está en **Herramientas → Migrar desde CONTPAQi** y tiene cuatro pasos independientes. Cada uno valida antes de escribir; ninguno deja datos a medias.

## Antes de empezar

1. Cree la empresa con **máscara 3-2-4** y catálogo **del SAT**. Así los códigos de CONTPAQi que coincidan con el Anexo 24 se cargan sin renombrar.
2. Abra el periodo al que corresponde el último cierre de CONTPAQi (Empresa → Periodos).
3. Exporte los tres reportes de las secciones siguientes. Guárdelos en una carpeta del equipo; **no los suba a repositorios**.

## Paso 1 · Catálogo de cuentas

**En CONTPAQi Contabilidad:** `Catálogo → Cuentas` → botón **Exportar** (o `Archivo → Exportar → Catálogo de cuentas`).

| Opción | Valor |
|---|---|
| Formato | Excel (.xlsx) o TXT delimitado por comas |
| Alcance | Todas las cuentas, **incluidas las agrupadoras** |
| Cuentas con saldo cero | Incluirlas |
| Codificación del TXT | UTF-8 (si CONTPAQi sólo ofrece ANSI, exporte a Excel) |

Columnas que reconoce el importador, en cualquier orden: `codigo`, `descripcion` (o `nombre`), `cuenta_superior`, `naturaleza`, `tipo`, `codigo_agrupador`, `acepta`, `activa`.

Al terminar verá `Importadas: N · Errores: M`. Las filas con error se listan una por una: código fuera de máscara, agrupador inexistente o cuenta superior que no existe.

## Paso 2 · Saldos iniciales

**En CONTPAQi:** `Reportes → Balanza de comprobación` con estas opciones:

| Opción | Valor |
|---|---|
| Periodo | El **último mes cerrado** del ejercicio migrado |
| Nivel de detalle | **Último nivel** (para que cada cuenta tenga su saldo) |
| Saldos | **Al cierre** (no cargos/abonos del mes) |
| Cuentas de orden | Incluir (la apertura las respeta) |
| Cuentas con saldo cero | Excluir |
| Formato | Excel o TXT con encabezados `codigo`, `nombre`, `saldo` |

Reglas:

- Un saldo **deudor** se captura positivo; uno **acreedor**, negativo. Si el reporte trae columnas `deudor`/`acreedor` (o `cargos`/`abonos`), el importador las resta.
- **Si la balanza no cuadra, no se escribe nada**: se muestra la diferencia exacta y se detiene.
- Si falta alguna cuenta en el catálogo, el mensaje dice cuáles y no genera la póliza.
- La apertura se crea como póliza **de Diario** con el concepto `PÓLIZA DE APERTURA — MIGRACIÓN DESDE CONTPAQI`, en la fecha del cierre.

## Paso 3 · Pólizas históricas (opcional)

**En CONTPAQi:** `Reportes → Pólizas` → rango del ejercicio → **Exportar a TXT** con el formato de ancho fijo de CONTPAQi (el mismo que la plataforma sabe leer y escribir).

- Se importan los tipos **1 (Ingresos), 2 (Egresos), 3 (Diario) y 4 (Orden)**.
- Si el archivo trae otros tipos, la importación **se detiene** y pide mapearlos, en lugar de adivinar.
- Si el periodo no existe, se abre automáticamente cuando el archivo trae fecha válida.

## Paso 4 · Comprobación

Suba **la misma balanza del paso 2** y pulse **Comparar**. La plataforma resta, cuenta por cuenta, su saldo contra el de CONTPAQi:

| Columna | Significado |
|---|---|
| CONTPAQi | Saldo del archivo |
| Plataforma | Saldo calculado con las pólizas cargadas |
| Diferencia | Plataforma − CONTPAQi |

`La balanza coincide cuenta por cuenta` cuando todas las diferencias son cero. Si no, la tabla muestra hasta 50 cuentas con diferencia para revisar la póliza que la provoca.

## Qué hacer si algo no cuadra

1. **Diferencia en la balanza de apertura:** casi siempre es una cuenta de orden o un saldo capturado con signo contrario. Vuelva a exportar con «saldos al cierre».
2. **Faltan cuentas:** importe primero el catálogo; la póliza de apertura no se crea si falta una sola.
3. **Tipos de póliza desconocidos:** exporte sólo tipos 1-4 o mapee los demás antes de importar.
4. **Cuenta con movimientos que necesita subcuenta:** el sistema pide traspasar los movimientos antes de dejar de aceptar pólizas; no los oculta.

## Salida y respaldo

En **Herramientas → Exportar** el cliente puede sacar en cualquier momento: catálogo a Excel, balanza a Excel/PDF y pólizas al TXT de ancho fijo de CONTPAQi (tipos 1-4, Windows-1252). Es una salida, no el flujo principal.
