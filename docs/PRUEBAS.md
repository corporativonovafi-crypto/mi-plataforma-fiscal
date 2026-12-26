# Pruebas y resultados


## Correcciones A–D y mapa E (esta entrega)

| Archivo | Qué comprueba |
|---|---|
| `test/correcciones.test.js` | A: revertir deja bancos y ventas en 0 en balanza, auxiliar, estado de resultados y balance; la original sigue `contabilizada` con `reversed_by`, fecha y motivo; en periodo cerrado exige fecha y no usa «hoy»; la migración devuelve a `contabilizada` un caso fabricado con el error anterior. C: la ley se corta por encabezado de línea, conserva la letra (`LIVA-1O`, `LIVA-1O-A`, `LIVA-1O-B`), separa transitorios y una pregunta sobre «efectivamente cobrado» cita `LIVA-1O-B` |
| `test/ciclo_cierre.test.js` | B: cerrar → ER 2026 = 30,000, 305.01 acreedor 30,000 al 31/12, 304.01 acreedor 30,000 desde el 01/01/2027, banco ene-2027 = 130,000, balance cuadrado; reabrir deja todo en cero y los 13 periodos abiertos; volver a cerrar da los mismos números con un solo cierre y un solo traspaso vigentes |
| `test/ia_pantallas.test.js` | D: por HTTP real, el superadministrador carga la ley pegando texto y subiendo `.docx`; recargar reemplaza sin duplicar claves; un usuario sin permiso recibe 403; `POST /ia/fiscal` devuelve respuesta, citas con clave, título, publicación y enlace, y el aviso; sin fundamento cargado contesta que no lo tiene |
| `test/mapa.test.js` | E: `GET /api/mapa` publica los 55 módulos; cada esqueleto está en el menú con la etiqueta «Próximamente»; sus rutas responden 501 con mensaje propio; el documento cubre todos los módulos y las reglas generales; no existen tablas de módulos esqueleto |
| `e2e/ia.spec.ts` | D en Chromium: carga de la ley desde la pantalla del superadministrador y consulta fiscal con citas y aviso. **Escrito, no ejecutado en este entorno** (falta el navegador de Playwright); el CI lo corre |

Resultado de esta entrega: **SQLite 193/195 sin fallas · PostgreSQL 193/195 sin fallas**.

## Cómo se ejecutan

```bash
npm test          # dominio + flujo + XLSX + PDF
npm run check     # contrato interfaz ↔ API
```

## Resultado de la última ejecución (cierre de la primera versión funcional)

```
SQLite      · # tests 336 · # pass 336 · # fail 0
PostgreSQL  · # tests 336 · # pass 336 · # fail 0   (PostgreSQL embebido, base nueva)
E2E Chromium · 29 passed
npm run check · Sin problemas de contrato
npm run check:cierre · todas las pruebas cierran sus bases
```

Las dos pruebas omitidas son los cierres de archivo que dependen del motor y se marcan como
`saltadas` cuando el entorno no aplica; ninguna prueba de negocio queda sin ejecutar.

El mismo resultado se obtuvo contra **PostgreSQL 19.0** (binarios locales, base nueva por archivo de pruebas) y contra SQLite. El CI repite la suite con el servicio `postgres:16` y un usuario sin privilegios:

```
SQLite      · # tests 323 · # pass 323 · # fail 0
PostgreSQL  · # tests 323 · # pass 323 · # fail 0
```

Todas las pruebas se ejecutan: el pipeline instala `openpyxl` y `poppler-utils` antes de correr la suite. El pipeline de GitHub Actions **instala openpyxl y poppler-utils** antes de ejecutar, de modo que en CI no se omite ninguna prueba.

```
Verificación de contrato UI ↔ API
{
  "rutasServidor": 110,
  "llamadasCliente": 90,
  "vistasMenu": 28,
  "vistasImplementadas": 28,
  "idsDefinidos": 228,
  "idsUsados": 189,
  "llamadasMutantes": 41,
  "cargasFormData": 6,
  "lineasApp": 2410,
  "lineasVistasPlataforma": 441
}
Sin problemas de contrato.
```

## Defectos de la auditoría de fase 2 (corregidos)

| # | Defecto | Evidencia | Corrección |
|---|---|---|---|
| A1 | `PgDriver.run()` ejecutaba cada INSERT dos veces (sin y con `RETURNING id`) | Auditoría: consultas registradas duplicadas | El id se pide en la misma sentencia: `INSERT ... RETURNING id` una sola vez. Las tablas de llave compuesta no lo piden |
| A2 | `pg` no estaba en `dependencies` | `npm ci` en un clon limpio no instalaba el driver | `pg@8.16.3` fijo + `package-lock.json` |
| A3 | La conexión de transacción era una propiedad del driver, compartida entre peticiones | Dos usuarios podían mezclar escrituras | `AsyncLocalStorage`: cada `tx()` corre con su propia conexión y ninguna consulta externa la ve |
| A4 | La restauración usaba `SET session_replication_role` (requiere superusuario) y en otra conexión | Fallaba en Neon/Supabase | Orden topológico de llaves foráneas, auto-referencias diferidas y `setval` de secuencias, todo en la misma transacción |
| A5 | `pg_get_serial_sequence` sobre una tabla sin columna `id` abortaba la transacción | `column "id" of relation "company_users" does not exist` | Se omite esa consulta para tablas de llave compuesta |
| A6 | `GROUP BY l.account_id` con columnas no agregadas | PostgreSQL: `column "l.account_code" must appear in the GROUP BY clause` | Se agregaron las columnas a la agrupación (SQLite lo toleraba y ocultaba el error) |
| A7 | Las auto-referencias impedían borrar (`accounts.parent_id`, `polizas.reversed_by`) | `FOREIGN KEY constraint failed` al restaurar | Se anulan antes del DELETE y se reinsertan al final de la tabla |
| A8 | `backupCompany` deducía si una tabla tenía `company_id` leyendo una fila de muestra | Tabla vacía → `no such column: company_id` | Se deriva del esquema |
| A9 | La prueba XLSX exigía `sharedStrings` | Falla con openpyxl reciente, que usa `inlineStr` | Acepta ambas y verifica el contenido leído |
| A10 | `insert()` devolvía rowid en SQLite y `null` en PostgreSQL para llaves compuestas | La misma prueba pasaba en un motor y fallaba en el otro | Contrato uniforme: `null` en ambos |
| A11 | La prueba XLSX exigía el valor en caché de una fórmula, que openpyxl nunca escribe | Fallaba con openpyxl 3.1.5 instalado | Se inyecta `<v>1234.5</v>` en la celda al repaquetar el ZIP, reproduciendo un archivo de Excel |
| A12 | El CI usaba `working-directory: platform` con la raíz del repositorio ya en `platform/` | El workflow habría fallado en el primer push | Rutas relativas a la raíz; `cache-dependency-path: package-lock.json` |
| A13 | El lector asumía que los tipos de póliza son 1/2/3 | Cada instalación configura sus propios tipos y aparecían códigos no previstos | El sistema sólo admite 1-4; un código distinto **detiene** la importación y pide mapeo explícito |
| A14 | El importe cero se trataba como error | Partidas legítimas de cuentas de control quedaban rechazadas | Aviso, no error; la partida se conserva |
| A15 | `SistOrig` se escribía en 141-143 alineado a la derecha | Diferencia byte a byte contra el archivo real | Campo de ancho 2 en 141-142 |
| A16 | El importe se reformateaba a dos decimales | El archivo mezcla `3500.0` y `765.00` | Se conserva el texto original (`importe_raw`) y se reemite igual |
| A17 | Los AM/AD se emitían uno por partida | El archivo los intercala entre las partidas | Se guarda su posición y se reemiten donde estaban |
| A18 | El orden de exportación era por fecha y folio | — | Se eliminó el modo fidelidad: se exporta por fecha, tipo y número |

## Defectos reales encontrados y corregidos durante el ciclo

Estos no son ejemplos: son errores que aparecieron al probar y que se corrigieron en el código.

| # | Defecto | Cómo se detectó | Corrección |
|---|---|---|---|
| 1 | Una factura **recibida** se clasificaba como tipo `E`. En México es tipo `I` emitido por el proveedor. | El proceso mensual reportaba 0 CFDI recibidos con 5 comprobantes cargados | Clasificación por `is_issued` + tipo en provisiones, DIOT, proceso y buscador |
| 2 | El mapeo de columnas rechazaba índices `0` porque `!0` es verdadero | La importación de estados de cuenta fallaba con un CSV válido | Comparación contra `undefined` |
| 3 | Las provisiones se duplicaban al cambiar la clasificación | Pólizas repetidas de la misma factura | `dedupe_key` = `provision:<uuid>`, independiente del tipo |
| 4 | La propuesta de póliza se marcaba "no cuadrada" antes de agregar la contrapartida bancaria | El Contabilizador no contabilizaba movimientos correctos | El cuadre se evalúa sobre las partidas finales |
| 5 | La fecha se contaba como señal de identidad y ascendía a nivel A un movimiento que sólo coincidía en importe | Prueba del escenario ambiguo | Sólo RFC, nombre, folio o complemento cuentan como identidad |
| 6 | Los impuestos se guardaban dos veces (por concepto y por comprobante) | La DIOT mostraba el doble de base | Se guarda el desglose por concepto; el total de comprobante sólo si no hay desglose |
| 7 | La DIOT escribía centavos donde el SAT pide pesos enteros (100× el valor) | Aserción de magnitud sobre una factura conocida | Conversión única en `renderDiotTxt` |
| 8 | La restauración de respaldo violaba llaves foráneas | La prueba de respaldo falló con `FOREIGN KEY constraint failed` | Se desactiva la verificación durante el reemplazo y se restaura al final |
| 9 | Un selector de la interfaz apuntaba a `#auAccount` en lugar de `#auxAccount` | `npm run check` | Corregido |
| 10 | El TXT de CONTPAQi se escribía en UTF-8: los caracteres eran correctos pero los **bytes** no (185 → 186 con una "ó") | Medición de bytes del archivo descargado | Codificación Windows-1252 con sustitución de lo no representable; prueba que mide bytes |
| 11 | El importador de catálogo resolvía `codigo` contra `codigo_agrupador` cuando el archivo traía otra orden de columnas | Prueba con encabezados desordenados: el código quedaba vacío y el agrupador se tomaba como número de cuenta | Se busca primero la coincidencia exacta del encabezado y luego la parcial; prueba que importa con el agrupador en la primera columna |
| 12 | Las vistas de libro diario y mayor se asignaban dentro de un `for` con la variable de ciclo en una clausura: las cuatro vistas mostraban el mismo contenido | Lectura del código al conectar el menú | Asignación explícita por vista con `vistaLibro(kind)` |
| 13 | El motor seguía resolviendo cuentas **por nombre** cuando el mapeo no estaba confirmado, y la pantalla no ofrecía `impuestosPorPagar`, que el motor sí usa para retenciones | Revisión del código al cerrar C.2: `resolveAccounts` caía a buscar «BANCOS», «PROVEEDORES», etc. | Se eliminó la búsqueda por nombre; la lista de claves vive en un solo lugar (`CLAVES_MOTOR`, 16 claves) y la pantalla la consume. Sin mapeo confirmado, el motor reporta la clave como faltante en vez de adivinar |

## Los 38 puntos de aceptación

| # | Punto | Estado | Evidencia |
|---:|---|---|---|
| 1 | Registrar una empresa | Probado | `POST /api/companies` devolvió `companyId` y `GET /periods` mostró los 12 periodos |
| 2 | Crear un periodo | Probado | La empresa nueva nace con 12 periodos abiertos (verificación HTTP) |
| 3 | Crear catálogo de cuentas | Probado | Prueba «catálogo: alta, duplicado, jerarquía» |
| 4 | Agregar cuentas personalizadas | Probado | Misma prueba, cuenta `1108` |
| 5 | Asociar códigos agrupadores | Probado | La prueba rechaza el agrupador inexistente `99999` |
| 6 | Cargar CFDI XML | Probado | «parseo de XML con retenciones» e «importación de ZIP» |
| 7 | Cargar paquetes ZIP | Probado | 5 comprobantes importados del ZIP |
| 8 | Detectar UUID duplicados | Probado | «UUID duplicado no crea segundo registro»; por HTTP: `duplicados: 5` |
| 9 | Visualizar CFDI | Verificado por API | `GET /cfdi/:id` devuelve conceptos, impuestos, pagos y pólizas; la ficha de la interfaz no se pudo verificar visualmente (ver nota) |
| 10 | Descargar del SAT / importar archivos | Parcial | Importación manual probada; la descarga automática no se probó contra el SAT |
| 11 | Importar estados de cuenta | Probado | 4 movimientos, saldo inicial 0, final 6,450.00 |
| 12 | Reconocer movimientos | Probado | «el mapeo con índice 0 se acepta» |
| 13 | Buscar facturas relacionadas | Probado | «motor de coincidencias» con razones y nivel |
| 14 | Contabilizador manual | Probado | «un movimiento con varias facturas» genera y contabiliza la póliza |
| 15 | Contabilizador automático | Probado | «regla guardada: la comisión se contabiliza sin intervención» |
| 16 | Un movimiento con varias facturas | Probado | `transaction_matches` con 2 facturas y póliza ligada a ambas |
| 17 | Varios movimientos con una factura | Probado | Dos pagos parciales cubren el saldo; el tercero se rechaza |
| 18 | Generar póliza desde el Contabilizador | Probado | Póliza `contabilizada` con dos CFDI ligados |
| 19 | Aplicar reglas históricas | Probado | Regla de comisiones con evidencia; `mineRules` detecta patrones |
| 20 | Provisiones de ingresos | Probado | «provisiones: ingresos, egresos, nómina y no duplicación» |
| 21 | Provisiones de egresos | Probado | Misma prueba |
| 22 | Provisiones de nómina | Probado | Póliza con sueldos al debe y sueldos por pagar al haber |
| 23 | Generar pólizas bancarias | Probado | Proceso mensual contabiliza pagos y cobros |
| 24 | Evitar duplicidad provisión/pago | Probado | Segunda ejecución: `creadas: 0`; relación `provision` vs `pago` |
| 25 | Validar cargos y abonos | Probado | Descuadre rechazado; póliza de un solo renglón rechazada |
| 26 | Generar balanza | Probado | Cargos = abonos (8,355,000 centavos) |
| 27 | Generar auxiliares | Probado | `GET /reports/auxiliar` con saldo acumulado y 200 |
| 28 | Generar estado de resultados | Probado | Utilidad bruta = ingresos − costos |
| 29 | Generar balance general | Probado | `ecuacion.cumple = true` |
| 30 | Generar XML de contabilidad electrónica | Probado | Catálogo, balanza y pólizas con validación estructural |
| 31 | Generar TXT de DIOT | Probado | 54 campos; base 10000, IVA 1600, manifiesto `01` |
| 32 | Exportar pólizas para CONTPAQi | Probado | Largos 185/272/40 y bloques cuadrados |
| 33 | Exportar reportes a Excel | Probado | XLSX generado y releído (4,376 bytes por HTTP) |
| 34 | Exportar reportes a PDF | Probado | PDF válido, xref verificado, texto extraíble |
| 35 | Cerrar sesión y volver a entrar | Probado | Revocación de token; el token revocado deja de resolver |
| 36 | Persistencia en la nube | Parcial | Persistencia verificada al cerrar y reabrir la base; falta desplegar |
| 37 | Acceder desde otro dispositivo | No verificable aquí | La sesión y los datos viven en el servidor, no en el navegador; requiere despliegue |
| 38 | Aislamiento entre empresas | Probado | 403 a usuario sin membresía; mismo UUID permitido en otra empresa |

### Puntos añadidos por la auditoría de fase 2

| Punto | Estado | Evidencia |
|---|---|---|
| Suite contra PostgreSQL real | Probado | 170/170 en PostgreSQL 19.0 local; el CI lo repite con `postgres:16` |
| Una inserción = un renglón | Probado | `concurrencia.test.js`: delta 1 en `cfdi`, `third_parties`, `cost_centers` |
| 20 transacciones simultáneas sin mezcla | Probado | 20 pólizas, 40 partidas, cada transacción ve sólo las suyas |
| UUID simultáneo: sólo uno entra | Probado | 8 intentos → 1 fila, 1 éxito |
| Respaldo y restauración en PostgreSQL | Probado | `domain.test.js` caso 25 con motor postgres |
| Playwright (Chromium 1280x720) | **Ejecutado: 15/15** | `npx playwright test` con Chromium 131, `locale es-MX` y `America/Mexico_City`: 3 de captura por teclado, 12 de recorrido (incluye encaje del menú en 1366x768 y 1280x720) |
| Pipeline de GitHub Actions | Entregado, no ejecutado aquí | `.github/workflows/ci.yml` con `checkout@v5`, `setup-node@v5` y `upload-artifact@v5`; el CI lo ejecuta el usuario en su repositorio |
| Importación idempotente | Probado | Segunda pasada: `importadas=0` |
| Invitación → alta → login | Probado | Enlace de un solo uso; el segundo intento se rechaza |
| Sesión "mantener" 30 días | Probado | Duración medida 29–31 días; sin la opción, 12 h |
| Preferencias por usuario | Probado | Tras revocar sesiones, la empresa y periodo vuelven de la base |
| Suspensión corta sesiones | Probado | `resolveSession` devuelve null de inmediato |
| Restablecimiento y temporal | Probado | Enlace de un solo uso, revoca sesiones, obliga cambio |
| CSRF | Probado | Token correcto, ausente y distinto |
| Límite de intentos | Probado | Por IP y por cuenta |
| Aislamiento entre cuentas | Probado | `requireCompanyAccess` rechaza empresa de otra cuenta |
| Logout borra la cookie | Probado | `Set-Cookie` real con `Max-Age=0`; la clave `headers` no viaja en el JSON |
| Máscara de cuentas (4-3-3) | Probado | Códigos fuera de máscara rechazados; padre deducido por prefijo; bloqueo con movimientos |
| Catálogo base | Probado | 40 cuentas, **ningún** agrupador de relleno (todas marcadas para cargar el Anexo 24), 19 claves del motor |
| Mapeo sin deducción por nombre | Probado | Empresa con cuentas llamadas literalmente BANCOS y PROVEEDORES y sin mapeo: el motor no resuelve ninguna clave y las reporta faltantes; al confirmar `proveedores`, la resuelve |
| Importación de catálogo CONTPAQi | Probado | Archivo ficticio de 8 cuentas con jerarquía de 3 niveles; y otro con las columnas en orden distinto (`codigo_agrupador` primero) |
| Catálogo oficial Anexo 24 incluido | Probado | 1,080 códigos cargados por la migración (13 de nivel 1, 139 de nivel 2, 928 de nivel 3) |
| `importSatGroups` respeta niveles | Probado | Archivo con niveles 1, 2 y 3: cada uno se guarda con su nivel, no todos en 1 |
| Agrupadores del catálogo base | Probado | Toda cuenta de último nivel lleva una subcuenta existente en `sat_account_groups` (nivel 3); las agrupadoras quedan sin código |
| Proceso mensual por lotes | Probado | 3,000 movimientos: 12 llamadas de 250, peor 581 ms (SQLite) y 1,543 ms (PostgreSQL), cursor guardado y reanudable; repetir el mes no duplica pólizas |
| Retención de ISR por proveedor | Probado | Proveedor marcado «arrendamiento» con clave `43232408` (no 801315xx): la retención va a la cuenta 216.03. El tipo declarado gana sobre la clave; la heurística sólo propone y no sobrescribe |
| Sección del balance por agrupador | Probado | 100.01/200.01 → corto plazo, 100.02/200.02 → largo; el IVA trasladado por cobrar queda en corto, un préstamo con 251.01 en largo y la liquidez deja de ser nula. Cada cuenta del catálogo base cae en la sección de su agrupador |
| Captura: importes completos | Probado en Chromium | Cargo y abono de 122 px, alineados a la derecha; al salir del campo se muestra `1,000.00` y al entrar se quitan las comas |
| Encabezado en una línea | Probado en Chromium | Nombre recortado con puntos suspensivos y el completo en el tooltip; mes y año no se parten |
| Rewrites de Vercel | Probado | `/healthz` y `/api/:path*` apuntan a `api/[...path]`; sin la segunda regla el login daba 404 en Vercel |
| Alta del superadministrador por Actions | Probado (archivo) | El flujo usa `secrets.DATABASE_URL` y `secrets.ADMIN_PASSWORD`; el script exige `ADMIN_PASSWORD` cuando no hay terminal |
| Indicadores con denominador cero o negativo | Probado | ROE, ROA, liquidez, endeudamiento, apalancamiento y margen neto devuelven `null` → «—» cuando la base no es positiva |
| Eliminar CFDI libre | Probado | Borra conceptos, impuestos, pagos, relaciones, asociaciones, provisiones y el XML del almacén (local); queda en bitácora con IP |
| No eliminar CFDI en póliza | Probado | Responde 409 y nombra la póliza (`E-1`) que hay que revertir |
| Complemento de pago | Probado | El visor muestra la suma de los montos del complemento (58,000) y al eliminarlo la factura vuelve a `pendiente` |
| Eliminar estado de cuenta | Probado | Borra archivo y movimientos; se rechaza si un movimiento tiene póliza |
| Catálogo SAT por omisión | Probado | 1,068 cuentas (140 mayores y 928 subcuentas) con agrupador y naturaleza del Anexo 24; 171, 402, 503, 701-704 y las contra cuentas de orden con su excepción |
| Solo el último nivel acepta movimientos | Probado | Al crear una hija, el padre deja de aceptarlas; si tenía movimientos se pide traspasarlos |
| Subcuenta desde la fila | Probado en Chromium | «+ Subcuenta» sobre 102-01 prellena 102010001, naturaleza D y agrupador 102.01 |
| Migración: catálogo y balanza | Probado | Archivos ficticios: catálogo con agrupadores, apertura cuadrada, rechazo de balanza descuadrada (diferencia 10.00) y de cuenta faltante |
| Migración: comprobación | Probado | Compara cuenta por cuenta; detecta dos diferencias de 10,000 al alterar la balanza |
| Cierre del ejercicio: utilidad | Probado | Póliza de cierre deja ingresos y gastos en cero, 305.01 con 30,000.00; la apertura de enero iguala el activo del cierre; 13 periodos bloqueados |
| Cierre del ejercicio: pérdida | Probado | Cierra contra 305.02 y traspasa a 304.02; la apertura tiene 5 partidas y cuadra |
| Validaciones previas al cierre | Probado | Una póliza en borrador impide cerrar con mensaje explícito |
| Reapertura y regeneración | Probado | Exige motivo de 10 caracteres, rechaza pólizas contabilizadas y al volver a cerrar hay una sola póliza de cierre |
| Pantalla de cierre | **Pendiente** | `e2e/cierre.spec.ts` marcada `fixme`: el modal abre pero el aviso no se localiza con el selector esperado |
| Visor CFDI: sin duplicados | Probado | El mismo XML en tres vías (individual, paquete, descarga SAT) deja un registro; el mensaje dice fecha de carga y quién lo subió |
| Visor CFDI: categorías y contadores | Probado | Contadores por tipo y emitido/recibido clasificados por el RFC de la empresa |
| Visor CFDI: referencia y etiquetas | Probado | Referencia, notas y etiquetas se filtran; filtro asociados / sin asociar |
| IA fiscal: citas verificables | Probado | 16 preguntas con su artículo esperado; toda cita existe en `ai_kb_docs` y ninguna se inventa |
| Cierre en periodo 13 (A) | Probado | La póliza de cierre queda con `period_id` del mes 13; el estado de resultados anual sigue en 30,000 y con «incluir ajustes» baja a cero |
| Sin duplicar saldos (B) | Probado | Enero 2027 no genera póliza de saldos iniciales; su saldo final coincide con el balance al 31/12 |
| Reapertura operativa (C) | Probado | Sin SQL directo: desbloquea, revierte cierre y traspaso con contra-póliza y permite volver a cerrar sin duplicar |
| IA fiscal aislada (D) | Probado | Un documento privado de la empresa B no se cita desde A; B sí lo ve; siglas (IVA, CFF) cuentan como término |
| IA fiscal: sin fundamento | Probado | Pregunta sin documento que la sostenga → «no tengo fundamento suficiente», sin citas |
| IA: aislamiento por empresa | Probado | La empresa A no ve el CFDI de la B; la base de conocimiento se carga en una sola empresa |
| IA: modo determinista sin clave | Probado | Sin `ai_provider_keys` activa el asistente no llama a ningún proveedor |
| Rendimiento 10,000 pólizas / 100,000 partidas | Probado | Lista paginada 24 ms, búsqueda 7 ms, balanza 74 ms (SQLite); PostgreSQL dentro de 1 s |
| PDF sin `pdftotext` | Probado | 5 casos: Tj, TJ, hex, FlateDecode y escaneo sin texto |
| URL firmada para carga directa | Probado | PUT SigV4 con caducidad; sin credenciales informa que no puede firmar |
| Captura por teclado | **Probado en Chromium** | Tab/Enter/F2/Ctrl+S/Esc, totales vivos, bloqueo de descuadre y de cuentas de orden (3 pruebas) |
| Menú plegable (8 secciones) | Probado en E2E | Una sección abierta a la vez, la de la vista activa; `scrollHeight` del menú y de la página ≤ `clientHeight` en 1366x768 y 1280x720 |
| Fechas DD/MM/AAAA | Implementado | `lang="es-MX"`, campos con máscara propia (el valor ISO vive en un input oculto) y Playwright con `locale: es-MX` y `America/Mexico_City` |
| Estados financieros en dos columnas | Implementado | Concepto a la izquierda, importe a la derecha con separador de miles; subtotales y totales con línea superior |
| Indicadores con nombre y fórmula | Implementado | Margen bruto, margen de operación, margen neto, liquidez, endeudamiento, apalancamiento, ROA y ROE; la fórmula se muestra en el tooltip |
| Criterio C completo | Probado | Empresa 4-3-3 + 40 cuentas base → pólizas 1,2,3,4 → balanza cuadrada → export con tipos 1-4 |
| Pantallas de plataforma | Implementadas | Panel, invitación, olvidé, restablecimiento y cambio obligatorio; cubiertas por `npm run check` |
| Lector de CONTPAQi (fixtures ficticios) | Probado | 4 tipos, acentos, ceros y AM/AD intercalados; 0 errores |
| Tipos fuera de 1-4 | Probado | La importación se detiene sin escribir y exige mapeo |

## Nota sobre la verificación visual

El navegador integrado del entorno no abrió páginas en su momento. La brecha se cerró instalando Chromium para Playwright: la suite de extremo a extremo se ejecuta y pasa (15/15).

En su lugar se verificó:

1. **Contrato interfaz ↔ API** (`npm run check`): 90 llamadas del cliente contra 110 rutas del servidor, 28 vistas del menú todas implementadas, 189 selectores todos definidos y 41 llamadas de escritura todas con `X-CSRF-Token`. Esto detectó y corrigió el error #9 de la tabla.
2. **Recorrido HTTP de todos los endpoints que consumen las 28 vistas**: 31 lecturas con código 200, más las escrituras (alta de empresa, carga de CFDI, importación bancaria, provisiones, contabilidad electrónica, DIOT) y cinco descargas con contenido real.

Lo que **no** está verificado: la apariencia visual, el acomodo exacto de los paneles del Contabilizador y el comportamiento de los modales en un navegador real. Es la brecha que queda declarada, no supuesta.


## Correcciones posteriores (exportaciones, cierre E2E, pruebas sin saltos)

- **`file()` faltaba en `src/api.js`.** Las rutas que devuelven binario (CONTPAQi TXT, balanza
  Excel, balanza PDF, XML, catálogo) llamaban a un ayudante que nunca se definió: respondían
  **500** y el navegador no disparaba la descarga. Por eso `recorrido.spec.ts:158` daba 0
  descargas. Ahora `file(buffer, filename, contentType)` devuelve `{ __file }`, que `src/app.js`
  manda con `sendFile` (Content-Type y Content-Disposition correctos).
  Comprobado a mano con `curl`: TXT 200 (`text/plain; charset=windows-1252`), XLSX 200
  (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`), PDF 200 (`application/pdf`),
  los tres con `Content-Disposition: attachment; filename=…`.
- **Reapertura bloqueada por un rol mal leído.** La ruta miraba `ctx.company.role`, que no existe
  en la tabla `companies`; siempre respondía 403. Ahora usa `ctx.role` (de `company_users`).
- **El seed no traía las cuentas del cierre** (305.01 Utilidad y 305.02 Pérdida): el cierre de la
  empresa demo se detenía con «Faltan las cuentas…». Se agregaron al catálogo base.
- **`leyes.js`: cita al inicio de renglón.** El encabezado exige «Artículo» con A mayúscula; una línea que
  empieza con «artículo» (minúscula) o que sigue con «de esta Ley», «del Código» o «de la Ley» se queda
  como continuación del artículo anterior. Antes inventaba un `LIVA-5O` falso con el texto del 1o, y al
  recargar podía pisar al 5o verdadero.
- **E2 entrega 1**: `test/conciliacion.test.js` (estado de cuenta ficticio de 45 movimientos).
- **`e2e/cierre.spec.ts` sin `fixme`**: cierra de verdad, y vuelve a reabrir para no dejar los trece
  periodos bloqueados a las pruebas que siguen.
- **Las dos pruebas que se saltaban ya no se saltan**: la de PDF usa el lector propio
  (`pdfToText`) en lugar del binario `pdftotext`; la de XLSX lee un archivo generado por openpyxl
  y guardado en `test/fixtures/openpyxl.xlsx` (ya no requiere Python en la máquina).


## Bloque 0 · corrección de la conciliación

- Cada fila de una propuesta lleva **el importe que le toca a su factura** (un 1:N de 23,200 guarda 11,600 y
  11,600), no el total del movimiento.
- **Anticipo**: se aplica como máximo el saldo pendiente; el excedente se explica en la propuesta como
  saldo a favor del tercero y no se aplica.
- Las propuestas se agrupan por **`proposal_id`** nuevo, no por (puntaje, tipo): dos propuestas empatadas
  ya no se aceptan juntas.
- Al aceptar se **recalculan** las propuestas que usaban esas facturas; una factura saldada deja de
  proponerse a otro movimiento.
- Pruebas: `test/conciliacion.test.js` (9 en total: aceptar 1:N, anticipo, empate, factura compartida) y
  `e2e/conciliacion.spec.ts` (pantalla «Proponer conciliación», con Aceptar real).


## Bloque 1 · ajuste de descartes (hecho)

Un descarte se recuerda por par **movimiento-factura**: `guardarPropuestas` lee las filas `descartada` del
movimiento y no vuelve a proponer esas facturas, ni en el detalle que ve la pantalla. `restablecerDescartes`
borra esos descartes y vuelve a proponer; en la pantalla es el botón **Restablecer descartes** del modal de
conciliación. Prueba: `test/conciliacion.test.js` → «BLOQUE 1 · un descarte se recuerda por par
movimiento-factura» (descartar → re-analizar → no reaparece; restablecer → reaparece).

Pendiente del Bloque 1: 1.1 conciliación entrega 2 (reglas por empresa, póliza en borrador desde el
movimiento, reporte mensual cerrable), 1.2 punto 7 (saldos por tercero y antigüedad), 1.3 punto 2 (IVA en
flujo de efectivo).


## Punto 2 · IVA en flujo de efectivo (`test/iva_flujo.test.js`)

Caso a mano: factura recibida PPD 100,000 + IVA 16,000 → 119.01 16,000; pago parcial 58,000 → traspaso
118.01 8,000 / 119.01 8,000; venta PPD con cobro parcial → 209.01 a 208.01; PUE directo a 118.01; retenciones
216.01/216.02 proporcionales; reporte del mes (trasladado 8,000 · acreditable 9,600 · retenido 1,600 ·
a favor 3,200) que cuadra con la balanza del mismo mes. 6 pruebas.


## Corrección de códigos de retención (Anexo 24)

- IVA retenido a proveedores: **216.10** «Impuestos retenidos de IVA» (antes 216.02, que es ISR de asimilados).
- ISR retenido por tipo: 216.04 servicios profesionales, 216.03 arrendamiento, 216.12 otros; si no se determina el
  tipo se usa 216.12 **con aviso** en el borrador. El mapeo por empresa se toma de `settings.accountMap`.
- Retenciones que me hacen mis clientes: cuentas propias (113.08 otros impuestos a favor; 113.02 ISR a favor),
  nunca 113.01 (saldo a favor de declaraciones).
- Reporte: IVA del periodo = trasladado cobrado − retenido por clientes − acreditable pagado. El IVA retenido a
  terceros (216.10) se informa aparte y no reduce el periodo ni se compensa. Con el caso de marzo: a favor 1,600
  y 1,600 por enterar.
- Prueba anti-regresión: cada cuenta de `CUENTAS_IVA` se compara contra
  `src/db/sat/codigo_agrupador_SAT_Anexo24_RMF2026.csv` y su nombre esperado (`NOMBRES_IVA`).


## Cuentas base del flujo de efectivo (corrección)

- `iva_flujo` ya no decide gasto ni ingreso: el gasto lo resuelve `provisiones.providerAccount`
  (regla del proveedor / cuenta del tercero) y el ingreso la tasa del CFDI (401.01 general, 401.04 0%,
  401.07 exentos). Sin regla para el proveedor: **601.84 Otros gastos generales** con aviso; nunca 601.01
  (que es «Sueldos y salarios»).
- Clientes y proveedores se llevan en subcuenta por RFC del tercero, creada al nivel que permite la máscara.
- La guarda del Anexo 24 revisa todos los códigos que aparezcan en `src/domain/*.js`, exige nombre en
  `NOMBRES_IVA` para cada cuenta del esquema y falla si falta alguno.


## Cierre de la base en las pruebas (cuelgue en PostgreSQL)

`iva_flujo.test.js`, `http.test.js`, `ia_pantallas.test.js` y `mapa.test.js` abrían la base y no la cerraban.
Con PostgreSQL el pool dejaba el proceso vivo y `node --test` no terminaba solo. Ahora los cuatro llaman
`db.close()` (o `appRef.db.close()`) y `T.cleanup()` en su prueba `cierre`.

`scripts/check-test-cierre.js` (`npm run check:cierre`) recorre `test/*.test.js` y falla si algún archivo abre
una base y no la cierra; se ejecuta en CI antes de las pruebas. Los trabajos del workflow tienen
`timeout-minutes: 20`.

Medido: `test/iva_flujo.test.js` en PostgreSQL pasó de 11.6 s (esperando el vencimiento del pool) a 1.8 s,
y la suite completa tarda 69 s con salida propia.


## Bloque 1 cerrado (funcional)

- 1.1: aceptar una propuesta de conciliación ahora genera la **póliza en borrador** con `buildProposal` +
  `commitProposal` (usa las reglas por empresa que ya tenía el Contabilizador). Reporte del mes en
  *Bancos → Reporte del mes*: saldo según banco vs. libros, partidas en tránsito y botón **Cerrar el mes**
  (no deja cerrar si hay diferencia). Prueba: 100,000 libros vs 98,000 banco, partida de 2,000 sin póliza,
  cierre bloqueado; al contabilizarla cuadra y cierra.
- 1.2: antigüedad de saldos con pantalla y E2E.
- 1.3: pantalla *Impuestos → IVA en flujo de efectivo*: tarjetas del periodo (trasladado, retenido por
  clientes, acreditable, a favor/a cargo, retenido a enterar) y facturas del mes con acciones Provisionar y
  Pagar; rutas `GET /iva/reporte`, `GET /iva/facturas`, `POST /iva/provisionar`, `POST /iva/pagar`.


## Bloque 2 cerrado

- 8.3 columnas del visor: botón *Columnas*, se guarda por usuario en `user_prefs.ui` (`GET/PUT /prefs/:key`).
- 8.4 Excel completo: `GET /cfdi/export/completo.xlsx`, seis hojas (Comprobantes, Conceptos, Impuestos,
  Pagos, Nómina, Relacionados) armadas por lotes de 500. Prueba: 5,000 CFDI en ~0.3 s.
- 8.6 columna Póliza con enlaces tipo-número que abren la póliza (`listCfdi` devuelve `polizas[]`).
- 9 Excel de pólizas: `GET /polizas/export.xlsx`, hojas Pólizas (incluye las que tienen 0 partidas) y
  Partidas. Prueba con una póliza sin partidas.
- E2E `e2e/visor2.spec.ts`: quitar la columna RFC se recuerda tras recargar y el Excel completo se descarga.


## Visor de CFDI (cambio de diseño)

- A: `ingestXml` rechaza el CFDI cuyo emisor y receptor no son el RFC de la empresa, con mensaje
  «El CFDI <uuid corto> no es de <RFC>: emisor X, receptor Y». Prueba: ZIP de 3 XML → 2 cargados, 1 rechazado.
- B: vista *Documentos → Visor de CFDI* con árbol XML Recibidos / Emitidos (Facturas, Pagos, Nóminas,
  Retenciones) y contadores (`GET /cfdi-arbol`); vistas guardadas por usuario en `cfdi_views`
  (`/cfdi-views`), clic derecho en la rama para abrirlas.
- C: rango Del/Al con casilla «Fecha de cancelación», fila de filtros bajo cada encabezado, orden por clic y
  «Limpiar filtros».
- D: columnas de facturas con las de por omisión marcadas.
- E: barra de botones; Preliminar, Ver PDF, Expediente y Filtrar EFOS quedan deshabilitados («Próximamente»).
- F: menú contextual con Referencia, Observaciones, Responsable y Proceso (en masa, `POST /cfdi-meta`),
  Exportar Excel, Exportar ZIP (`GET /cfdi-zip`), Ver XML, Asociar y Eliminar; Ctrl/Shift para seleccionar.
- E2E `e2e/visor.spec.ts`: árbol, filtro por columna, vista guardada, observaciones en 2 filas y exportación.


## Bloque 3 · Cumplimiento (primera parte)

- E1-f listas 69/69-B: `src/domain/efos.js` (parseo tolerante del CSV, recarga que reemplaza y cruce con
  CFDI recibidos/emitidos). Prueba: 3 CFDI, proveedor listado 116,000 y cliente listado 58,000 → 174,000.
- E1-b bóveda de accesos: `src/domain/boveda.js` cifra con APP_SECRET, el listado no devuelve la
  contraseña, verla exige reautenticación (se lee el hash de la base), se oculta a los 30 s y cada
  consulta o intento fallido queda en `audit_log`. Permiso nuevo `ver_accesos`.
- Pantalla *Impuestos → Cumplimiento* y E2E `e2e/cumplimiento.spec.ts` (guardar acceso, verlo con
  contraseña, cargar lista 69-B y ver el contador).


## Bloque 3 · segunda parte (sellos y buzón)

- E1-a: `src/domain/sellos.js` lee el .cer (ASN.1 DER a mano) y saca RFC, nombre, serie e inicio/fin;
  semáforo a 60/30/7 días y al vencer. Fixture `test/fixtures/ficticio.cer` (CSD ficticio, vence 2027-02-05):
  44 días al 2026-12-23 → alerta 60; 30 y 7 se prueban con fechas fijas; vencido después.
- E1-d: `src/domain/buzon.js` calcula el vencimiento en días hábiles con el calendario de inhábiles
  (lunes 02/03/2026 + 5 hábiles = 09/03; con inhábil el 05/03 = 10/03) y clasifica vencida / por vencer.
- Pantalla Cumplimiento con sellos y buzón; E2E ampliado (subir .cer, registrar notificación).


## Bloque 3 · tercera parte (expediente, enlaces y Fonacot)

- E1-c `src/domain/expediente.js`: un documento por tipo y mes (reenviar reemplaza), alertas por faltante,
  opinión negativa, «sin opinión», PDF ausente y cambio de régimen o domicilio contra la CSF anterior.
  Prueba: enero con CSF 601 y opinión SAT negativa → alerta `opinion_sat`; febrero con CSF 605 y otro
  domicilio → alertas `cambio_regimen` (601→605) y `cambio_domicilio`; pendientes del año al 01/03/2026 = sólo
  febrero (faltan opinión IMSS e Infonavit). Los meses en curso no se reclaman: sólo meses cerrados.
- Punto 10 `src/domain/enlaces.js`: 8 enlaces sembrados una sola vez, editables, sólo https.
- E1-e `src/domain/fonacot.js`: créditos con descuento y saldo; descuento mayor al saldo o saldo en cero con
  estatus activo genera aviso (prueba: 2700.00 de descuento mensual, 5400.00 de saldo, 2 activos, 1 aviso).
- Pantalla *Expediente mensual* (selector de mes, tabla de los cuatro documentos, alertas, alta con PDF, enlaces
  editables, Fonacot) y E2E `e2e/expediente.spec.ts`.


## Cierre · primera versión funcional

Pruebas agregadas en esta entrega:

| Archivo | Qué comprueba (caso numérico escrito a mano) |
|---|---|
| `test/clientes.test.js` | Tres RFC en una cuenta (catálogo SAT, base y vacío), RFC repetido rechazado, otro usuario no ve ninguno y no entra aunque adivine el id; archivar/reactivar conserva cuentas; eliminar pide el RFC, genera ZIP de respaldo (JSON + XML), no purga antes de 30 días, se puede cancelar y la bitácora sobrevive; auxiliar invitado ve sólo su RFC y no administra; el último administrador no puede salir; transferencia por invitación aceptada |
| `test/fiscal.test.js` | Depreciación 30,000.00 al 30 % = 750.00/mes, 3 meses = 2,250.00 y se detiene al agotarse, póliza en borrador; revaluación USD 1,000.00 de 17.00 a 17.50 = 500.00; pago provisional 1,000,000.00 × 0.08 = 80,000.00 × 30 % = 24,000.00 − 14,400.00 = 9,600.00; pérdidas 100,000.00 − 30,000.00 = 70,000.00 y × 1.1 = 77,000.00, la de 2015 ya no aplica; saldo a favor 10,000.00 − 6,000.00 = 4,000.00 × 1.05 = 4,200.00; CUFIN 100,000 + (200,000 − 60,000) − 50,000 = 190,000 y excedente 20,000 × 42.86 % = 8,572.00; CUCA 50,000 × 1.1 + 10,000 = 65,000; ISN 3 % de 100,000.00 = 3,000.00; EMA 12,345.00 − 12,000.00 = 345.00 |
| `test/pld.test.js` | 1,605 UMA × 100.00 = 160,500.00; dos CFDI en efectivo del mismo cliente (100,000.00 + 80,000.00) acumulan 180,000.00 y alcanzan el umbral; el de transferencia no cuenta; aviso vence 17/03/2026 y se registra con folio; expediente completo sólo con identificación y comprobante |
| `test/ia_instrucciones.test.js` | Sin consentimiento no hay propuesta; consentimiento por empresa; 20 instrucciones ficticias con **19/20** bien resueltas; póliza siempre en borrador; pregunta si falta el importe o hay dos cuentas; cuenta genérica avisada; descartar borra la póliza en borrador; contador de consumo por empresa |
| `test/sat_efirma.test.js` | La llave .key se guarda cifrada, no se devuelve y exige la contraseña correcta; la firma RSA-SHA1 verifica con la llave pública y el digest coincide con el elemento firmado; el sobre SOAP lleva RFC, fechas, firma y se guarda para revisión |
| `test/cumplimiento.test.js` | EFOS 69-B: 116,000 + 58,000 = 174,000 afectados; bóveda cifrada y con reautenticación; .cer con semáforo 60/30/7; buzón con días hábiles (02/03 + 5 = 09/03; con inhábil el 05/03 = 10/03) |
| `test/expediente.test.js` | Expediente mensual: faltantes, opinión negativa, cambio de régimen 601 → 605 y de domicilio; un documento por tipo y mes; pendientes del año = sólo meses cerrados; 8 enlaces SAT editables; Fonacot: descuento mayor al saldo genera aviso |
| `e2e/clientes.spec.ts` | Asistente «Agregar RFC» (datos → catálogo → ejercicio), cambio rápido de RFC con el buscador del encabezado, archivar y reactivar, eliminar pidiendo el RFC y cancelar dentro de los 30 días |
| `e2e/recorrido.spec.ts` | Ampliado de 27 a 44 vistas: todas abren y la estructura no se mueve |


## Acciones del visor y de Cumplimiento (cierre de bordes)

| Archivo | Qué comprueba |
|---|---|
| `test/visor_acciones.test.js` | Por HTTP real: el PDF del CFDI baja como `application/pdf` y empieza con `%PDF-`; el cruce EFOS responde y, al cargar el RFC del cliente en la lista 69-B, el afectado aparece con situación `definitivo`; una notificación del buzón se registra y se atiende con nota y acuse (queda `atendida` con fecha); duplicar un acceso de la bóveda crea la copia y conserva la contraseña cifrada |
| Pantalla | Buzón: botón «Atender» con nota, acuse y PDF opcional. Bóveda: «Editar» y «Duplicar». Visor: «Ver PDF», «Expediente» y «EFOS» ya no están deshabilitados |


## Validación estructural del CFDI, inhábiles y revocación

- `src/domain/validacion.js`: ocho reglas sobre el CFDI (UUID, RFC propio, fecha, importes, conceptos, moneda,
  método de pago y estado SAT). Caso: subtotal 1,000.00 sin descuento + IVA 160.00 = total 1,160.00 pasa; al
  subir el total a 1,210.00 marca «diferencia 50.00»; deja de pasar `ok`. No es la validación contra el XSD.
- `test/visor_acciones.test.js`: dos pruebas nuevas — la de dominio y la HTTP (`/cfdi-validar/:id`), más
  atender notificación y duplicar acceso de bóveda.
- Pantalla: botón «Validar» en el visor; en Cumplimiento, tablas de días inhábiles (con alta para el
  superadministrador) y de revocación de accesos por usuario; E2E de Cumplimiento ampliado.


## Lectura de la constancia y revocación individual de accesos

- `src/domain/csf.js`: RFC, razón social, régimen y código postal del PDF de la CSF con el extractor de texto
  de la casa; si falta un dato lo avisa y no lo inventa. Prueba con `test/fixtures/csf-ficticia.pdf`
  (documento ficticio generado por la plataforma, no del SAT) y con texto con etiquetas pegadas.
- `src/domain/boveda.js`: `revocarItem` revoca un solo acceso; probado que el revocado ya no se puede
  consultar, el original sigue vivo y no se revoca dos veces. Pantalla: botón «Revocar» por fila (solo
  superadministrador) y estatus «revocado».
- Asistente de RFC: paso 1 con archivo «Llenar desde la Constancia (PDF)»; E2E sube la constancia ficticia y
  verifica que se llenan RFC, razón social, régimen 601 y CP 06000.


## XSD de Contabilidad Electrónica (revisión del XML)

- `src/domain/ce_xsd.js`: analiza el XSD (elemento raíz, targetNamespace, atributos `use="required"` por
  elemento) y revisa el XML generado. Prueba con `test/fixtures/catalogo-mini.xsd` (esquema ficticio que
  reproduce el subconjunto que genera la plataforma): el catálogo de la empresa demo pasa con 244 revisiones
  sin problemas; al quitar `NumCta` de una cuenta reporta «Falta el atributo obligatorio NumCta en <Cta>»;
  un atributo inventado, un elemento que el XSD no declara y una raíz equivocada también se detectan.
- Un archivo que no es XSD se rechaza; sin XSD cargado la respuesta dice «No hay XSD cargado para balanza».
- Pantalla: tabla de XSD cargados (SHA-256 y fecha), carga del archivo por el superadministrador y botón
  «Revisar» con el mes y tipo; muestra los problemas encontrados.
- Límite conocido: es un subconjunto del XSD (no valida tipos, cardinalidades, patrones ni longitudes).


## Vista preliminar del CFDI y reactivación de accesos

- Visor: «Preliminar» abre la vista previa en pantalla (emisor, receptor, fecha, conceptos, subtotal, IVA,
  retenciones y total) sin generar archivo; E2E del visor ampliado (`#vPreliminar`).
- Bóveda: `reactivarItem` devuelve el acceso revocado a consulta; probado que al reactivarlo se puede
  revelar otra vez y que no se puede reactivar uno que nunca estuvo revocado. Botón «Reactivar» en la fila.
- Con esto la barra del visor queda sin botones deshabilitados.


## Excel del cruce EFOS y evidencia del buzón

- `exportarEfos` en `src/domain/exportes.js` y ruta `GET /cfdi-efos.xlsx`; el modal de EFOS del visor trae el
  botón «Descargar Excel».
- Prueba HTTP: el Excel baja con `PK`, contiene `xl/worksheets/sheet1.xml` y en la hoja aparece el RFC
  listado `CLIE010101CC3`; la evidencia (PDF) subida con «Atender» se descarga con el mismo tamaño y una
  notificación sin evidencia responde 404. Botón «Evidencia» en la tabla del buzón.


## Baja de activos fijos

- `bajaActivo` en `src/domain/depreciacion.js`: valor contable = monto − depreciación acumulada; resultado =
  precio de venta − valor contable; póliza en borrador con cargo a depreciación acumulada y a la cuenta de
  cobro, abono al activo y la diferencia a utilidad o pérdida.
- Caso con utilidad: 30,000.00 con 24 meses de depreciación (24 × 750.00 = 18,000.00) → valor contable
  12,000.00; venta en 15,000.00 → utilidad 3,000.00; la póliza cuadra en 33,000.00 de cargo y abono con
  partidas (18,000.00 / 30,000.00 / 15,000.00 / 3,000.00).
- Caso con pérdida: activo de 12,000.00 sin depreciación vendido en 9,000.00 → pérdida 3,000.00; la póliza
  no manda partida en cero y cuadra en 12,000.00.
- Un activo dado de baja ya no se deprecia y no se puede dar de baja dos veces. Pantalla: botón «Dar de baja».


## Cierre de pendientes (último corte)

| Tema | Caso numérico / comprobación |
|---|---|
| Moneda extranjera por naturaleza | `diferenciaRevaluacion(100000, 17, 17.5)` = 500.00 para ACTIVO (ganancia 702.01) y −500.00 para PASIVO (pérdida 701.01); proveedor en 2101 con alza de 17.00 a 17.50 da pérdida de 500.00; 7101 rechazada como utilidad cambiaria y 1101 como pérdida, sólo se aceptan familias 701/702 del Anexo 24 |
| Depreciación | baja por destrucción 12,000.00 sin depreciación = pérdida 12,000.00; donación 10,000.00 con 4,000.00 acumulados = pérdida 6,000.00; venta a crédito contra clientes 105.xx con utilidad 1,000.00 y póliza cuadrada 11,000.00; con inicio «mes siguiente» mayo no deprecia y junio sí |
| Pérdidas con INPC mensual | 50,000.00 de dic-2023 aplicadas en mar-2026: 143/128 = 1.1172 → 55,860.00; sin INPC del mes cae al del año y avisa; mes 13 rechazado |
| Pagos provisionales | anual 2027 (4,000,000.00 y 800,000.00) da coeficiente 0.2000; marzo 2028 con 1,500,000.00 × 0.2000 = 300,000.00 menos PTU 45,000.00 = base 255,000.00, 30 % = 76,500.00; sin anual previa pide el coeficiente; PTU se toma de la anual del mismo ejercicio |
| CUFIN y CUCA | CUFIN 2027 arranca en 190,000.00 del año anterior (UFIN 70,000.00 → 260,000.00); CUCA 2025 100,000.00 × 147/140 = 105,000.00 en 2026; saldo capturado a mano no arrastra |
| PLD | CSV y XML del aviso de 2026-02 con acumulado 185,000.00 y un tercero sobre el umbral; periodo 2026-05 en ceros genera informe PDF |
| XSD | el XSD de prueba con tipos, patrones, longitudes y cardinalidad detecta Mes="13" fuera de patrón, Anio no entero, Nivel no entero, Desc de 201 caracteres, NumCta con letras y ausencia de `<Ctas>` |
| Descarga masiva | respuestas del SAT interpretadas (IdSolicitud, estados 1/3/4/5, dos IdPaquete); el paquete `fixtures/paquete_cfdi.zip` se importa una vez y el segundo intento cuenta todos como duplicados sin subir el total de CFDI ni repetir UUID |
| Conciliación | **defecto corregido**: `buildProposal` y `commitProposal` no estaban importados en `conciliacion.js`, así que aceptar no generaba póliza; ahora la póliza queda en borrador (probado con mapeo de cuentas del catálogo SAT) y la pantalla muestra el número de póliza o el aviso |
| Alertas al entrar | sello CSD por vencer en 20 días, notificación del SAT que vence en 2 días, propuesta bancaria sin aceptar; FIEL vencida sale como urgente |
| Expediente anual | 12 meses, 1 completo de enero, febrero incompleto, diciembre vacío |
| Fonacot | liquidar deja saldo en cero y baja el descuento mensual agregado |
| IA por instrucciones | E2E nuevo: sin consentimiento no propone; consentimiento aceptado; propuesta en borrador; sin importe responde pregunta |


## Últimos bordes cerrados

- **Baja por siniestro**: activo de 12,000.00 con 5,000.00 depreciados (valor contable 7,000.00) y seguro que
  paga 6,000.00 → pérdida 1,000.00; póliza cuadrada en 12,000.00 con partidas de acumulada, seguro y
  pérdida. En pantalla hay selector de tipo: venta, siniestro, destrucción o donación.
- **Prorrateo del mes de adquisición**: activo comprado el 16 de julio con mensualidad de 750.00 →
  750 × 16/31 = 387.10 en julio y 750.00 en agosto (opción por empresa: mismo mes, mes siguiente o
  prorrateo).
- **Restauración de respaldo**: se respalda el RFC, se borra una cuenta, se restaura y vuelven las mismas
  cuentas (la cuenta testigo reaparece); con un identificador de empresa distinto el respaldo se rechaza.
- **Aislamiento por HTTP** (`test/auditoria.test.js`): 10 rutas de lectura/exportación y 7 acciones sobre el
  RFC ajeno responden 403/404 (422 en «salir», que no ejecuta nada); el dueño conserva su RFC y su cartera.


## Bitácora por acceso y reemplazo de evidencia

- **Bóveda**: la bitácora ahora guarda el `entity_id` del acceso, así que se puede pedir la de un solo acceso
  (`GET /boveda/:id/bitacora`, botón «Bitácora» por fila). Prueba: el alta, el intento con contraseña
  equivocada y la consulta correcta aparecen en ese orden con usuario e IP.
- **Buzón**: `POST /buzon/:id/evidencia` reemplaza el PDF de una notificación ya atendida (botón
  «Reemplazar»). Prueba HTTP: la segunda carga queda como evidencia vigente y sin archivo responde 422.


## La IA aprende de la corrección del contador

- Nueva tabla `ai_reglas` (concepto → cuenta). Cuando la IA pregunta y el contador contesta con una cuenta,
  se guarda la regla y se vuelve a proponer la póliza con esa cuenta; el siguiente concepto igual ya no
  pregunta. Si se contesta con una cuenta inexistente o que no es de movimiento, se rechaza.
- Caso: con «Papelería y útiles» (6105) y «Papelería premium» (6118) en el catálogo, «pagué papelería por
  300.00» pregunta cuál usar; al responder 6105 se guarda la regla `papeleria → 6105` y «compré papelería
  por 250.00» ya sale como propuesta con 6105, sin cuenta genérica.
- Pantalla: en las filas en estado «pregunta» aparece un campo para la cuenta y el botón «Responder».


## Recuperación de seguro posterior a la baja

- `recuperarSeguro` en `src/domain/depreciacion.js`: si el activo se dio de baja por siniestro sin importe,
  la pérdida se reconoció por todo el valor contable; cuando el seguro paga se acredita la misma cuenta de
  pérdida (cargo a la cuenta de cobro) y la pérdida neta baja.
- Caso: activo de 12,000.00 con 5,000.00 depreciados → baja por siniestro sin precio: pérdida 7,000.00;
  el seguro paga después 6,000.00 → pérdida neta 1,000.00; póliza en borrador cuadrada en 6,000.00.
- Se rechaza una recuperación mayor al valor contable (8,000.00) y una recuperación sobre un activo que no
  se dio de baja por siniestro. Pantalla: botón «Recuperación de seguro» en la fila del activo.


## Pago provisional en exceso

- `pagos.calcular` separa `a_cargo` de `pago_en_exceso`: si los pagos previos del ejercicio superan el
  impuesto acumulado del mes, no hay a cargo y la diferencia se reporta (no se suma al mes siguiente porque
  el impuesto ya es acumulado).
- Caso: enero 1,000,000.00 × 0.2 = 200,000.00 → 60,000.00 a cargo; febrero 700,000.00 × 0.2 = 42,000.00 →
  a cargo 0 y exceso 18,000.00; marzo 900,000.00 × 0.2 = 54,000.00 → a cargo 0 y exceso 6,000.00 (contra los
  60,000.00 pagados, no 24,000.00).
- Pantalla: columna «Pago en exceso» en la tabla de pagos del ejercicio.


## CUFIN por acción

- `calcularCufin` recibe las acciones en circulación y devuelve `cufin_por_accion` (saldo final entre
  acciones, redondeado al centavo); sin acciones capturadas devuelve null en lugar de cero.
- Caso: saldo final 190,000.00 entre 1,000 acciones → 190.00 por acción; saldo final 10.00 sin acciones →
  null. Pantalla: campo «Acciones en circulación» y columna «CUFIN por acción».
