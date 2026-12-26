# Manual de usuario

## 1. Entrar

Abra la dirección de la plataforma, escriba correo y contraseña. La sesión dura 12 horas y se cierra con el botón de la esquina superior derecha.

La estructura es siempre la misma: barra lateral con **8 grupos y 28 entradas** (Empresa · Catálogos · Movimientos · Documentos · Reportes · Fiscal · Herramientas · Administración), encabezado con empresa, RFC y periodo, barra de acciones y área de trabajo. Al cambiar de módulo sólo cambia el área central; el armazón no se redibuja. La entrada **Plataforma** sólo aparece para el superadministrador.

El selector de empresa y el de mes/año del encabezado afectan a todos los módulos.

## 2. Empresas y periodos

**Nueva empresa** pide razón social, RFC, régimen, domicilio, ejercicio, **máscara de cuentas** y **catálogo inicial**. Al crearla se abren los 12 periodos y usted queda como administrador.

- **Máscara de cuentas**: niveles y dígitos por nivel, por ejemplo `4-3-3` (4, 7 y 10 dígitos) o `3-2-3-3` (3, 5, 8 y 11). Se valida al crear la empresa y **no se puede cambiar cuando ya hay movimientos**: el sistema lo impide y lo explica.
- **Catálogo inicial**: *base estándar* (40 cuentas con jerarquía y agrupador donde consta), *vacío* (usted captura o importa) o *importar* (vea [Importar catálogo](CATALOGO_CONTPAQI.md)).

Para cerrar un mes, pulse **Cerrar** en el periodo. Si hay pólizas sin contabilizar, el sistema lo impide; puede forzarlo, pero quedará registrado en la bitácora. Un periodo cerrado rechaza pólizas nuevas.

## 3. Catálogo de cuentas

**Nueva cuenta** admite número, descripción, cuenta superior, naturaleza, tipo, código agrupador y si acepta movimientos. Al crear una subcuenta, la superior deja de aceptar movimientos automáticamente.

Reglas de la máscara, visibles en la pantalla:

- El código debe tener la longitud exacta de un nivel (`4-3-3`: 4, 7 o 10 dígitos). Si no, se rechaza con *«no respeta la máscara»*.
- La cuenta superior se deduce del prefijo; no se inventa jerarquía. Si el padre no existe, la captura se detiene y pide crearlo antes.
- **Sólo el último nivel acepta movimientos.** Las cuentas con subcuentas quedan bloqueadas para captura.
- Con movimientos registrados, la máscara queda bloqueada.

- **Importar CSV/XLSX**: el orden de las columnas es libre; se reconocen `codigo`, `descripcion`/`nombre`, `cuenta_superior`, `naturaleza`, `tipo`, `codigo_agrupador`, `acepta`. Las filas pueden venir desordenadas: las que dependen de un padre se reintentan. Un código repetido se reporta y no se sobrescribe. Formato completo en [Importar catálogo](CATALOGO_CONTPAQI.md).
- **Exportar** genera Excel o CSV con el catálogo completo.
- **Detectar duplicados** compara descripciones normalizadas.

El panel derecho muestra el catálogo de agrupadores SAT. Sólo vienen precargados los grandes grupos (100 a 800); el detalle del Anexo 24 vigente debe importarse o capturarse, y por eso el sistema lo advierte en lugar de suponerlo.

### Mapeo de cuentas

**Catálogos → Mapeo de cuentas** muestra las 16 claves que el motor consume (bancos, clientes, proveedores, IVA acreditable pagado, IVA trasladado cobrado, retenciones de IVA e ISR por cobrar, ISR retenido por pagar, IMSS por pagar, sueldos y sueldos por pagar, ingresos, devoluciones, costo, gastos, impuestos por pagar y partidas por identificar), cada una con su selector de cuenta y un contador de faltantes.

El motor **ya no deduce** la cuenta por el nombre: si una clave no está confirmada, la contabilización se detiene y pide confirmarla. Al terminar, pulse **Confirmar mapeo**; queda registrado en la bitácora con el usuario y la fecha.

## 4. Visor de CFDI

**Cargar XML / ZIP / PDF** acepta varios archivos a la vez. El resultado indica nuevos, duplicados y errores por archivo.

La tabla muestra Fecha, Emisor/Receptor, RFC, UUID, Subtotal, IVA, Total, Tipo, Estado y Póliza. Al hacer clic en una fila se abre la ficha con conceptos, impuestos, complemento de pago, nómina y la trazabilidad de pólizas y movimientos.

Reglas visibles en la interfaz:

- Un UUID repetido no crea otro registro: se informa como duplicado.
- El estado contable es independiente del estado del SAT (cancelado se marca aparte).

## 5. Descarga de facturas SAT

Requiere e.firma o CIEC configurada. Sin ella, el sistema responde que no está configurado y ofrece la importación manual: descargue los paquetes del portal del SAT y súbalos en **Importar archivos del portal**; se integran al visor con detección de duplicados.

**Validar layout de pólizas** mide un TXT real de pólizas y lo compara con el layout implementado antes de exportar.

## 6. Bancos y estados de cuenta

1. **Nueva cuenta bancaria**: banco, alias, número, CLABE y cuenta contable.
2. **Importar estado de cuenta**: elija el archivo (CSV, TXT, XLSX o PDF con texto). Aparece la vista previa con las columnas detectadas; ajuste fecha, depósito, retiro o importe, referencia, descripción, saldo y la fila de encabezado.
3. **Importar**. El resultado muestra insertados, duplicados omitidos, saldo inicial y saldo final.

Si vuelve a subir el mismo archivo, no se duplica: se informa como archivo ya importado.

## 7. CONTABILIZADOR

Es el espacio de trabajo diario. Tres columnas:

- **Panel A · Movimientos**: filtros por concepto y estado. Un clic selecciona el movimiento.
- **Panel B · Buscador de CFDI**: candidatos ordenados por puntaje, con nivel A/B/C y la lista de razones ("el importe coincide con el saldo pendiente", "el RFC aparece en la referencia", "el nombre coincide en 86%"). Marque una o varias casillas.
- **Panel D · Propuesta**: partidas con cuenta, cargo y abono editables, totales, diferencia y el aviso de si la póliza cuadra.

Acciones:

| Botón | Efecto |
|---|---|
| Generar y contabilizar | Crea la póliza y la contabiliza; el movimiento queda ligado |
| Guardar borrador | Crea la póliza en borrador para revisión |
| Solo asociar | Deja la factura ligada al movimiento sin póliza |
| Contabilización automática | Recorre los movimientos pendientes y contabiliza sólo los de nivel A o con regla aprobada |
| Vista previa masiva | Muestra cuántas pólizas se generarían antes de ejecutar |
| Detectar transferencias internas | Marca pares espejo entre cuentas propias |

El nivel A exige importe **y** una señal de identidad (RFC, nombre, folio o complemento). Si sólo coincide el importe, la propuesta baja de nivel y se indica que requiere revisión humana.

**Reglas contables** muestra las reglas activas y las candidatas detectadas en el histórico (mismo patrón contabilizado al menos tres veces con 80% de consistencia).

## 8. Provisiones

Seleccione el periodo y revise la tabla: tipo (ingreso, egreso, nómina, nota de crédito), tercero, total, estado y observaciones.

**Generar provisiones del periodo** crea y contabiliza las pólizas de provisión. No duplica: un CFDI tiene una sola provisión aunque se ejecute dos veces.

Si una factura no está provisionada, el Contabilizador lo advierte: reconocer el gasto y pagarlo en la misma póliza mezcla dos hechos.

## 9. Pólizas

Lista con filtros por tipo, estado y fechas. Al abrir una póliza:

- **Autorizar** (rol contador, revisor o administrador).
- **Contabilizar**: afecta la contabilidad y la balanza.
- **Revertir**: pide motivo y genera la contra-póliza; la original queda cancelada.

**Exportar CONTPAQi (TXT)** genera el archivo de ancho fijo del periodo. **Exportar Excel** descarga la balanza.

### Capturar con teclado

El botón **Capturar con teclado** abre la captura rápida, pensada para no soltar el teclado:

| Tecla | Qué hace |
|---|---|
| `Tab` / `Enter` | Avanza al siguiente campo de la partida |
| `Enter` en la última columna | Cierra la partida y abre una nueva con el mismo concepto |
| `F2` | Abre el buscador de cuentas; se filtra por número o nombre y se navega con las flechas (`↑` `↓`, `Enter` elige, `Esc` cierra) |
| `Ctrl+S` | Guarda la póliza |
| `Esc` | Cancela; si hay datos capturados, pide confirmación |

Los totales de **cargos**, **abonos** y **diferencia** están siempre a la vista, en la barra de la póliza y en el panel lateral. El botón de guardar permanece deshabilitado mientras la diferencia no sea cero: **no se puede guardar descuadrada**.

El concepto de la póliza se copia como concepto de cada partida nueva. En pólizas de tipo 1, 2 y 3 el sistema rechaza cuentas de orden; en la póliza de Orden (tipo 4) exige que todas las cuentas sean de orden.

## 10. Conciliación bancaria

**Preparar conciliación del mes** compara el saldo final del estado de cuenta con la suma de movimientos y cuenta los que no tienen póliza. Las diferencias no se ajustan solas.

## 11. Asistente contable IA

Escriba la pregunta. El asistente responde con datos de la empresa activa y enumera los registros usados. Si no encuentra datos, lo dice; no inventa cifras.

Preguntas que entiende: CFDI pendientes, movimientos sin póliza, pólizas descuadradas, saldos de proveedores, facturas pagadas, variación de gastos, duplicados, balanza, estado de resultados, movimientos sin soporte y cuentas sin agrupador.

## 12. Contabilidad electrónica

Elija tipo de archivo (catálogo, balanza, pólizas, auxiliar de folios, auxiliares de cuentas), mes y año. El sistema valida estructura, cuadre y datos obligatorios antes de permitir la descarga y muestra errores y advertencias.

Dos avisos que la pantalla muestra con claridad: el archivo se entrega **sin sello** (lo aplica el proceso de envío con su CSD) y la validación contra el XSD oficial requiere cargar el esquema del SAT.

## 13. DIOT

Elija modo **pagado** (predeterminado) o **facturado**. La tabla muestra por proveedor base 16%, IVA, exentos, tasa 0%, retenciones, facturado y pagado.

**Generar TXT** descarga el archivo de 54 campos con montos en pesos enteros. Las facturas PPD se reportan en el mes del pago.

## 14. Estados financieros y auxiliares

**Estados financieros** muestra Estado de resultados y Balance general con las mismas cifras de la balanza, más indicadores. El panel derecho confirma si Activo = Pasivo + Capital.

**Auxiliares** permite elegir cuenta, rango e incluir subcuentas. Cada partida abre su póliza; desde la póliza se llega al CFDI y al movimiento bancario.

## 15. Cierre del ejercicio

En **Empresa → Cierre del ejercicio** escriba el año. La pantalla es un **papel de trabajo**: muestra las validaciones y la vista previa de la póliza antes de cerrar; no es una declaración.

- **Periodo 13**: se crea «Ajustes de cierre» para pólizas posteriores a diciembre sin tocar los meses.
- **Póliza de cierre** (Diario, 31/12): cancela ingresos (4xx), costos (5xx), gastos (6xx) y resultado integral de financiamiento (7xx) contra **305.01 Utilidad** o **305.02 Pérdida**.
- **Apertura del año siguiente** (01/01): saldos de activo, pasivo y capital, y el resultado del ejercicio traspasado a **304.01 / 304.02**.
- Ambas pólizas se generan después de la vista previa y quedan **contabilizadas**; son reversibles con contra-póliza.
- **Bloqueo**: al cerrar se bloquean los 13 periodos del año.
- **Reapertura**: sólo el administrador, con motivo de al menos 10 caracteres; queda en bitácora. Exige que las pólizas de cierre y apertura estén revertidas.
- **Validaciones**: sin pólizas en borrador, balanza cuadrada y ninguna cuenta de último nivel sin agrupador.

## 16. Administración

- Usuarios y roles de la empresa.
- Claves de IA: se guardan cifradas; sin clave, el asistente responde de forma determinista.
- Bitácora con los últimos 300 eventos.
- **Respaldar empresa** genera un JSON con checksum. **Restaurar respaldo** exige escribir `RESTAURAR`.

## 16. Rutina mensual recomendada

1. Descargue o importe los CFDI del mes.
2. Suba el estado de cuenta.
3. Pulse **PROCESAR CONTABILIDAD DEL MES** en el Dashboard.
4. Revise el informe de 27 pasos y la lista de pendientes.
5. Abra el Contabilizador y resuelva los movimientos que quedaron en revisión.
6. Revise provisiones y autorice lo que corresponda.
7. Genere balanza, estados financieros, contabilidad electrónica y DIOT.
8. Cierre el periodo.
