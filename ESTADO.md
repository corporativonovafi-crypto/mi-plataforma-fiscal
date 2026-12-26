# ESTADO · qué funciona de verdad

Generado desde `src/domain/mapa.js`, la misma fuente que el menú y la pantalla «Próximamente».

- **funciona**: el flujo principal sirve desde la pantalla y tiene prueba de dominio (con caso numérico escrito a mano cuando hay cálculo).
- **funciona básico**: el flujo principal sirve, pero queda un borde anotado en `docs/PENDIENTES.md`.
- **esqueleto**: sólo anuncia lo que hará; sus rutas responden 501. Es Nómina y Facturación, como se pidió.

Resumen: 35 funcionan · 11 funcionan básico · 13 esqueletos (59 módulos).

| Módulo | Grupo | Estado | Qué hace hoy | Qué le falta |
|---|---|---|---|---|
| Cartera de clientes (`clientes`) | Empresa | funciona | Varios RFC por contador: cartera con pendientes y alertas, cambio rápido de RFC, alta con asistente, archivar, eliminar con respaldo a 30 días, equipo por RFC y transferencia. | — |
| Moneda extranjera (`moneda`) | Fiscal | funciona | Tipo de cambio por fecha y revaluación al cierre con ganancia o pérdida cambiaria en póliza borrador. | — |
| Pagos provisionales de ISR (`pagospro`) | Fiscal | funciona | Procedimiento del artículo 14 LISR: ingresos acumulados por coeficiente de utilidad, menos PTU y pérdidas, al 30 %, menos pagos anteriores. | — |
| IA contable por instrucciones (`iacontable`) | Herramientas | funciona | Contabilizar por instrucción en español con intérprete determinista, propuesta en póliza borrador, preguntas ante ambigüedad, consentimiento por empresa y contador de consumo. | — |
| Dashboard (`dashboard`) | Empresa | funciona | Resumen del mes: pólizas, CFDI, movimientos sin contabilizar e indicadores del ejercicio. | — |
| Datos, periodos y cierre (`empresas`) | Empresa | funciona | Datos fiscales de la empresa, periodos, vista previa del cierre, cierre, reapertura y estado del ejercicio. | — |
| Catálogo de cuentas (`catalogo`) | Catálogos | funciona | Catálogo con máscara configurable, agrupador del Anexo 24, naturalezas y subcuentas. | — |
| Código agrupador SAT (`sat_catalogo`) | Catálogos | funciona | Los 1,080 códigos del Anexo 24 (RMF 2026) con su nivel y su uso. | — |
| Terceros (`terceros`) | Catálogos | funciona | Clientes y proveedores con RFC, régimen y tipo de retención de ISR. | — |
| Centros de costos (`centros`) | Catálogos | funciona | Centros de costos y proyectos para etiquetar partidas. | — |
| Cuentas bancarias (`bancos_catalogo`) | Catálogos | funciona | Cuentas bancarias de la empresa ligadas a su cuenta contable. | — |
| Mapeo de cuentas (`mapeo`) | Catálogos | funciona | Claves del motor contable a cuentas del catálogo; sin nombres fijos en el código. | — |
| Pólizas (`polizas`) | Movimientos | funciona | Pólizas con partidas, folio, estatus, reversión con contra-póliza y exportación CONTPAQi. | — |
| Capturar póliza (`captura`) | Movimientos | funciona | Captura tipo CONTPAQi por teclado: cuenta, cargo, abono, concepto y totales al vuelo. | — |
| Contabilizador (`contabilizador`) | Movimientos | funciona | Genera pólizas en borrador desde CFDI y movimientos bancarios; no duplica y es reversible. | — |
| Provisiones (`provisiones`) | Movimientos | funciona | Provisiones de ingresos, egresos y nómina con saldos acumulados y sin duplicar. | — |
| Conciliación bancaria (`conciliacion`) | Movimientos | funciona básico | Emparejar el estado de cuenta contra pólizas y CFDI, proponer pólizas y cerrar la conciliación del mes. | Entrega 2: reglas por empresa a partir de las correcciones, póliza en borrador desde el movimiento sin póliza y reporte del mes (saldo banco contra libros, partidas en tránsito) cerrable por mes. |
| CFDI (`cfdi`) | Documentos | funciona | Carga de CFDI 4.0, clasificación emitido/recibido, visor con pagos y eliminación con bitácora. | — |
| Descarga SAT (`sat`) | Documentos | funciona básico | Descarga masiva de CFDI con la e.firma del contribuyente. | La descarga exige la e.firma (.key con contraseña), el servicio del SAT y validar el acuse. No se automatiza ningún portal ni se evade captcha: la plataforma sólo encola y lee lo que el usuario descarga. |
| Estados de cuenta (`bancos`) | Documentos | funciona | Carga de estados de cuenta CSV, Excel y PDF con texto, con deduplicación por hash. | — |
| Balanza (`reportes`) | Reportes | funciona | Balanza de comprobación con saldos iniciales, cargos, abonos y cuadre. | — |
| Auxiliares (`auxiliares`) | Reportes | funciona | Auxiliar por cuenta con saldo acumulado y vínculos a CFDI y pólizas. | — |
| Libro diario (`diario`) | Reportes | funciona | Pólizas del periodo en orden cronológico. | — |
| Libro mayor (`mayor`) | Reportes | funciona | Mayor por cuenta con saldo corriente. | — |
| Estados financieros (`financieros`) | Reportes | funciona | Estado de resultados y balance general con indicadores; el periodo 13 no altera el resultado del año. | — |
| Contabilidad electrónica (`ce`) | Fiscal | funciona básico | Catálogo, balanza, pólizas y auxiliares en XML según el Anexo 24. | La validación contra el XSD oficial 1.3 requiere cargar el esquema del SAT; mientras no se cargue, el archivo se marca «sin XSD» y no se declara validado. |
| DIOT (`diot`) | Fiscal | funciona | DIOT por proveedor desde los CFDI recibidos, con layout y totales. | — |
| Importar y exportar (`herramientas`) | Herramientas | funciona | Migración desde CONTPAQi en cuatro pasos, importación de catálogo y balanza, exportación. | — |
| Respaldos (`respaldos`) | Herramientas | funciona | Respaldo por empresa sin secretos en claro y restauración verificada. | — |
| Asistente contable IA (`ia`) | Herramientas | funciona | Dos modos: preguntas sobre los datos de la empresa y asesoría fiscal que sólo cita artículos cargados. | — |
| Usuarios y bitácora (`admin`) | Administración | funciona | Usuarios por empresa con rol y bitácora de cada movimiento. | — |
| Plataforma (`plataforma`) | Administración | funciona | Panel del superadministrador: empresas, modelos de IA y estado del sistema. | — |
| Leyes fiscales (`leyes`) | Administración | funciona | Carga de leyes por artículo, con publicación, vigencia y reemplazo de versión. | — |
| Vigencia de sellos (CSD y e.firma) (`sellos`) | Cumplimiento | funciona básico | Avisar antes de que venza el certificado de sello digital o la e.firma de cada cliente, con tablero de todos. | Lectura del .cer (certificado público, sin .key), semáforo, alertas a 60/30/7 días y tablero multiempresa. |
| Bóveda de accesos (`accesos`) | Cumplimiento | funciona básico | Guardar cifrados los accesos de cada empresa (IMSS, Infonavit, ISN, Fonacot, CIEC) con permiso propio y bitácora. | Permiso «ver_accesos», revelado con reautenticación, ocultado a los 30 s y registro en bitácora de cada consulta. |
| Expediente mensual (`expediente`) | Cumplimiento | funciona básico | Constancia de Situación Fiscal y opiniones de cumplimiento del SAT, IMSS e Infonavit, mes por mes. | Carga del PDF, extracción de datos clave, historial y alertas por mes faltante, opinión negativa o cambio de régimen o domicilio. |
| Buzón Tributario y buzón IMSS (`buzones`) | Cumplimiento | funciona básico | Registrar a mano las notificaciones recibidas y calcular su plazo de respuesta en días hábiles. | Calendario de días inhábiles configurable, cálculo del vencimiento y alertas. Los portales no se automatizan. |
| Fonacot (`fonacot`) | Cumplimiento | funciona básico | Guardar el expediente del centro de trabajo (registro y constancia) y enlazar el portal. | Los créditos por trabajador viven en Nómina, que también es esqueleto. |
| EFOS y EDOS (listas 69 y 69-B) (`efos`) | Cumplimiento | funciona básico | Cruzar los CFDI emitidos y recibidos contra las listas del SAT y avisar al cargar un comprobante de un RFC listado. | Carga de los CSV oficiales, cruce por empresa, situación del RFC, montos afectados, pólizas ligadas y reporte en Excel. |
| Depreciación de activos fijos (`depreciacion`) | Fiscal | funciona | Depreciar cada activo por ejercicio con su tasa, alimentar el cierre y la anual. | Tabla de tasas por tipo de bien, cálculo por ejercicio y póliza en borrador. |
| Pérdidas fiscales (`perdidas`) | Fiscal | funciona | Controlar la pérdida por ejercicio de origen, actualizarla con INPC y amortizarla con aviso de caducidad a 10 años. | Actualización con INPC, amortización por ejercicio, saldo pendiente y alerta de caducidad. |
| Saldos a favor y pago de lo indebido (`saldosfavor`) | Fiscal | funciona | Seguir cada saldo a favor desde su origen hasta su destino: acreditamiento, compensación o devolución. | Reglas configurables con fundamento, actualización, alertas de prescripción y póliza sugerida. |
| CUFIN y CUCA (`cufin`) | Fiscal | funciona | Llevar la cuenta de utilidad fiscal neta y la de capital de aportación con su actualización. | Actualización con INPC, saldo a cualquier fecha y papel de trabajo exportable. |
| Impuesto sobre nómina (`isn`) | Fiscal | funciona básico | Calcular el ISN por estado con la tasa vigente y dejar la provisión en borrador. | Tabla de tasas por estado y año, papel de trabajo mensual y póliza de provisión. |
| Emisiones EMA y EBA (`ema`) | Fiscal | funciona básico | Importar las emisiones del IMSS por registro patronal y cruzar cuotas contra lo provisionado y pagado. | Importación de los archivos de emisión, resumen por rama y diferencias contra contabilidad. |
| Actividades vulnerables (`pld`) | PLD | funciona | Detectar operaciones que rebasan los umbrales de identificación y aviso, y llevar el expediente del cliente. | Umbrales configurables, detección y acumulación por cliente, expediente de identificación, calendario de avisos y registro del acuse. El aviso se presenta a mano en el portal. |
| Trabajadores y expediente (`nomina_trabajadores`) | Nómina | esqueleto | Expediente del trabajador con sus datos de nómina y sus documentos. | Todo: el bloque de nómina es esqueleto. Sólo se documenta el modelo de datos. |
| Altas, bajas y salario (`nomina_altas`) | Nómina | esqueleto | Registrar altas, bajas y modificaciones de salario con seguimiento del acuse del IDSE. | Todo: sin tabla ni ruta funcional. El IDSE se opera en su portal, aquí sólo se registra el acuse. |
| Contratos (`nomina_contratos`) | Nómina | esqueleto | Plantillas de contrato y contrato firmado por trabajador. | Todo: modelo de datos documentado, sin pantalla funcional. |
| Nómina firmada (`nomina_firmada`) | Nómina | esqueleto | Recibos timbrados y carga del recibo firmado por el trabajador. | Todo: depende de timbrado, que también es esqueleto. |
| Finiquitos y liquidaciones (`nomina_finiquitos`) | Nómina | esqueleto | Calcular finiquitos y liquidaciones con su papel de trabajo. | Todo: sin cálculo ni tabla. |
| Créditos Fonacot e Infonavit (`nomina_creditos`) | Nómina | esqueleto | Llevar por trabajador los créditos de Fonacot e Infonavit y su descuento. | Todo: sin tabla ni ruta funcional. |
| Incapacidades (`nomina_incapacidades`) | Nómina | esqueleto | Registrar incapacidades y su efecto en el pago. | Todo: sin tabla ni ruta funcional. |
| Pólizas de nómina y cruces (`nomina_polizas`) | Nómina | esqueleto | Generar la póliza de nómina y cruzar con ISN, EMA/EBA y las listas 69 y 69-B. | Todo: los cruces dependen de módulos que también son esqueleto. |
| Emitir CFDI 4.0 (`fac_emitir`) | Facturación | esqueleto | Emitir CFDI de ingreso, egreso y pago con un PAC autorizado. | Todo: sin timbrado. No se declara emitido ningún comprobante hasta que exista acuse del PAC. |
| Cancelación de CFDI (`fac_cancelar`) | Facturación | esqueleto | Cancelar comprobantes con su motivo y su acuse. | Todo: depende del timbrado. |
| Catálogos del SAT (`fac_catalogos`) | Facturación | esqueleto | Formas de pago, métodos, usos del CFDI, claves de producto y servicio y unidades. | Todo: catálogos configurables con fecha de publicación. |
| CSD por empresa (`fac_csd`) | Facturación | esqueleto | Usar el CSD vigente de cada empresa para sellar; comparte la vigencia de E1-a. | Todo: el .key y su contraseña se piden aquí, cifrados; nunca salen al navegador ni a la IA. |
| Envío por correo (`fac_correo`) | Facturación | esqueleto | Enviar el CFDI y su PDF al cliente con plantilla y registro de envío. | Todo: depende del timbrado. |

## Pantallas y funciones que no son módulo del mapa

| Pantalla / función | Estado | Nota |
|---|---|---|
| Visor de CFDI | funciona | Árbol Recibidos/Emitidos, vistas guardadas, filtros por fecha y columna, edición en masa, ZIP, asociación, vista preliminar, PDF, expediente, EFOS con Excel y validación estructural. La barra no tiene botones deshabilitados. |
| IVA en flujo de efectivo | funciona | Reporte por mes con IVA trasladado, acreditable, retenido y pendiente de cobro o pago. |
| Conciliación → póliza | funciona | Aceptar una propuesta amarra el movimiento y propone la póliza en **borrador** con las reglas del Contabilizador; la pantalla dice el número de póliza o el aviso si falta el mapeo de cuentas. El reporte banco vs libros está en *Reporte del mes*. |
| Descarga masiva con e.firma | funciona básico | Guarda la e.firma cifrada, firma la solicitud (RSA-SHA1), verifica ante el SAT y descarga e importa paquetes sin duplicar UUID. **No se ha probado con una e.firma real**: la respuesta del SAT se muestra tal cual. |
| Alertas al entrar | funciona | Sellos por vencer o vencidos, opinión negativa, buzón con plazo, aviso PLD pendiente, conciliación pendiente y expediente del mes anterior incompleto, con la pantalla a la que hay que ir. |
| Expediente | funciona | Mes por mes y vista anual de los doce meses; el PDF adjunto se descarga desde la tabla. |
| Días inhábiles y revocación de accesos | funciona | En Cumplimiento, para el superadministrador. |

## Otros documentos

- `docs/REVISION_GLOBAL.md`: qué necesita producción (Vercel + Neon + Supabase), recorrido del contador paso a paso y lista priorizada de lo que falta.
- `docs/DECISIONES.md`: decisiones tomadas sin el usuario y por qué.
- `docs/PENDIENTES.md`: lo que no está terminado.
- `SUBIR_A_GITHUB.md`: lista completa de archivos del ZIP y variables de entorno.

## Lo que tiene que cargar usted (nada de esto viene en el código)

| Dato | Dónde se carga | Para qué sirve | Sin él qué pasa |
|---|---|---|---|
| Catálogo de códigos agrupador del SAT (CSV del Anexo 24) | Administración → Código agrupador SAT | Catálogo SAT por omisión y validación de agrupadores | El catálogo SAT de un RFC nuevo sale vacío |
| XSD de Contabilidad Electrónica 1.3 | Contabilidad electrónica → Esquemas XSD | Revisar catálogo, balanza, pólizas y auxiliares (raíz, namespace, atributos, tipo, longitud, patrón y cardinalidad) | El XML se genera y descarga marcado «sin XSD»; la revisión no es el validador XSD completo |
| Textos oficiales de leyes | Herramientas → Leyes fiscales | Fundamento de las respuestas de la IA | La IA contesta sin fundamento citado |
| Valor de la UMA | Administración → Índices (clave UMA) | Umbrales de PLD | El cálculo de PLD se detiene con «No hay valor de la UMA» |
| INPC por mes | Administración → Índices (clave INPC, AAAA-MM) | Actualización de pérdidas fiscales, saldos a favor y CUCA | Se aplica factor 1 y se avisa en el resultado |
| Tarifas de ISN por estado | ISN (superadministrador) | Cálculo del impuesto sobre nómina | El cálculo se detiene con «No hay tarifa vigente» |
| Umbrales de PLD en UMA | PLD (superadministrador) | Actividades vulnerables | La detección se detiene con «No hay umbral cargado» |
| Listas 69 y 69-B (EFOS/EDOS) | Cumplimiento (superadministrador) | Cruce con CFDI y Excel del cruce | El cruce sale en cero |
| e.firma (.cer, .key y contraseña) | Descarga SAT | Firmar, verificar y descargar paquetes | No se puede firmar; sólo se guarda la solicitud |
| Constancia de Situación Fiscal del cliente (PDF) | Asistente Agregar RFC, paso 1 | Llenar RFC, razón social, régimen y código postal | Se capturan a mano (el lector avisa qué faltó) |
| Coeficiente de utilidad / declaración anual | Pagos provisionales → declaración anual | Coeficiente del siguiente ejercicio y PTU | Se captura a mano o se pide |

## Reglas que se respetan en todo el proyecto

1. Sólo datos ficticios: RFC `XAXX010101000`, empresas «FICTICIA», proveedores «FICTICIO».
2. Fechas en DD/MM/AAAA en pantalla; dinero en centavos enteros.
3. Pólizas automáticas siempre en borrador: la IA, la depreciación, la revaluación, la baja de activos, la conciliación y las provisiones proponen; nunca contabilizan solas.
4. Nada se automatiza contra portales del SAT, IMSS, Infonavit, Fonacot, estatales ni el SPPLD; no se evade captcha.
5. Secretos cifrados con `APP_SECRET`: llaves de IA, contraseñas de la bóveda y la e.firma.
6. Cada RFC está aislado: un usuario sólo ve los RFC donde tiene acceso y cada consulta filtra por empresa.
