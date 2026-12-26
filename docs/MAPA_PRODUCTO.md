# Mapa de la herramienta

Generado con `node scripts/generar-mapa.js` desde `src/domain/mapa.js`. No editar a mano:
el mismo origen alimenta el menú, la pantalla de cada esqueleto y las rutas que responden 501.

Fecha de generación: 2026-12-24

## Cómo leer el estado

| Marca | Significado |
|---|---|
| **[YA] funcional** | Funciona, guarda datos y tiene pruebas que lo demuestran. |
| **[YA] en proceso** | La pantalla existe y hace parte del trabajo; al final se dice qué falta. |
| **[ESQ] esqueleto** | Aparece en el menú con la etiqueta «Próximamente». La pantalla describe el alcance, **no** hay tablas ni botones que aparenten funcionar y las rutas del módulo responden **501**. |

Resumen: 35 módulos funcionales · 11 en proceso · 13 esqueletos (59 en total).

## Reglas generales que aplican a todo el mapa

1. **Valores oficiales en tablas configurables.** UMA, INPC, tasas de ISN por estado, umbrales de PLD,
   listas 69 y 69-B y salarios mínimos se cargan con fuente, fecha de publicación y vigencia. Nunca van
   escritos en el código. Si el valor falta, el cálculo se detiene y lo dice.
2. **Ningún portal se automatiza.** SAT, IMSS, IDSE, SIPARE, Infonavit, Fonacot, SPPLD y finanzas
   estatales se abren por enlace editable; lo que se registra aquí es el archivo y el acuse. Nada de
   evadir captcha.
3. **Secretos cifrados con `APP_SECRET`.** No se devuelven completos al navegador sin reautenticación,
   no se envían al modelo de IA y no salen en exportaciones ni respaldos en claro.
4. **Sólo datos ficticios** en código, pruebas y capturas. RFC `XAXX010101000`, empresas «FICTICIA».
5. **Nada se declara terminado sin prueba.** Lo que no está probado se reporta como no probado.

## Módulos por bloque

### Empresa

| Módulo | Estado | Fase | Objetivo | Depende de |
|---|---|---|---|---|
| Cartera de clientes | [YA] funcional | G | Varios RFC por contador: cartera con pendientes y alertas, cambio rápido de RFC, alta con asistente, archivar, eliminar con respaldo a 30 días, equipo por RFC y transferencia. | empresas, catalogo |
| Dashboard | [YA] funcional | B | Resumen del mes: pólizas, CFDI, movimientos sin contabilizar e indicadores del ejercicio. | — |
| Datos, periodos y cierre | [YA] funcional | E | Datos fiscales de la empresa, periodos, vista previa del cierre, cierre, reapertura y estado del ejercicio. | catalogo, polizas |

### Fiscal

| Módulo | Estado | Fase | Objetivo | Depende de |
|---|---|---|---|---|
| Moneda extranjera | [YA] funcional | E | Tipo de cambio por fecha y revaluación al cierre con ganancia o pérdida cambiaria en póliza borrador. | polizas, catalogo |
| Pagos provisionales de ISR | [YA] funcional | E | Procedimiento del artículo 14 LISR: ingresos acumulados por coeficiente de utilidad, menos PTU y pérdidas, al 30 %, menos pagos anteriores. | perdidas |
| Contabilidad electrónica | [YA] en proceso | E3-g | Catálogo, balanza, pólizas y auxiliares en XML según el Anexo 24. | polizas, cfdi |
| DIOT | [YA] funcional | E3-g | DIOT por proveedor desde los CFDI recibidos, con layout y totales. | cfdi |
| Depreciación de activos fijos | [YA] funcional | E3-a | Depreciar cada activo por ejercicio con su tasa, alimentar el cierre y la anual. | catalogo, polizas |
| Pérdidas fiscales | [YA] funcional | E3-b | Controlar la pérdida por ejercicio de origen, actualizarla con INPC y amortizarla con aviso de caducidad a 10 años. | financieros |
| Saldos a favor y pago de lo indebido | [YA] funcional | E3-c | Seguir cada saldo a favor desde su origen hasta su destino: acreditamiento, compensación o devolución. | diot, polizas |
| CUFIN y CUCA | [YA] funcional | E3-d | Llevar la cuenta de utilidad fiscal neta y la de capital de aportación con su actualización. | financieros |
| Impuesto sobre nómina | [YA] en proceso | E3-e | Calcular el ISN por estado con la tasa vigente y dejar la provisión en borrador. | catalogo, polizas |
| Emisiones EMA y EBA | [YA] en proceso | E3-f | Importar las emisiones del IMSS por registro patronal y cruzar cuotas contra lo provisionado y pagado. | isn, polizas |

### Herramientas

| Módulo | Estado | Fase | Objetivo | Depende de |
|---|---|---|---|---|
| IA contable por instrucciones | [YA] funcional | F | Contabilizar por instrucción en español con intérprete determinista, propuesta en póliza borrador, preguntas ante ambigüedad, consentimiento por empresa y contador de consumo. | polizas, catalogo |
| Importar y exportar | [YA] funcional | C | Migración desde CONTPAQi en cuatro pasos, importación de catálogo y balanza, exportación. | catalogo, polizas |
| Respaldos | [YA] funcional | D | Respaldo por empresa sin secretos en claro y restauración verificada. | — |
| Asistente contable IA | [YA] funcional | D | Dos modos: preguntas sobre los datos de la empresa y asesoría fiscal que sólo cita artículos cargados. | leyes |

### Catálogos

| Módulo | Estado | Fase | Objetivo | Depende de |
|---|---|---|---|---|
| Catálogo de cuentas | [YA] funcional | C | Catálogo con máscara configurable, agrupador del Anexo 24, naturalezas y subcuentas. | — |
| Código agrupador SAT | [YA] funcional | C | Los 1,080 códigos del Anexo 24 (RMF 2026) con su nivel y su uso. | — |
| Terceros | [YA] funcional | C | Clientes y proveedores con RFC, régimen y tipo de retención de ISR. | — |
| Centros de costos | [YA] funcional | C | Centros de costos y proyectos para etiquetar partidas. | — |
| Cuentas bancarias | [YA] funcional | C | Cuentas bancarias de la empresa ligadas a su cuenta contable. | catalogo |
| Mapeo de cuentas | [YA] funcional | C | Claves del motor contable a cuentas del catálogo; sin nombres fijos en el código. | catalogo |

### Movimientos

| Módulo | Estado | Fase | Objetivo | Depende de |
|---|---|---|---|---|
| Pólizas | [YA] funcional | B | Pólizas con partidas, folio, estatus, reversión con contra-póliza y exportación CONTPAQi. | catalogo, periods |
| Capturar póliza | [YA] funcional | C | Captura tipo CONTPAQi por teclado: cuenta, cargo, abono, concepto y totales al vuelo. | catalogo |
| Contabilizador | [YA] funcional | E | Genera pólizas en borrador desde CFDI y movimientos bancarios; no duplica y es reversible. | cfdi, bancos, mapeo |
| Provisiones | [YA] funcional | E | Provisiones de ingresos, egresos y nómina con saldos acumulados y sin duplicar. | contabilizador |
| Conciliación bancaria | [YA] en proceso | E2 | Emparejar el estado de cuenta contra pólizas y CFDI, proponer pólizas y cerrar la conciliación del mes. | bancos, polizas |

### Documentos

| Módulo | Estado | Fase | Objetivo | Depende de |
|---|---|---|---|---|
| CFDI | [YA] funcional | D | Carga de CFDI 4.0, clasificación emitido/recibido, visor con pagos y eliminación con bitácora. | — |
| Descarga SAT | [YA] en proceso | D | Descarga masiva de CFDI con la e.firma del contribuyente. | sellos |
| Estados de cuenta | [YA] funcional | D | Carga de estados de cuenta CSV, Excel y PDF con texto, con deduplicación por hash. | bancos_catalogo |

### Reportes

| Módulo | Estado | Fase | Objetivo | Depende de |
|---|---|---|---|---|
| Balanza | [YA] funcional | B | Balanza de comprobación con saldos iniciales, cargos, abonos y cuadre. | polizas |
| Auxiliares | [YA] funcional | B | Auxiliar por cuenta con saldo acumulado y vínculos a CFDI y pólizas. | polizas |
| Libro diario | [YA] funcional | B | Pólizas del periodo en orden cronológico. | polizas |
| Libro mayor | [YA] funcional | B | Mayor por cuenta con saldo corriente. | polizas |
| Estados financieros | [YA] funcional | B | Estado de resultados y balance general con indicadores; el periodo 13 no altera el resultado del año. | polizas |

### Administración

| Módulo | Estado | Fase | Objetivo | Depende de |
|---|---|---|---|---|
| Usuarios y bitácora | [YA] funcional | B | Usuarios por empresa con rol y bitácora de cada movimiento. | — |
| Plataforma | [YA] funcional | D | Panel del superadministrador: empresas, modelos de IA y estado del sistema. | — |
| Leyes fiscales | [YA] funcional | D | Carga de leyes por artículo, con publicación, vigencia y reemplazo de versión. | — |

### Cumplimiento

| Módulo | Estado | Fase | Objetivo | Depende de |
|---|---|---|---|---|
| Vigencia de sellos (CSD y e.firma) | [YA] en proceso | E1-a | Avisar antes de que venza el certificado de sello digital o la e.firma de cada cliente, con tablero de todos. | empresas |
| Bóveda de accesos | [YA] en proceso | E1-b | Guardar cifrados los accesos de cada empresa (IMSS, Infonavit, ISN, Fonacot, CIEC) con permiso propio y bitácora. | empresas |
| Expediente mensual | [YA] en proceso | E1-c | Constancia de Situación Fiscal y opiniones de cumplimiento del SAT, IMSS e Infonavit, mes por mes. | empresas |
| Buzón Tributario y buzón IMSS | [YA] en proceso | E1-d | Registrar a mano las notificaciones recibidas y calcular su plazo de respuesta en días hábiles. | empresas |
| Fonacot | [YA] en proceso | E1-e | Guardar el expediente del centro de trabajo (registro y constancia) y enlazar el portal. | empresas |
| EFOS y EDOS (listas 69 y 69-B) | [YA] en proceso | E1-f | Cruzar los CFDI emitidos y recibidos contra las listas del SAT y avisar al cargar un comprobante de un RFC listado. | cfdi, polizas |

### PLD

| Módulo | Estado | Fase | Objetivo | Depende de |
|---|---|---|---|---|
| Actividades vulnerables | [YA] funcional | E4 | Detectar operaciones que rebasan los umbrales de identificación y aviso, y llevar el expediente del cliente. | cfdi, terceros |

### Nómina

| Módulo | Estado | Fase | Objetivo | Depende de |
|---|---|---|---|---|
| Trabajadores y expediente | [ESQ] esqueleto | E5 | Expediente del trabajador con sus datos de nómina y sus documentos. | — |
| Altas, bajas y salario | [ESQ] esqueleto | E5 | Registrar altas, bajas y modificaciones de salario con seguimiento del acuse del IDSE. | nomina_trabajadores |
| Contratos | [ESQ] esqueleto | E5 | Plantillas de contrato y contrato firmado por trabajador. | nomina_trabajadores |
| Nómina firmada | [ESQ] esqueleto | E5 | Recibos timbrados y carga del recibo firmado por el trabajador. | nomina_trabajadores, facturacion |
| Finiquitos y liquidaciones | [ESQ] esqueleto | E5 | Calcular finiquitos y liquidaciones con su papel de trabajo. | nomina_trabajadores |
| Créditos Fonacot e Infonavit | [ESQ] esqueleto | E5 | Llevar por trabajador los créditos de Fonacot e Infonavit y su descuento. | nomina_trabajadores, fonacot |
| Incapacidades | [ESQ] esqueleto | E5 | Registrar incapacidades y su efecto en el pago. | nomina_trabajadores |
| Pólizas de nómina y cruces | [ESQ] esqueleto | E5 | Generar la póliza de nómina y cruzar con ISN, EMA/EBA y las listas 69 y 69-B. | nomina_trabajadores, isn, ema, efos |

### Facturación

| Módulo | Estado | Fase | Objetivo | Depende de |
|---|---|---|---|---|
| Emitir CFDI 4.0 | [ESQ] esqueleto | E6 | Emitir CFDI de ingreso, egreso y pago con un PAC autorizado. | sellos |
| Cancelación de CFDI | [ESQ] esqueleto | E6 | Cancelar comprobantes con su motivo y su acuse. | fac_emitir |
| Catálogos del SAT | [ESQ] esqueleto | E6 | Formas de pago, métodos, usos del CFDI, claves de producto y servicio y unidades. | — |
| CSD por empresa | [ESQ] esqueleto | E6 | Usar el CSD vigente de cada empresa para sellar; comparte la vigencia de E1-a. | sellos |
| Envío por correo | [ESQ] esqueleto | E6 | Enviar el CFDI y su PDF al cliente con plantilla y registro de envío. | fac_emitir |

## Detalle

### Empresa

#### Cartera de clientes — [YA] funcional (fase G)

- **Objetivo:** Varios RFC por contador: cartera con pendientes y alertas, cambio rápido de RFC, alta con asistente, archivar, eliminar con respaldo a 30 días, equipo por RFC y transferencia.
- **Datos que usa:** companies, company_users, periods, polizas, cfdi, certificados, expediente_docs, buzon_notificaciones, bank_transactions, invitations, audit_log
- **De qué depende:** empresas, catalogo
- **Pantallas:** Mis clientes · Asistente Agregar RFC · Equipo por RFC · Eliminar con respaldo

#### Dashboard — [YA] funcional (fase B)

- **Objetivo:** Resumen del mes: pólizas, CFDI, movimientos sin contabilizar e indicadores del ejercicio.
- **Datos que usa:** polizas, poliza_lines, cfdi, bank_transactions, periods
- **De qué depende:** nada
- **Pantallas:** Panel del mes · Accesos rápidos · Indicadores del ejercicio

#### Datos, periodos y cierre — [YA] funcional (fase E)

- **Objetivo:** Datos fiscales de la empresa, periodos, vista previa del cierre, cierre, reapertura y estado del ejercicio.
- **Datos que usa:** companies, periods, polizas, accounts
- **De qué depende:** catalogo, polizas
- **Pantallas:** Datos de la empresa · Periodos · Cierre del ejercicio · Reapertura

### Fiscal

#### Moneda extranjera — [YA] funcional (fase E)

- **Objetivo:** Tipo de cambio por fecha y revaluación al cierre con ganancia o pérdida cambiaria en póliza borrador.
- **Datos que usa:** tipos_cambio, cuentas_extranjeras, revaluaciones
- **De qué depende:** polizas, catalogo
- **Pantallas:** Cuentas en moneda extranjera · Revaluar al cierre

#### Pagos provisionales de ISR — [YA] funcional (fase E)

- **Objetivo:** Procedimiento del artículo 14 LISR: ingresos acumulados por coeficiente de utilidad, menos PTU y pérdidas, al 30 %, menos pagos anteriores.
- **Datos que usa:** pagos_provisionales
- **De qué depende:** perdidas
- **Pantallas:** Pagos del ejercicio · Calcular pago

#### Contabilidad electrónica — [YA] en proceso (fase E3-g)

- **Objetivo:** Catálogo, balanza, pólizas y auxiliares en XML según el Anexo 24.
- **Datos que usa:** accounts, polizas, cfdi
- **De qué depende:** polizas, cfdi
- **Falta:** La validación contra el XSD oficial 1.3 requiere cargar el esquema del SAT; mientras no se cargue, el archivo se marca «sin XSD» y no se declara validado.
- **Pantallas:** Generar archivo · Descargar · Validación

#### DIOT — [YA] funcional (fase E3-g)

- **Objetivo:** DIOT por proveedor desde los CFDI recibidos, con layout y totales.
- **Datos que usa:** cfdi, parties
- **De qué depende:** cfdi
- **Pantallas:** DIOT del periodo

#### Depreciación de activos fijos — [YA] funcional (fase E3-a)

- **Objetivo:** Depreciar cada activo por ejercicio con su tasa, alimentar el cierre y la anual.
- **Datos que usa:** activos fijos (fecha de inicio, MOI, tasa, depreciación acumulada)
- **De qué depende:** catalogo, polizas
- **Falta:** Tabla de tasas por tipo de bien, cálculo por ejercicio y póliza en borrador.
- **Pantallas:** Activos · Depreciación del ejercicio

#### Pérdidas fiscales — [YA] funcional (fase E3-b)

- **Objetivo:** Controlar la pérdida por ejercicio de origen, actualizarla con INPC y amortizarla con aviso de caducidad a 10 años.
- **Datos que usa:** pérdidas por ejercicio, INPC por año
- **De qué depende:** financieros
- **Falta:** Actualización con INPC, amortización por ejercicio, saldo pendiente y alerta de caducidad.
- **Pantallas:** Pérdidas por origen · Amortización

#### Saldos a favor y pago de lo indebido — [YA] funcional (fase E3-c)

- **Objetivo:** Seguir cada saldo a favor desde su origen hasta su destino: acreditamiento, compensación o devolución.
- **Datos que usa:** saldos a favor (periodo, impuesto, importe, destino, folio, estatus), reglas de compensación
- **De qué depende:** diot, polizas
- **Falta:** Reglas configurables con fundamento, actualización, alertas de prescripción y póliza sugerida.
- **Pantallas:** Saldos por origen · Destino y folio

#### CUFIN y CUCA — [YA] funcional (fase E3-d)

- **Objetivo:** Llevar la cuenta de utilidad fiscal neta y la de capital de aportación con su actualización.
- **Datos que usa:** saldos iniciales, movimientos (utilidad fiscal neta, dividendos, aportaciones, reembolsos), INPC
- **De qué depende:** financieros
- **Falta:** Actualización con INPC, saldo a cualquier fecha y papel de trabajo exportable.
- **Pantallas:** CUFIN · CUCA

#### Impuesto sobre nómina — [YA] en proceso (fase E3-e)

- **Objetivo:** Calcular el ISN por estado con la tasa vigente y dejar la provisión en borrador.
- **Datos que usa:** tasas de ISN por estado y año (tabla configurable con fuente), base capturada o importada
- **De qué depende:** catalogo, polizas
- **Falta:** Tabla de tasas por estado y año, papel de trabajo mensual y póliza de provisión.
- **Pantallas:** Tasas por estado · Papel de trabajo

#### Emisiones EMA y EBA — [YA] en proceso (fase E3-f)

- **Objetivo:** Importar las emisiones del IMSS por registro patronal y cruzar cuotas contra lo provisionado y pagado.
- **Datos que usa:** archivos EMA y EBA, cuotas por rama, provisiones y pagos
- **De qué depende:** isn, polizas
- **Falta:** Importación de los archivos de emisión, resumen por rama y diferencias contra contabilidad.
- **Pantallas:** Importar emisión · Cruce por rama

### Herramientas

#### IA contable por instrucciones — [YA] funcional (fase F)

- **Objetivo:** Contabilizar por instrucción en español con intérprete determinista, propuesta en póliza borrador, preguntas ante ambigüedad, consentimiento por empresa y contador de consumo.
- **Datos que usa:** ai_instrucciones, ai_consent, ai_usage
- **De qué depende:** polizas, catalogo
- **Pantallas:** Consentimiento · Instrucción · Propuestas

#### Importar y exportar — [YA] funcional (fase C)

- **Objetivo:** Migración desde CONTPAQi en cuatro pasos, importación de catálogo y balanza, exportación.
- **Datos que usa:** accounts, polizas, parties
- **De qué depende:** catalogo, polizas
- **Pantallas:** Asistente de migración · Importar catálogo · Importar balanza · Exportar

#### Respaldos — [YA] funcional (fase D)

- **Objetivo:** Respaldo por empresa sin secretos en claro y restauración verificada.
- **Datos que usa:** todas las tablas de la empresa
- **De qué depende:** nada
- **Pantallas:** Generar respaldo · Restaurar

#### Asistente contable IA — [YA] funcional (fase D)

- **Objetivo:** Dos modos: preguntas sobre los datos de la empresa y asesoría fiscal que sólo cita artículos cargados.
- **Datos que usa:** polizas, cfdi, bank_transactions, ai_kb_docs
- **De qué depende:** leyes
- **Pantallas:** Modo contable · Modo asesoría fiscal · Citas y aviso

### Catálogos

#### Catálogo de cuentas — [YA] funcional (fase C)

- **Objetivo:** Catálogo con máscara configurable, agrupador del Anexo 24, naturalezas y subcuentas.
- **Datos que usa:** accounts
- **De qué depende:** nada
- **Pantallas:** Árbol de cuentas · + Subcuenta · Editar cuenta · Ocultar cuentas sin uso

#### Código agrupador SAT — [YA] funcional (fase C)

- **Objetivo:** Los 1,080 códigos del Anexo 24 (RMF 2026) con su nivel y su uso.
- **Datos que usa:** sat_account_codes
- **De qué depende:** nada
- **Pantallas:** Listado de códigos · Favoritos

#### Terceros — [YA] funcional (fase C)

- **Objetivo:** Clientes y proveedores con RFC, régimen y tipo de retención de ISR.
- **Datos que usa:** parties
- **De qué depende:** nada
- **Pantallas:** Listado · Alta y edición

#### Centros de costos — [YA] funcional (fase C)

- **Objetivo:** Centros de costos y proyectos para etiquetar partidas.
- **Datos que usa:** cost_centers, projects
- **De qué depende:** nada
- **Pantallas:** Centros de costos

#### Cuentas bancarias — [YA] funcional (fase C)

- **Objetivo:** Cuentas bancarias de la empresa ligadas a su cuenta contable.
- **Datos que usa:** bank_accounts
- **De qué depende:** catalogo
- **Pantallas:** Listado · Alta y edición

#### Mapeo de cuentas — [YA] funcional (fase C)

- **Objetivo:** Claves del motor contable a cuentas del catálogo; sin nombres fijos en el código.
- **Datos que usa:** account_mappings
- **De qué depende:** catalogo
- **Pantallas:** Mapeo del motor

### Movimientos

#### Pólizas — [YA] funcional (fase B)

- **Objetivo:** Pólizas con partidas, folio, estatus, reversión con contra-póliza y exportación CONTPAQi.
- **Datos que usa:** polizas, poliza_lines
- **De qué depende:** catalogo, periods
- **Pantallas:** Listado con filtros · Detalle desplegable · Reversión · Contra-póliza

#### Capturar póliza — [YA] funcional (fase C)

- **Objetivo:** Captura tipo CONTPAQi por teclado: cuenta, cargo, abono, concepto y totales al vuelo.
- **Datos que usa:** polizas, poliza_lines
- **De qué depende:** catalogo
- **Pantallas:** Captura por teclado · Vista previa

#### Contabilizador — [YA] funcional (fase E)

- **Objetivo:** Genera pólizas en borrador desde CFDI y movimientos bancarios; no duplica y es reversible.
- **Datos que usa:** cfdi, bank_transactions, polizas, account_mappings
- **De qué depende:** cfdi, bancos, mapeo
- **Pantallas:** Pendientes · Generar póliza · Provisiones

#### Provisiones — [YA] funcional (fase E)

- **Objetivo:** Provisiones de ingresos, egresos y nómina con saldos acumulados y sin duplicar.
- **Datos que usa:** polizas, cfdi
- **De qué depende:** contabilizador
- **Pantallas:** Provisiones

#### Conciliación bancaria — [YA] en proceso (fase E2)

- **Objetivo:** Emparejar el estado de cuenta contra pólizas y CFDI, proponer pólizas y cerrar la conciliación del mes.
- **Datos que usa:** bank_statements, bank_transactions, polizas, cfdi
- **De qué depende:** bancos, polizas
- **Falta:** Entrega 2: reglas por empresa a partir de las correcciones, póliza en borrador desde el movimiento sin póliza y reporte del mes (saldo banco contra libros, partidas en tránsito) cerrable por mes.
- **Pantallas:** Propuestas de conciliación (entrega 1, hecha) · Reglas por empresa (entrega 2) · Reporte de conciliación del mes (entrega 2)

### Documentos

#### CFDI — [YA] funcional (fase D)

- **Objetivo:** Carga de CFDI 4.0, clasificación emitido/recibido, visor con pagos y eliminación con bitácora.
- **Datos que usa:** cfdi, cfdi_items, cfdi_payments
- **De qué depende:** nada
- **Pantallas:** Listado por categoría · Visor CFDI · Eliminar

#### Descarga SAT — [YA] en proceso (fase D)

- **Objetivo:** Descarga masiva de CFDI con la e.firma del contribuyente.
- **Datos que usa:** cfdi, certificados
- **De qué depende:** sellos
- **Falta:** La descarga exige la e.firma (.key con contraseña), el servicio del SAT y validar el acuse. No se automatiza ningún portal ni se evade captcha: la plataforma sólo encola y lee lo que el usuario descarga.
- **Pantallas:** Solicitudes · Resultados

#### Estados de cuenta — [YA] funcional (fase D)

- **Objetivo:** Carga de estados de cuenta CSV, Excel y PDF con texto, con deduplicación por hash.
- **Datos que usa:** bank_statements, bank_transactions
- **De qué depende:** bancos_catalogo
- **Pantallas:** Carga · Movimientos · Eliminar

### Reportes

#### Balanza — [YA] funcional (fase B)

- **Objetivo:** Balanza de comprobación con saldos iniciales, cargos, abonos y cuadre.
- **Datos que usa:** polizas, poliza_lines, accounts
- **De qué depende:** polizas
- **Pantallas:** Balanza

#### Auxiliares — [YA] funcional (fase B)

- **Objetivo:** Auxiliar por cuenta con saldo acumulado y vínculos a CFDI y pólizas.
- **Datos que usa:** polizas, poliza_lines
- **De qué depende:** polizas
- **Pantallas:** Auxiliar de cuenta

#### Libro diario — [YA] funcional (fase B)

- **Objetivo:** Pólizas del periodo en orden cronológico.
- **Datos que usa:** polizas
- **De qué depende:** polizas
- **Pantallas:** Diario

#### Libro mayor — [YA] funcional (fase B)

- **Objetivo:** Mayor por cuenta con saldo corriente.
- **Datos que usa:** polizas
- **De qué depende:** polizas
- **Pantallas:** Mayor

#### Estados financieros — [YA] funcional (fase B)

- **Objetivo:** Estado de resultados y balance general con indicadores; el periodo 13 no altera el resultado del año.
- **Datos que usa:** polizas, accounts, periods
- **De qué depende:** polizas
- **Pantallas:** Estado de resultados · Balance general · Indicadores

### Administración

#### Usuarios y bitácora — [YA] funcional (fase B)

- **Objetivo:** Usuarios por empresa con rol y bitácora de cada movimiento.
- **Datos que usa:** users, company_users, audit_log
- **De qué depende:** nada
- **Pantallas:** Usuarios · Bitácora

#### Plataforma — [YA] funcional (fase D)

- **Objetivo:** Panel del superadministrador: empresas, modelos de IA y estado del sistema.
- **Datos que usa:** companies, users, ai_settings
- **De qué depende:** nada
- **Pantallas:** Panel · Configuración de IA

#### Leyes fiscales — [YA] funcional (fase D)

- **Objetivo:** Carga de leyes por artículo, con publicación, vigencia y reemplazo de versión.
- **Datos que usa:** ai_kb_docs
- **De qué depende:** nada
- **Pantallas:** Cargar ley · Leyes cargadas

### Cumplimiento

#### Vigencia de sellos (CSD y e.firma) — [YA] en proceso (fase E1-a)

- **Objetivo:** Avisar antes de que venza el certificado de sello digital o la e.firma de cada cliente, con tablero de todos.
- **Datos que usa:** certificados (RFC, titular, número de serie, tipo CSD/FIEL, inicio y fin de vigencia)
- **De qué depende:** empresas
- **Falta:** Lectura del .cer (certificado público, sin .key), semáforo, alertas a 60/30/7 días y tablero multiempresa.
- **Pantallas:** Subir .cer · Tablero de vigencias · Alertas

#### Bóveda de accesos — [YA] en proceso (fase E1-b)

- **Objetivo:** Guardar cifrados los accesos de cada empresa (IMSS, Infonavit, ISN, Fonacot, CIEC) con permiso propio y bitácora.
- **Datos que usa:** accesos por empresa (usuario, contraseña cifrada con APP_SECRET, URL, notas)
- **De qué depende:** empresas
- **Falta:** Permiso «ver_accesos», revelado con reautenticación, ocultado a los 30 s y registro en bitácora de cada consulta.
- **Pantallas:** Listado de accesos · Alta · Revelar contraseña

#### Expediente mensual — [YA] en proceso (fase E1-c)

- **Objetivo:** Constancia de Situación Fiscal y opiniones de cumplimiento del SAT, IMSS e Infonavit, mes por mes.
- **Datos que usa:** expediente mensual por empresa (tipo, folio, sentido, fecha, PDF)
- **De qué depende:** empresas
- **Falta:** Carga del PDF, extracción de datos clave, historial y alertas por mes faltante, opinión negativa o cambio de régimen o domicilio.
- **Pantallas:** Expediente del mes · Historial · Alertas

#### Buzón Tributario y buzón IMSS — [YA] en proceso (fase E1-d)

- **Objetivo:** Registrar a mano las notificaciones recibidas y calcular su plazo de respuesta en días hábiles.
- **Datos que usa:** notificaciones (fecha, autoridad, tipo, PDF, plazo, responsable, estado) y calendario de inhábiles
- **De qué depende:** empresas
- **Falta:** Calendario de días inhábiles configurable, cálculo del vencimiento y alertas. Los portales no se automatizan.
- **Pantallas:** Notificaciones · Calendario de inhábiles

#### Fonacot — [YA] en proceso (fase E1-e)

- **Objetivo:** Guardar el expediente del centro de trabajo (registro y constancia) y enlazar el portal.
- **Datos que usa:** expediente Fonacot por empresa
- **De qué depende:** empresas
- **Falta:** Los créditos por trabajador viven en Nómina, que también es esqueleto.
- **Pantallas:** Expediente del centro de trabajo

#### EFOS y EDOS (listas 69 y 69-B) — [YA] en proceso (fase E1-f)

- **Objetivo:** Cruzar los CFDI emitidos y recibidos contra las listas del SAT y avisar al cargar un comprobante de un RFC listado.
- **Datos que usa:** listas 69 y 69-B cargadas por el superadministrador con fecha; cfdi; polizas
- **De qué depende:** cfdi, polizas
- **Falta:** Carga de los CSV oficiales, cruce por empresa, situación del RFC, montos afectados, pólizas ligadas y reporte en Excel.
- **Pantallas:** Cargar listas · Cruce por empresa · Reporte

### PLD

#### Actividades vulnerables — [YA] funcional (fase E4)

- **Objetivo:** Detectar operaciones que rebasan los umbrales de identificación y aviso, y llevar el expediente del cliente.
- **Datos que usa:** actividad vulnerable por empresa, umbrales en UMA por actividad y año, UMA por año, CFDI emitidos
- **De qué depende:** cfdi, terceros
- **Falta:** Umbrales configurables, detección y acumulación por cliente, expediente de identificación, calendario de avisos y registro del acuse. El aviso se presenta a mano en el portal.
- **Pantallas:** Configuración por empresa · Umbrales · Operaciones detectadas · Calendario de avisos

### Nómina

#### Trabajadores y expediente — [ESQ] esqueleto (fase E5)

- **Objetivo:** Expediente del trabajador con sus datos de nómina y sus documentos.
- **Datos que usa:** trabajadores (NSS, RFC, CURP, puesto, salario, fecha de ingreso), documentos
- **De qué depende:** nada
- **Rutas:** `/nomina/trabajadores` responden 501
- **Falta:** Todo: el bloque de nómina es esqueleto. Sólo se documenta el modelo de datos.
- **Pantallas:** Listado · Expediente

#### Altas, bajas y salario — [ESQ] esqueleto (fase E5)

- **Objetivo:** Registrar altas, bajas y modificaciones de salario con seguimiento del acuse del IDSE.
- **Datos que usa:** movimientos de personal (tipo, fecha, salario anterior y nuevo, acuse)
- **De qué depende:** nomina_trabajadores
- **Rutas:** `/nomina/movimientos` responden 501
- **Falta:** Todo: sin tabla ni ruta funcional. El IDSE se opera en su portal, aquí sólo se registra el acuse.
- **Pantallas:** Movimientos · Acuses

#### Contratos — [ESQ] esqueleto (fase E5)

- **Objetivo:** Plantillas de contrato y contrato firmado por trabajador.
- **Datos que usa:** plantillas, contratos firmados
- **De qué depende:** nomina_trabajadores
- **Rutas:** `/nomina/contratos` responden 501
- **Falta:** Todo: modelo de datos documentado, sin pantalla funcional.
- **Pantallas:** Plantillas · Contratos firmados

#### Nómina firmada — [ESQ] esqueleto (fase E5)

- **Objetivo:** Recibos timbrados y carga del recibo firmado por el trabajador.
- **Datos que usa:** recibos de nómina (CFDI tipo N), acuses firmados
- **De qué depende:** nomina_trabajadores, facturacion
- **Rutas:** `/nomina/recibos` responden 501
- **Falta:** Todo: depende de timbrado, que también es esqueleto.
- **Pantallas:** Recibos del periodo · Carga del firmado

#### Finiquitos y liquidaciones — [ESQ] esqueleto (fase E5)

- **Objetivo:** Calcular finiquitos y liquidaciones con su papel de trabajo.
- **Datos que usa:** finiquitos (fecha, causa, conceptos, importes)
- **De qué depende:** nomina_trabajadores
- **Rutas:** `/nomina/finiquitos` responden 501
- **Falta:** Todo: sin cálculo ni tabla.
- **Pantallas:** Finiquitos

#### Créditos Fonacot e Infonavit — [ESQ] esqueleto (fase E5)

- **Objetivo:** Llevar por trabajador los créditos de Fonacot e Infonavit y su descuento.
- **Datos que usa:** créditos por trabajador (tipo, número, descuento, saldo)
- **De qué depende:** nomina_trabajadores, fonacot
- **Rutas:** `/nomina/creditos` responden 501
- **Falta:** Todo: sin tabla ni ruta funcional.
- **Pantallas:** Créditos por trabajador

#### Incapacidades — [ESQ] esqueleto (fase E5)

- **Objetivo:** Registrar incapacidades y su efecto en el pago.
- **Datos que usa:** incapacidades (tipo, folio, días, periodo)
- **De qué depende:** nomina_trabajadores
- **Rutas:** `/nomina/incapacidades` responden 501
- **Falta:** Todo: sin tabla ni ruta funcional.
- **Pantallas:** Incapacidades

#### Pólizas de nómina y cruces — [ESQ] esqueleto (fase E5)

- **Objetivo:** Generar la póliza de nómina y cruzar con ISN, EMA/EBA y las listas 69 y 69-B.
- **Datos que usa:** nómina del periodo, provisiones, emisiones del IMSS, listas del SAT
- **De qué depende:** nomina_trabajadores, isn, ema, efos
- **Rutas:** `/nomina/polizas` responden 501
- **Falta:** Todo: los cruces dependen de módulos que también son esqueleto.
- **Pantallas:** Póliza de nómina · Vista desde nómina de EFOS/EDOS

### Facturación

#### Emitir CFDI 4.0 — [ESQ] esqueleto (fase E6)

- **Objetivo:** Emitir CFDI de ingreso, egreso y pago con un PAC autorizado.
- **Datos que usa:** cfdi, catálogos del SAT, CSD por empresa
- **De qué depende:** sellos
- **Rutas:** `/facturacion/emitir` responden 501
- **Falta:** Todo: sin timbrado. No se declara emitido ningún comprobante hasta que exista acuse del PAC.
- **Pantallas:** Nuevo comprobante · Borradores

#### Cancelación de CFDI — [ESQ] esqueleto (fase E6)

- **Objetivo:** Cancelar comprobantes con su motivo y su acuse.
- **Datos que usa:** cfdi, acuses de cancelación
- **De qué depende:** fac_emitir
- **Rutas:** `/facturacion/cancelar` responden 501
- **Falta:** Todo: depende del timbrado.
- **Pantallas:** Cancelaciones

#### Catálogos del SAT — [ESQ] esqueleto (fase E6)

- **Objetivo:** Formas de pago, métodos, usos del CFDI, claves de producto y servicio y unidades.
- **Datos que usa:** catálogos del SAT con su vigencia
- **De qué depende:** nada
- **Rutas:** `/facturacion/catalogos` responden 501
- **Falta:** Todo: catálogos configurables con fecha de publicación.
- **Pantallas:** Catálogos

#### CSD por empresa — [ESQ] esqueleto (fase E6)

- **Objetivo:** Usar el CSD vigente de cada empresa para sellar; comparte la vigencia de E1-a.
- **Datos que usa:** certificados y llaves cifradas
- **De qué depende:** sellos
- **Rutas:** `/facturacion/csd` responden 501
- **Falta:** Todo: el .key y su contraseña se piden aquí, cifrados; nunca salen al navegador ni a la IA.
- **Pantallas:** Certificados

#### Envío por correo — [ESQ] esqueleto (fase E6)

- **Objetivo:** Enviar el CFDI y su PDF al cliente con plantilla y registro de envío.
- **Datos que usa:** comprobantes, destinatarios, bitácora de envíos
- **De qué depende:** fac_emitir
- **Rutas:** `/facturacion/correo` responden 501
- **Falta:** Todo: depende del timbrado.
- **Pantallas:** Envíos

## Orden de trabajo comprometido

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
