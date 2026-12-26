# Documentación consolidada

> Documento único con toda la documentación del proyecto, para analizarlo en una sola lectura.
> También sirve como referencia de entrega: cada sección conserva su origen y la estructura interna.

| Dato | Valor |
|---|---|
| Proyecto | Plataforma contable y fiscal mexicana (CFDI, bancos, Contabilizador, pólizas, DIOT, contabilidad electrónica) |
| Generado | 2026-12-09 |
| Secciones | 11 |
| Origen | 11 archivos Markdown del repositorio |
| Regenerar | `npm run docs` |

## Contenido

1. **Plataforma Contable** — `README.md`
2. **Arquitectura** — `docs/ARQUITECTURA.md`
3. **Base de datos** — `docs/BASE_DE_DATOS.md`
4. **Manual de usuario** — `docs/MANUAL_DE_USUARIO.md`
5. **Pruebas y resultados** — `docs/PRUEBAS.md`
6. **Layout CONTPAQi (medido, no supuesto)** — `docs/CONTPAQI_LAYOUT.md`
7. **Importar catálogo de cuentas (CONTPAQi / Excel)** — `docs/CATALOGO_CONTPAQI.md`
8. **Catálogo de códigos agrupadores del SAT** — `docs/CATALOGO_SAT.md`
9. **Despliegue, respaldos y recuperación** — `docs/DESPLIEGUE.md`
10. **Despliegue en GitHub + Vercel** — `docs/VERCEL.md`
11. **Pendientes y limitaciones** — `docs/PENDIENTES.md`

---

**Cómo leer este documento.** Las secciones 1 a 3 explican qué es el sistema y cómo está construido; la 4 es el manual operativo; la 5 son las pruebas con sus resultados reales; la 6 el formato de exportación a CONTPAQI; la 7 y la 8 los dos catálogos (cuentas y agrupadores SAT); la 9 y la 10 el despliegue (servidor propio y Vercel); la 11 lo que falta, sin adornos.


---

# 1. Plataforma Contable

Aplicación web de contabilidad y cumplimiento fiscal mexicano: catálogo de cuentas, CFDI, estados de cuenta, Contabilizador, pólizas, provisiones, estados financieros, contabilidad electrónica y DIOT, con un motor que aprende de la forma de contabilizar de cada empresa.

No es una maqueta: hay base de datos real, servidor, autenticación, archivos permanentes y 170 pruebas automatizadas, aprobadas en SQLite y en PostgreSQL, sin omisiones.

### Arranque en 3 comandos

```bash
npm install           # no instala dependencias: no hay ninguna obligatoria
SEED_DEMO=1 npm start # http://localhost:3000
```

Usuario de demostración (empresa ficticia, RFC `DEMO010101AB1`):

```
demo@plataforma.mx
Demo.Contable.2026
```

Producción con PostgreSQL:

```bash
DATABASE_URL=postgres://usuario:clave@host:5432/contable \
APP_SECRET='una-cadena-larga-y-secreta' \
PORT=8080 npm start
```

### Comandos

| Comando | Qué hace |
|---|---|
| `npm start` | Servidor en el puerto 3000 |
| `SEED_DEMO=1 npm start` | Crea la empresa ficticia si la base está vacía |
| `npm test` | 170 pruebas en el motor indicado por `TEST_DATABASE_URL` (SQLite por omisión) |
| `npm run check` | Contrato interfaz ↔ API (rutas, vistas, selectores) |
| `npm run docs` | Regenera `DOCUMENTACION.md` desde los Markdown del repo |
| `npm run fixtures` | Regenera CFDI, estados de cuenta y ZIP de prueba |
| `node scripts/migrate.js` | Aplica el esquema |

### Qué está implementado y probado

- Autenticación con contraseña (scrypt), sesiones con token opaco, roles por empresa y aislamiento de datos verificado con pruebas.
- Catálogo jerárquico con códigos agrupadores SAT, historial de cambios, importación/exportación CSV y XLSX, detección de duplicados.
- Estructura de cuentas configurable por empresa: máscara de niveles y dígitos (`4-3-3`, `3-2-3-3`…), código validado contra la máscara, cuenta superior deducida del prefijo, sólo el último nivel acepta movimientos y la máscara se bloquea cuando ya hay movimientos.
- **Catálogo del SAT por omisión**: al crear la empresa nace con la estructura del Anexo 24 (máscara 3-2-4: `102` Bancos → `10201` Bancos nacionales → `102010001` BBVA 1234), agrupador heredado del padre y naturaleza por grupo con sus excepciones. Filtro «ocultar cuentas sin uso» y botón «+ Subcuenta» en cada fila.
- **Migración desde CONTPAQi** (prioridad): asistente con catálogo, saldos iniciales (póliza de apertura que se detiene si la balanza no cuadra), pólizas históricas y comprobación cuenta por cuenta. Ver [Migración desde CONTPAQi](docs/MIGRACION_CONTPAQI.md).
- La exportación (catálogo, balanza, pólizas TXT/Excel) queda como salida y respaldo del cliente, no como flujo principal.
- Mapeo del motor confirmado por el usuario en pantalla (16 claves: bancos, clientes, proveedores, IVA, retenciones, sueldos, IMSS, etc.); no se deduce del nombre de la cuenta.
- Visor CFDI con complementos de pago: la columna Total muestra la suma de los montos del complemento (el SAT los emite en cero) y la ficha lista cada pago con UUID relacionado, parcialidad, saldo anterior, importe pagado y saldo insoluto.
- Eliminación de CFDI y de estados de cuenta con confirmación (UUID, emisor, total): se rechaza si hay póliza, se borra todo lo relacionado en una transacción, se elimina el XML/PDF del almacén y queda en la bitácora con usuario e IP.
- Captura de pólizas por teclado (`Tab`/`Enter`, `F2` buscador, `Ctrl+S`, `Esc`), totales de cargos, abonos y diferencia siempre visibles y bloqueo de pólizas descuadradas.
- CFDI 4.0/3.3: XML individual, ZIP, complemento de pago 2.0, nómina 1.2, deduplicación por UUID.
- Estados de cuenta CSV/TXT/XLSX con mapeo por banco, vista previa, saldos y detección de duplicados.
- Contabilizador: coincidencias con puntaje y razones explicadas, asociación 1:1 / 1:N / N:1 parcial, propuesta de póliza editable, reglas, contabilización masiva.
- Pólizas con partida doble validada, consecutivos, estados, bloqueo de periodo y reversión con contra-póliza.
- Provisiones de ingresos, egresos y nómina sin duplicar el pago.
- Balanza, auxiliares, libro diario y mayor, estado de resultados, balance general con validación Activo = Pasivo + Capital.
- Contabilidad electrónica (catálogo, balanza, pólizas) con validador estructural; auxiliares de folios y cuentas marcados para confirmación contra XSD.
- DIOT con el layout vigente de 54 campos (instructivo SAT de enero 2025).
- Exportación CONTPAQi de ancho fijo, con las posiciones medidas de un archivo real que carga correctamente.
- Asistente que responde consultas con datos reales y cita los registros usados.
- Respaldo y restauración lógica por empresa, con checksum.

### Qué no está terminado

Ver [docs/PENDIENTES.md](docs/PENDIENTES.md). En resumen: la descarga del SAT está implementada como cliente pero **no probada contra el SAT** (requiere e.firma o CIEC del contribuyente); la validación contra XSD oficial requiere cargar el esquema del SAT; y la respuesta del asistente es determinista, no generativa.

### Documentación

**Todo en un solo archivo:** [DOCUMENTACION.md](DOCUMENTACION.md) — se regenera con `npm run docs`.

- [Arquitectura](docs/ARQUITECTURA.md)
- [Base de datos](docs/BASE_DE_DATOS.md)
- [Manual de usuario](docs/MANUAL_DE_USUARIO.md)
- [Pruebas y resultados](docs/PRUEBAS.md)
- [Despliegue, respaldos y recuperación](docs/DESPLIEGUE.md)
- [GitHub + Vercel](docs/VERCEL.md)
- [Layout CONTPAQi medido](docs/CONTPAQI_LAYOUT.md)
- [Importar catálogo de cuentas](docs/CATALOGO_CONTPAQI.md)
- [Catálogo de códigos agrupadores SAT](docs/CATALOGO_SAT.md)
- [Pendientes y limitaciones externas](docs/PENDIENTES.md)

---

# 2. Arquitectura

### Decisión de stack y por qué

| Capa | Implementación | Motivo |
|---|---|---|
| Servidor | Node.js 22, `node:http` | Un solo proceso, sin dependencias externas, arranca en cualquier host con Node. Las reglas contables viven en módulos puros y son trasladables. |
| Base de datos | PostgreSQL en producción · SQLite (`node:sqlite`) en desarrollo | Un solo API asíncrono (`src/db/index.js`) con dos drivers. El esquema se genera desde una única definición (`src/db/schema.js`), de modo que no puede haber divergencia entre motores. |
| Archivos | Disco con volumen persistente (`local`) o cualquier almacén compatible S3 / Supabase Storage (`s3`) | La base guarda sólo metadatos; el contenido vive en el almacén y sobrevive a sesiones y equipos. |
| Interfaz | SPA en JavaScript de módulos nativos, sin compilación | Cero cadena de suministro, despliegue = copiar una carpeta, y el contrato con la API es el mismo que consumiría un cliente React. Se verificó por contrato (110 rutas, 90 llamadas, 28 vistas, 228 identificadores). |
| Pruebas | `node:test` | Sin instalación, corre en CI con un solo comando. |

La interfaz se escribió sin framework por una razón operativa: cualquier dependencia de compilación introduce un paso que puede fallar en el servidor del cliente. Si más adelante se migra a React, la API no cambia; sólo el cliente.

### Capas

```
public/                 Interfaz (armazón fijo + 28 vistas)
server.js               Arranque, sesión, enrutamiento, estáticos, errores
src/api.js              110 rutas de negocio bajo /api/c/:cid
src/core/
  http.js               Router, cuerpo JSON/multipart, archivos, cabeceras
  security.js           scrypt, sesiones, roles, aislamiento
  storage.js            Archivos, auditoría, respaldo y restauración
  s3.js                 Almacén en la nube: pasarela con token y firma SigV4
  util.js               Dinero en centavos, fechas, RFC, UUID, similitud
src/db/
  schema.js             Definición única de 38 tablas + generador SQLite/PostgreSQL
  index.js              Driver, migración, transacciones, helpers
  seed.js               Empresa ficticia verificable
src/domain/
  cfdi.js               Parseo, importación, deduplicación, consulta
  bancos.js             CSV/TXT/XLSX/PDF, mapeo, deduplicación, saldos
  contabilizador.js     Coincidencias, propuesta, asociación, reglas, aprendizaje
  polizas.js            Partida doble, consecutivos, estados, reversión
  provisiones.js        Ingresos, egresos, nómina
  reportes.js           Balanza, auxiliares, estados financieros, análisis
  procesos.js           PROCESAR CONTABILIDAD DEL MES (27 pasos)
  catalogo.js           Cuentas, agrupadores, mapeo de cuentas del motor
  ai.js                 Consultas verificables + cifrado de claves
  sat/ce.js             XML de contabilidad electrónica y validador
  sat/diot.js           DIOT 54 campos
  sat/descarga.js       Cliente de descarga masiva (no probado contra SAT)
src/export/
  contpaqi.js           TXT de ancho fijo por silueta medida
  xlsx.js               Lector y escritor OOXML sin dependencias
  pdf.js                Generador PDF sin dependencias
```

### Flujo principal

```
Estado de cuenta ──▶ importación (perfil por banco, dedupe)
                          │
CFDI del periodo ─────────┤
                          ▼
              provisiones (ingreso / egreso / nómina)
                          │
                          ▼
        motor de coincidencias (importe + RFC + nombre + folio + complemento)
                          │  nivel A (≥80) ──▶ póliza automática
                          │  nivel B/C ─────▶ propuesta para revisión
                          ▼
                  pólizas (partida doble validada)
                          │
        ┌─────────────────┼──────────────────┬────────────────┐
        ▼                 ▼                  ▼                ▼
     balanza          auxiliares      estados financieros   CE / DIOT
```

### Principios que el código hace cumplir

1. **Nada se inventa.** Si falta la cuenta, el CFDI o el dato, la operación se detiene y se reporta qué falta. No hay valores por omisión silenciosos.
2. **El importe no basta.** Una coincidencia exacta de importe sin RFC, nombre, folio o complemento se degrada a "ambigua" y exige revisión humana. Está cubierto por prueba.
3. **Provisión ≠ pago.** Son dos hechos con pólizas distintas; el mismo UUID aparece en ambas a propósito.
4. **Una póliza contabilizada no se edita.** Se revierte con contra-póliza, que también queda auditada.
5. **Aislamiento por empresa.** Toda ruta de negocio pasa por `requireCompanyAccess`; las consultas llevan `company_id`; el asistente no puede leer otra empresa.
6. **La base es la fuente de verdad.** El navegador no guarda estado contable; sólo el token de sesión (cookie HttpOnly).

### Seguridad

- Contraseñas: scrypt (N=16384, r=8, p=1) con sal por usuario; bloqueo tras 5 intentos.
- Sesiones: token aleatorio de 32 bytes; en base sólo el SHA-256; expiración 12 h; revocación.
- Cabeceras: CSP sin CDNs, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`.
- Claves de API de IA y credenciales del SAT: AES-256-GCM con `APP_SECRET`; nunca se devuelven al cliente.
- Bitácora: cada escritura de negocio deja evento con usuario, IP, antes y después.

### Rendimiento

- Índices por empresa + fecha + estado en las tablas de movimiento.
- Paginación en servidor (`LIMIT/OFFSET`) en CFDI, pólizas y movimientos.
- Agregaciones contables en JavaScript sobre centavos enteros, no en `SUM` del motor, para evitar diferencias de redondeo entre SQLite y PostgreSQL.
- El proceso mensual recorre sólo los movimientos sin póliza.

---

# 3. Base de datos

### Definición única

El esquema se declara una sola vez en `src/db/schema.js` y de ahí se genera el DDL de SQLite y de PostgreSQL. No hay dos versiones que puedan divergir: si se agrega una columna, se agrega en un archivo y ambos motores la reciben.

```bash
node -e "import('./src/db/schema.js').then(m=>console.log(m.generateDdl('postgres')))" > schema.postgres.sql
node scripts/migrate.js
```

### Convenciones

| Tema | Regla | Motivo |
|---|---|---|
| Dinero | Entero en **centavos** (`money` → `BIGINT`) | Evita el error de coma flotante en sumas de miles de partidas. |
| Tipo de cambio | Entero en diezmilésimos (`rate`) | 17.5000 se guarda como 175000. |
| Fechas | Texto ISO `YYYY-MM-DD` | Igual en ambos motores, sin conversiones de zona horaria. |
| Booleanos | `SMALLINT` 0/1 | Evita diferencias entre drivers. |
| JSON | Texto serializado | Flexible sin depender de tipos JSON del motor. |
| Multiempresa | `company_id` en toda tabla de negocio | Una sola consulta mal escrita no puede mezclar empresas si además se valida el acceso. |

### Tablas (38)

#### Núcleo y acceso
`users`, `sessions`, `companies`, `company_users`, `periods`, `schema_version`

#### Catálogo y maestros
`sat_account_groups` (catálogo oficial, global), `accounts` (catálogo interno por empresa), `account_history`, `cost_centers`, `third_parties`

#### CFDI
`cfdi` (42 columnas, incluida `nomina` JSON e `is_issued`), `cfdi_items`, `cfdi_taxes`, `cfdi_relations`, `cfdi_payments` (complemento de pago), `sat_download_jobs`

#### Bancos
`bank_accounts`, `bank_import_profiles`, `bank_statements`, `bank_transactions`, `transaction_matches`, `bank_reconciliations`

#### Contabilidad
`polizas`, `poliza_lines`, `poliza_cfdi`, `provisions`, `accounting_rules`, `learning_events`

#### Cumplimiento
`diot_declarations`, `diot_records`, `electronic_accounting`

#### Plataforma
`files`, `audit_log`, `ai_conversations`, `ai_messages`, `ai_provider_keys`, `backups`

### Relaciones que sostienen la trazabilidad

```
companies 1─N accounts ──┐
                          ├─N poliza_lines ─N─ polizas
companies 1─N cfdi ───────┤        │
   │                      │        └─N─ poliza_cfdi ─N─ cfdi
   └─N bank_transactions ─┘
            │
            └─N transaction_matches ─1─ cfdi
```

- `poliza_lines.cfdi_uuid` y `bank_transaction_id` permiten abrir el documento origen desde cualquier partida.
- `poliza_cfdi.relation` distingue `provision` de `pago`: es lo que evita contar dos veces el mismo hecho.
- `bank_transactions.poliza_id` cierra el ciclo movimiento → póliza.
- `transaction_matches` guarda el puntaje y las razones que justificaron cada asociación.

### Restricciones que imponen las reglas de negocio

| Restricción | Dónde |
|---|---|
| Un UUID por empresa | Índice único `(company_id, uuid)` en `cfdi` |
| Un movimiento bancario no se duplica | Índice único `(company_id, dedupe_hash)`; el hash incluye la ocurrencia para permitir cargos legítimamente repetidos |
| Una provisión por CFDI | Índice único `(company_id, dedupe_key)` con `provision:<uuid>` |
| Un folio por tipo y periodo | Índice único `(company_id, type, number, period_id)` en `polizas` |
| Un archivo de estado de cuenta no se reimporta | Índice único `(company_id, bank_account_id, year, month, file_hash)` |

### Cómo se evita el redondeo

Todos los importes se convierten a centavos en la frontera (`toCents`) y se suman como enteros. La conversión de moneda usa `Math.round(cents * fx / 10000)` una sola vez, por importe. La comprobación de cuadre es exacta (`===`), no por tolerancia. La tolerancia de un centavo sólo se usa en la ecuación del balance para absorber redondeos de presentación, y se reporta.

### Migraciones y respaldo

- `migrate()` aplica el DDL de forma idempotente (`CREATE TABLE IF NOT EXISTS`) y registra la versión.
- Respaldo lógico por empresa: `POST /api/c/:id/backup` exporta todas las tablas filtradas por `company_id` a JSON con checksum SHA-256.
- Restauración: `POST /api/c/:id/restore` con confirmación explícita; desactiva la verificación de llaves durante el reemplazo y la restaura al terminar.
- Respaldo físico de PostgreSQL: `pg_dump` (ver DESPLIEGUE.md).

---

# 4. Manual de usuario

### 1. Entrar

Abra la dirección de la plataforma, escriba correo y contraseña. La sesión dura 12 horas y se cierra con el botón de la esquina superior derecha.

La estructura es siempre la misma: barra lateral con **8 grupos y 28 entradas** (Empresa · Catálogos · Movimientos · Documentos · Reportes · Fiscal · Herramientas · Administración), encabezado con empresa, RFC y periodo, barra de acciones y área de trabajo. Al cambiar de módulo sólo cambia el área central; el armazón no se redibuja. La entrada **Plataforma** sólo aparece para el superadministrador.

El selector de empresa y el de mes/año del encabezado afectan a todos los módulos.

### 2. Empresas y periodos

**Nueva empresa** pide razón social, RFC, régimen, domicilio, ejercicio, **máscara de cuentas** y **catálogo inicial**. Al crearla se abren los 12 periodos y usted queda como administrador.

- **Máscara de cuentas**: niveles y dígitos por nivel, por ejemplo `4-3-3` (4, 7 y 10 dígitos) o `3-2-3-3` (3, 5, 8 y 11). Se valida al crear la empresa y **no se puede cambiar cuando ya hay movimientos**: el sistema lo impide y lo explica.
- **Catálogo inicial**: *base estándar* (40 cuentas con jerarquía y agrupador donde consta), *vacío* (usted captura o importa) o *importar* (vea [Importar catálogo](CATALOGO_CONTPAQI.md)).

Para cerrar un mes, pulse **Cerrar** en el periodo. Si hay pólizas sin contabilizar, el sistema lo impide; puede forzarlo, pero quedará registrado en la bitácora. Un periodo cerrado rechaza pólizas nuevas.

### 3. Catálogo de cuentas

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

#### Mapeo de cuentas

**Catálogos → Mapeo de cuentas** muestra las 16 claves que el motor consume (bancos, clientes, proveedores, IVA acreditable pagado, IVA trasladado cobrado, retenciones de IVA e ISR por cobrar, ISR retenido por pagar, IMSS por pagar, sueldos y sueldos por pagar, ingresos, devoluciones, costo, gastos, impuestos por pagar y partidas por identificar), cada una con su selector de cuenta y un contador de faltantes.

El motor **ya no deduce** la cuenta por el nombre: si una clave no está confirmada, la contabilización se detiene y pide confirmarla. Al terminar, pulse **Confirmar mapeo**; queda registrado en la bitácora con el usuario y la fecha.

### 4. Visor de CFDI

**Cargar XML / ZIP / PDF** acepta varios archivos a la vez. El resultado indica nuevos, duplicados y errores por archivo.

La tabla muestra Fecha, Emisor/Receptor, RFC, UUID, Subtotal, IVA, Total, Tipo, Estado y Póliza. Al hacer clic en una fila se abre la ficha con conceptos, impuestos, complemento de pago, nómina y la trazabilidad de pólizas y movimientos.

Reglas visibles en la interfaz:

- Un UUID repetido no crea otro registro: se informa como duplicado.
- El estado contable es independiente del estado del SAT (cancelado se marca aparte).

### 5. Descarga de facturas SAT

Requiere e.firma o CIEC configurada. Sin ella, el sistema responde que no está configurado y ofrece la importación manual: descargue los paquetes del portal del SAT y súbalos en **Importar archivos del portal**; se integran al visor con detección de duplicados.

**Validar layout de pólizas** mide un TXT real de pólizas y lo compara con el layout implementado antes de exportar.

### 6. Bancos y estados de cuenta

1. **Nueva cuenta bancaria**: banco, alias, número, CLABE y cuenta contable.
2. **Importar estado de cuenta**: elija el archivo (CSV, TXT, XLSX o PDF con texto). Aparece la vista previa con las columnas detectadas; ajuste fecha, depósito, retiro o importe, referencia, descripción, saldo y la fila de encabezado.
3. **Importar**. El resultado muestra insertados, duplicados omitidos, saldo inicial y saldo final.

Si vuelve a subir el mismo archivo, no se duplica: se informa como archivo ya importado.

### 7. CONTABILIZADOR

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

### 8. Provisiones

Seleccione el periodo y revise la tabla: tipo (ingreso, egreso, nómina, nota de crédito), tercero, total, estado y observaciones.

**Generar provisiones del periodo** crea y contabiliza las pólizas de provisión. No duplica: un CFDI tiene una sola provisión aunque se ejecute dos veces.

Si una factura no está provisionada, el Contabilizador lo advierte: reconocer el gasto y pagarlo en la misma póliza mezcla dos hechos.

### 9. Pólizas

Lista con filtros por tipo, estado y fechas. Al abrir una póliza:

- **Autorizar** (rol contador, revisor o administrador).
- **Contabilizar**: afecta la contabilidad y la balanza.
- **Revertir**: pide motivo y genera la contra-póliza; la original queda cancelada.

**Exportar CONTPAQi (TXT)** genera el archivo de ancho fijo del periodo. **Exportar Excel** descarga la balanza.

#### Capturar con teclado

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

### 10. Conciliación bancaria

**Preparar conciliación del mes** compara el saldo final del estado de cuenta con la suma de movimientos y cuenta los que no tienen póliza. Las diferencias no se ajustan solas.

### 11. Asistente contable IA

Escriba la pregunta. El asistente responde con datos de la empresa activa y enumera los registros usados. Si no encuentra datos, lo dice; no inventa cifras.

Preguntas que entiende: CFDI pendientes, movimientos sin póliza, pólizas descuadradas, saldos de proveedores, facturas pagadas, variación de gastos, duplicados, balanza, estado de resultados, movimientos sin soporte y cuentas sin agrupador.

### 12. Contabilidad electrónica

Elija tipo de archivo (catálogo, balanza, pólizas, auxiliar de folios, auxiliares de cuentas), mes y año. El sistema valida estructura, cuadre y datos obligatorios antes de permitir la descarga y muestra errores y advertencias.

Dos avisos que la pantalla muestra con claridad: el archivo se entrega **sin sello** (lo aplica el proceso de envío con su CSD) y la validación contra el XSD oficial requiere cargar el esquema del SAT.

### 13. DIOT

Elija modo **pagado** (predeterminado) o **facturado**. La tabla muestra por proveedor base 16%, IVA, exentos, tasa 0%, retenciones, facturado y pagado.

**Generar TXT** descarga el archivo de 54 campos con montos en pesos enteros. Las facturas PPD se reportan en el mes del pago.

### 14. Estados financieros y auxiliares

**Estados financieros** muestra Estado de resultados y Balance general con las mismas cifras de la balanza, más indicadores. El panel derecho confirma si Activo = Pasivo + Capital.

**Auxiliares** permite elegir cuenta, rango e incluir subcuentas. Cada partida abre su póliza; desde la póliza se llega al CFDI y al movimiento bancario.

### 15. Cierre del ejercicio

En **Empresa → Cierre del ejercicio** escriba el año. La pantalla es un **papel de trabajo**: muestra las validaciones y la vista previa de la póliza antes de cerrar; no es una declaración.

- **Periodo 13**: se crea «Ajustes de cierre» para pólizas posteriores a diciembre sin tocar los meses.
- **Póliza de cierre** (Diario, 31/12): cancela ingresos (4xx), costos (5xx), gastos (6xx) y resultado integral de financiamiento (7xx) contra **305.01 Utilidad** o **305.02 Pérdida**.
- **Apertura del año siguiente** (01/01): saldos de activo, pasivo y capital, y el resultado del ejercicio traspasado a **304.01 / 304.02**.
- Ambas pólizas se generan después de la vista previa y quedan **contabilizadas**; son reversibles con contra-póliza.
- **Bloqueo**: al cerrar se bloquean los 13 periodos del año.
- **Reapertura**: sólo el administrador, con motivo de al menos 10 caracteres; queda en bitácora. Exige que las pólizas de cierre y apertura estén revertidas.
- **Validaciones**: sin pólizas en borrador, balanza cuadrada y ninguna cuenta de último nivel sin agrupador.

### 16. Administración

- Usuarios y roles de la empresa.
- Claves de IA: se guardan cifradas; sin clave, el asistente responde de forma determinista.
- Bitácora con los últimos 300 eventos.
- **Respaldar empresa** genera un JSON con checksum. **Restaurar respaldo** exige escribir `RESTAURAR`.

### 16. Rutina mensual recomendada

1. Descargue o importe los CFDI del mes.
2. Suba el estado de cuenta.
3. Pulse **PROCESAR CONTABILIDAD DEL MES** en el Dashboard.
4. Revise el informe de 27 pasos y la lista de pendientes.
5. Abra el Contabilizador y resuelva los movimientos que quedaron en revisión.
6. Revise provisiones y autorice lo que corresponda.
7. Genere balanza, estados financieros, contabilidad electrónica y DIOT.
8. Cierre el periodo.

---

# 5. Pruebas y resultados

### Cómo se ejecutan

```bash
npm test          # dominio + flujo + XLSX + PDF
npm run check     # contrato interfaz ↔ API
```

### Resultado de la última ejecución

```
# tests 170
# pass 170
# fail 0
# skipped 0
```

El mismo resultado se obtuvo contra **PostgreSQL 19.0** (binarios locales, base nueva por archivo de pruebas) y contra SQLite. El CI repite la suite con el servicio `postgres:16` y un usuario sin privilegios:

```
SQLite      · # tests 170 · # pass 170 · # fail 0 · # skipped 0
PostgreSQL  · # tests 170 · # pass 170 · # fail 0 · # skipped 0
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

### Defectos de la auditoría de fase 2 (corregidos)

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

### Defectos reales encontrados y corregidos durante el ciclo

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

### Los 38 puntos de aceptación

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

#### Puntos añadidos por la auditoría de fase 2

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

### Nota sobre la verificación visual

El navegador integrado del entorno no abrió páginas en su momento. La brecha se cerró instalando Chromium para Playwright: la suite de extremo a extremo se ejecuta y pasa (15/15).

En su lugar se verificó:

1. **Contrato interfaz ↔ API** (`npm run check`): 90 llamadas del cliente contra 110 rutas del servidor, 28 vistas del menú todas implementadas, 189 selectores todos definidos y 41 llamadas de escritura todas con `X-CSRF-Token`. Esto detectó y corrigió el error #9 de la tabla.
2. **Recorrido HTTP de todos los endpoints que consumen las 28 vistas**: 31 lecturas con código 200, más las escrituras (alta de empresa, carga de CFDI, importación bancaria, provisiones, contabilidad electrónica, DIOT) y cinco descargas con contenido real.

Lo que **no** está verificado: la apariencia visual, el acomodo exacto de los paneles del Contabilizador y el comportamiento de los modales en un navegador real. Es la brecha que queda declarada, no supuesta.

---

# 6. Layout CONTPAQi (medido, no supuesto)

El exportador no arma los registros a partir de la especificación teórica: usa las posiciones medidas en un archivo real que carga correctamente. La diferencia importa porque la especificación y el archivo no coinciden.

### Diferencias verificadas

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

### Comportamientos que el exportador debe soportar

Detectados al validar contra archivos de distintas instalaciones de CONTPAQi. Se reproducen en las pruebas con fixtures ficticios:

| Comportamiento | Trato en el código |
|---|---|
| `TipoPol` fuera de 1-4 (cada instalación configura sus tipos) | La importación **se detiene** y pide asignar cada tipo a Ingresos, Egresos, Diario u Orden. El exportador sólo emite 1-4 |
| Importes con uno y dos decimales en el mismo archivo (`3500.0`, `765.00`) | Al importar se normaliza a centavos; al exportar se escribe siempre con dos decimales |
| Partidas con importe cero (cuentas de control) | Se conservan y se avisan; no son error |
| Asociaciones AM/AD intercaladas, no una por partida | Se leen y se usan para ligar CFDI por UUID; al exportar se emiten junto a su partida |
| Acentos y ñ | Se leen y escriben en Windows-1252, un byte por carácter |

### Posiciones que usa el exportador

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

### Reglas de formato

- Importes sin separador de miles, con dos decimales; cero se escribe `0.0`.
- Fechas `AAAAMMDD`.
- El sentido se expresa con `TipoMovto`, nunca con signo.
- El concepto se recorta a 100 caracteres y se colapsan espacios.
- Si un valor no cabe en su campo, el exportador **falla** en lugar de truncar en silencio.
- **Codificación Windows-1252**, un byte por carácter. CONTPAQi cuenta bytes: si el archivo va en UTF-8, una "ó" ocupa dos y el registro de 185 caracteres llega como 186 bytes y no carga. Los caracteres fuera de esa página (guion largo, comillas tipográficas, emoji) se sustituyen por su equivalente ASCII y se conservan acentos y ñ.
- Verificación: el archivo descargado mide exactamente 185 / 272 / 40 bytes por registro, con acentos incluidos.

### Cómo re-medir si cambia la instalación

```bash
curl -X POST http://localhost:3000/api/c/1/sat/measure \
  -b cookies.txt -F "files=@export_real.txt"
```

La respuesta compara los largos medidos contra el layout implementado y dice si es compatible. Si su CONTPAQi cambia de versión, repita esta medición antes de cargar el archivo; la interfaz muestra la misma comparación en **Descarga de facturas SAT → Validar layout de pólizas**.

### Pruebas que lo cubren

- Largo y contenido de cada campo en `P`, `M1` y `AM`.
- Exportación de pólizas reales: cada bloque cuadra (cargos = abonos) y todos los registros tienen el largo correcto.
- Comparación contra el archivo real del cliente cuando está disponible en el entorno de pruebas.

---

# 7. Importar catálogo de cuentas (CONTPAQi / Excel)

### Para qué sirve

Al crear la empresa se elige el catálogo inicial: **base estándar**, **vacío** o **importar**. Esta página define el formato exacto del archivo para la tercera opción, que sirve tanto para un catálogo exportado de CONTPAQi como para una hoja de Excel armada a mano.

El importador **no adivina**: si un código no respeta la máscara de la empresa o la cuenta superior no existe, la fila se reporta y no se escribe nada por ella.

### Dónde se carga

- Interfaz: **Catálogos → Catálogo de cuentas → Importar CSV/XLSX**.
- API: `POST /api/c/:cid/accounts/import` con `multipart/form-data` y el campo `files`.

```bash
curl -X POST https://<su-dominio>/api/c/1/accounts/import \
  -H "X-CSRF-Token: <token>" -b cookies.txt \
  -F "files=@catalogo.csv"
```

La respuesta trae `{ created, updated, errors }`. `errors` es una lista de texto con el motivo por fila.

### Formato del archivo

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

#### Ejemplo mínimo (ficticio)

```csv
codigo,descripcion,cuenta_superior,naturaleza,tipo,codigo_agrupador
1300,OTROS ACTIVOS,,D,activo,100
1300001,GASTOS POR COMPROBAR,1300,D,activo,
1300001001,GASTOS POR COMPROBAR ADMINISTRACION,1300001,D,activo,
```

> Estos renglones son ficticios y sólo ilustran el formato. No son un catálogo oficial ni provienen de ningún cliente.

### Reglas de la máscara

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

### Prueba con archivo ficticio

`test/fixtures-catalogo.js` genera el CSV ficticio de 8 cuentas en tres niveles que usa `test/catalogo.test.js`:

```
importadas: 8 · errores: 0
```

Se cubren tres casos: importación completa con jerarquía, columnas en orden distinto (el agrupador antes que el código) y rechazo de un código fuera de máscara (`55555` en `4-3-3`).

### Qué pasa después

Las cuentas importadas quedan ligadas a su agrupador si el archivo lo trae y el código existe en el catálogo SAT. Las que no lo traen aparecen marcadas en **Catálogos → Código agrupador SAT** y en el validador de contabilidad electrónica, que exige agrupador a toda cuenta de último nivel con movimientos.

El **mapeo del motor** (qué cuenta es banco, IVA acreditable, proveedores, sueldos por pagar, etc.) no se deduce del nombre: se confirma en **Catálogos → Mapeo de cuentas**.

---

# 8. Catálogo de códigos agrupadores del SAT

### Qué es y qué no es

El **código agrupador** (Anexo 24) es el catálogo oficial del SAT que clasifica cada cuenta contable. Es **global**: lo comparten todas las empresas y no se edita libremente. El **catálogo de cuentas** de cada empresa es distinto: lo define el contribuyente y sólo se liga al agrupador.

La plataforma **incluye el Anexo 24 completo** en `src/db/sat/codigo_agrupador_SAT_Anexo24_RMF2026.csv` (1,080 códigos) y lo carga sola en la migración cuando la tabla sólo tiene la semilla de grupos.

| Dato | Valor |
|---|---|
| Fuente | Anexo 24 de la Resolución Miscelánea Fiscal 2026, publicado en el DOF el 13/01/2026 (información pública del SAT) |
| Archivo | `src/db/sat/codigo_agrupador_SAT_Anexo24_RMF2026.csv` |
| Contenido | 1,080 códigos: 13 de nivel 1, 139 de nivel 2 y 928 de nivel 3 |
| Cuándo se carga | `npm run migrate`, el arranque del servidor y la creación del catálogo base, si no hay códigos importados |
| Si ya hay códigos suyos | No se sobrescriben: la carga se omite cuando existe al menos un registro con `source = 'importado'` |

### Formato exacto del archivo

CSV (UTF-8, separador coma o punto y coma) o XLSX. Primera fila: encabezados. Cuatro columnas:

| Columna | Obligatoria | Tipo | Ejemplo | Regla |
|---|---|---|---|---|
| `codigo` | Sí | texto | `102` | Clave del agrupador tal como la publica el SAT. Se conserva como texto para no perder ceros |
| `descripcion` | Sí | texto | `Bancos` | Nombre oficial del agrupador |
| `nivel` | No | entero | `2` | 1 = grupo, 2 = subgrupo, 3 = subcuenta. Si falta se deduce por la longitud del código |
| `codigo_padre` | No | texto | `100` | Código del agrupador del que depende. Vacío en los de primer nivel |

#### Ejemplo (datos de referencia, no oficiales)

```csv
codigo,descripcion,nivel,codigo_padre
100,Activo,1,
102,Bancos,2,100
201,Proveedores,2,200
```

> Los tres renglones anteriores sólo ilustran el **formato**. No los use como catálogo oficial: cargue el archivo del Anexo 24 vigente.

### Cómo se carga

```bash
curl -X POST https://<su-dominio>/api/sat-groups/import \
  -H "X-CSRF-Token: <token>" \
  -b cookies.txt \
  -F "files=@anexo24.csv"
```

Requiere sesión de **superadministrador**. La respuesta informa cuántos códigos se importaron.

En la interfaz: *Catálogos → Código agrupador SAT → Importar*.

### Reglas de validación

- `codigo` y `descripcion` vacíos: la fila se omite y se reporta.
- Código repetido: se **actualiza** la descripción y el padre (idempotente).
- `codigo_padre` inexistente: se acepta la fila, pero el agrupador queda sin padre; la pantalla lo marca.
- Todo lo importado se marca con `source = 'importado'` y `is_verified = 1`, distinto de la semilla inicial.

### Qué pasa después

Toda cuenta de último nivel con movimientos debe tener agrupador para generar contabilidad electrónica. El validador de la balanza y del catálogo lo exige antes de permitir la descarga del XML.

---

# 9. Despliegue, respaldos y recuperación

### Requisitos

- Node.js 22 o superior.
- PostgreSQL 14 o superior para producción (SQLite sirve para desarrollo y para una instalación de un solo usuario).
- Un volumen persistente para archivos, o un bucket S3 / Supabase Storage.

### Variables de entorno

| Variable | Obligatoria | Descripción |
|---|---|---|
| `PORT` | No (3000) | Puerto HTTP |
| `DATABASE_URL` | Producción | `postgres://usuario:clave@host:5432/base`. Sin ella se usa SQLite en `data/erp.db` |
| `DATA_DIR` | No | Carpeta de archivos permanentes (default `./data`) |
| `STORAGE_DRIVER` | No | `local` (default) o `s3` |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_TOKEN` | Si `s3` | Pasarela con token (Supabase Storage) |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_REGION` | Si `s3` con AWS | Firma SigV4 |
| `APP_SECRET` | Recomendada | Mínimo 16 caracteres; cifra las claves de IA y del SAT. Sin ella no se pueden guardar claves |
| `SEED_DEMO` | No | `1` crea la empresa ficticia si la base está vacía |
| `NODE_ENV` | No | `production` activa la cookie `Secure` |

Cree el archivo `.env` a partir de `.env.example` y cárguelo con su orquestador (Docker Compose, systemd, Render, Fly.io). El servidor no lee `.env` por sí mismo: es deliberado, para que las credenciales las inyecte la plataforma y no un archivo olvidado en el repositorio.

### Opción A · Docker Compose (PostgreSQL incluido)

```bash
cp .env.example .env
# edite .env: APP_SECRET y POSTGRES_PASSWORD
docker compose up -d --build
docker compose logs -f app
```

La aplicación queda en `http://localhost:8080`. El volumen `pgdata` conserva la base y `files` conserva los XML y estados de cuenta.

### Opción B · Servicio administrado

1. Cree la base PostgreSQL y copie la cadena de conexión en `DATABASE_URL`.
2. Despliegue el repositorio con `npm start` (o el `Dockerfile` incluido).
3. Monte un disco persistente en `DATA_DIR` o configure `STORAGE_DRIVER=s3`.
4. Defina `APP_SECRET` con al menos 32 caracteres aleatorios: `openssl rand -base64 48`.
5. Verifique `GET /healthz` → `{"ok":true,"data":{"status":"up",...}}`.
6. Cree el primer administrador y su empresa (no hay registro público, a propósito):

   ```bash
   DATABASE_URL=postgres://... node scripts/create-admin.js \
     --email usted@empresa.mx --name "Su Nombre" \
     --company "RAZÓN SOCIAL SA DE CV" --rfc XXXX010101XXX
   ```

   La contraseña se pide por consola y no queda en el historial. `SEED_DEMO=1` sólo debe usarse en un entorno de prueba: crea una empresa ficticia con credenciales conocidas.

TLS: termine en el balanceador o proxy (Caddy, Nginx, el propio proveedor). La aplicación no gestiona certificados.

### Migración inicial

```bash
DATABASE_URL=postgres://... node scripts/migrate.js
```

Es idempotente: crea lo que falta y registra la versión del esquema.

### Respaldos

#### 1. Base de datos

PostgreSQL:

```bash
pg_dump --format=custom --file=respaldo-$(date +%F).dump "$DATABASE_URL"
```

SQLite: copie `data/erp.db` con la aplicación detenida, o use `sqlite3 data/erp.db ".backup 'respaldo.db'"`.

#### 2. Archivos

`tar -czf archivos-$(date +%F).tar.gz "$DATA_DIR/files"`, o active la versión y el ciclo de vida del bucket si usa `s3`.

#### 3. Respaldo lógico por empresa (incluido en la aplicación)

`POST /api/c/:id/backup` con sesión de administrador. Genera un JSON con todas las tablas de esa empresa y su checksum SHA-256. Sirve para entregar la contabilidad de un cliente sin exponer a los demás.

Frecuencia sugerida: diaria automática de la base y de los archivos; respaldo lógico mensual por empresa al cierre.

### Recuperación

#### Base completa

```bash
pg_restore --clean --if-exists --dbname="$DATABASE_URL" respaldo-2026-11-30.dump
```

SQLite: detenga el servicio, reemplace `data/erp.db` por el respaldo y arranque.

#### Empresa individual

1. Administración → **Restaurar respaldo**.
2. Seleccione el JSON.
3. Confirme y escriba `RESTAURAR`.

El procedimiento reemplaza únicamente los datos de esa empresa, desactiva la verificación de llaves durante la transacción y la restaura al terminar. Queda registrado en la bitácora.

#### Verificación de que el respaldo sirve

Un respaldo no comprobado no es un respaldo. La prueba `respaldos: exportación y restauración con verificación` altera un dato, restaura y confirma que volvió el valor original. Repita ese ejercicio en producción al menos una vez al trimestre con una base de staging.

### Operación

- **Bitácora**: Administración muestra los últimos 300 eventos; la tabla `audit_log` conserva todo.
- **Sesiones**: expiran a las 12 h; se revocan al cerrar sesión. Para invalidar todas las de un usuario: `UPDATE sessions SET revoked_at = now() WHERE user_id = ...`.
- **Cierre de periodo**: bloquea altas y modificaciones; se revierte desde el mismo módulo, con registro.
- **Escalado**: el servidor es sin estado (la sesión vive en la base). Puede correr varias instancias detrás de un balanceador; los archivos deben estar en `s3` o en un volumen compartido.

### Lo que este documento no puede afirmar

No se incluye una URL de producción porque este entorno no tiene acceso a la cuenta de hosting ni a las credenciales del contribuyente. El despliegue está preparado (Dockerfile, Compose, variables, migración, healthcheck) pero **no ejecutado** en un proveedor. Cualquier afirmación de "ya está en la nube" sin ese paso sería falsa.

---

# 10. Despliegue en GitHub + Vercel

### Lo que cambia en Vercel

Vercel ejecuta funciones serverless, no un servidor permanente. Eso obliga a tres cambios, ya resueltos en el código:

| En un servidor | En Vercel | Cómo quedó resuelto |
|---|---|---|
| `node:sqlite` en disco | No hay disco persistente | PostgreSQL obligatorio (`DATABASE_URL`). Si falta, la app falla con un mensaje explícito en lugar de arrancar en modo degradado |
| Archivos en `DATA_DIR` | `/tmp` es efímero | `STORAGE_DRIVER=s3` obligatorio; guardar en local lanza error claro |
| `http.createServer` | Handler `(req, res)` | `src/app.js` expone `createApp()`; lo usan `server.js` y `api/[...path].js` |

El código de negocio, las rutas, la sesión y las pruebas son los mismos en ambos entornos. La diferencia es sólo el transporte.

### Requisitos previos

1. Repositorio en GitHub.
2. Cuenta en Vercel.
3. Base PostgreSQL en la nube: **Neon**, **Supabase** o **Vercel Postgres**. Copie la cadena de conexión.
4. Almacén de archivos compatible S3: **Supabase Storage** (lo más simple), Cloudflare R2 o AWS S3.

#### Crear el bucket en Supabase Storage

1. Supabase → Storage → **New bucket** → nombre `documentos` → privado.
2. Copie la URL del proyecto: `https://<proyecto>.supabase.co`.
3. Use la clave `service_role` (Settings → API). **Nunca** la exponga en el frontend: sólo vive en variables de entorno del servidor.

### Subir a GitHub

```bash
git init
git add .
git commit -m "Plataforma contable: CFDI, bancos, contabilizador, pólizas, DIOT y contabilidad electrónica"
git branch -M main
git remote add origin https://github.com/<usuario>/<repo>.git
git push -u origin main
```

El `.gitignore` ya excluye `data/`, `.env`, `node_modules/` y `*.log`. **Verifique antes del primer push**:

```bash
git status --short          # no debe aparecer .env ni archivos .db
git ls-files | grep -E '\.env|\.db$'   # no debe devolver nada
```

Si alguna vez subió un `.env` por error, cambie todas las claves: quitarlas del historial no basta.

### Configurar Vercel

#### Opción A · Panel web (recomendada)

1. Vercel → **Add New… → Project** → importe el repositorio.
2. **Framework Preset**: Other. Sin build command, sin output directory: el proyecto no compila.
3. **Root Directory**: `platform` si el repositorio contiene la carpeta; déjelo vacío si subió el contenido de `platform` como raíz.
4. En Vercel, las variables se agregan en **Settings → Environments → Production → Environment Variables** (repita en *Preview* si usa ramas de prueba). No hay una pantalla global llamada sólo «Environment Variables»: primero se elige el entorno.

   **Cadena de Neon:** quite el parámetro `&channel_binding=require`. Neon lo agrega a veces al copiar la cadena, pero el cliente `pg` de Node no negocia *channel binding* con ese valor y la conexión falla en Vercel. Debe quedar así:

   ```
   postgresql://usuario:clave@ep-xxxx-pooler.us-east-1.aws.neon.tech/neondb?sslmode=require
   ```

   Si su cadena trae `?sslmode=require&channel_binding=require`, elimine `&channel_binding=require` completo (deje `sslmode=require`).

| Variable | Valor | ¿Obligatoria? |
|---|---|---|
| `DATABASE_URL` | `postgres://…` de Neon/Supabase | Sí |
| `APP_SECRET` | cadena aleatoria de 48 caracteres (`openssl rand -base64 48`) | Sí |
| `STORAGE_DRIVER` | `s3` | Sí |
| `S3_BUCKET` | nombre del bucket, por ejemplo `documentos` | Sí |
| `S3_ENDPOINT` | `https://<proyecto>.supabase.co/storage/v1/object` (modo token) o `https://<proyecto>.supabase.co/storage/v1/s3` (modo llaves) | Sí |
| `S3_TOKEN` | clave `service_role` del proyecto | Modo token |
| `S3_REGION` | región del proyecto de Supabase (por ejemplo `us-east-1`) | Modo llaves |
| `S3_ACCESS_KEY` | *Access key ID* que muestra Supabase | Modo llaves |
| `S3_SECRET_KEY` | *Secret access key* que muestra Supabase | Modo llaves |

#### De dónde salen las llaves en Supabase

**Project Settings → Storage → S3 Connection** (en algunos proyectos aparece como *Storage → S3 access keys*). Ahí Supabase muestra, para un proyecto concreto:

| Dato de Supabase | Variable |
|---|---|
| Endpoint (`https://<ref>.supabase.co/storage/v1/s3`) | `S3_ENDPOINT` |
| Region (`us-east-1`, `sa-east-1`, …) | `S3_REGION` |
| Access key ID | `S3_ACCESS_KEY` |
| Secret access key | `S3_SECRET_KEY` |

Las llaves se crean en esa misma pantalla (*New access key*); el secreto se muestra **una sola vez**. El bucket se crea en **Storage → New bucket**, privado, con el nombre que ponga en `S3_BUCKET`.

#### Qué funciona con `S3_TOKEN` y qué exige las llaves S3

| Operación | `S3_TOKEN` (service_role) | `S3_ACCESS_KEY` + `S3_SECRET_KEY` |
|---|---|---|
| Guardar XML, PDF y estados de cuenta desde el servidor | Sí | Sí |
| Descargar un archivo guardado | Sí | Sí |
| **URL firmada para que el navegador suba directo** (archivos > 4.5 MB) | **No**: Supabase no permite firmar con el token de servicio; la app responde `directa: false` y explica el motivo | **Sí**: firma SigV4 con caducidad (15 min por omisión) |

Con sólo `S3_TOKEN` todo funciona excepto la carga directa: los archivos de más de 4.5 MB chocarán con el límite del cuerpo de una función de Vercel y la interfaz mostrará el aviso con el motivo exacto. Para habilitarla, agregue las tres variables del modo llaves (`S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`) y **use el endpoint `/storage/v1/s3`**; el modo token y el modo llaves no comparten ruta.

> La firma SigV4 está implementada y probada en su estructura (caducidad, alcance y cambio de firma al cambiar la ruta), pero **no se ha ejecutado contra un bucket real** porque este entorno no tiene credenciales de Supabase.

5. **Deploy**.

#### Opción B · CLI

```bash
npm i -g vercel
vercel login
vercel link
vercel env add DATABASE_URL production
vercel env add APP_SECRET production
vercel env add STORAGE_DRIVER production
vercel env add S3_ENDPOINT production
vercel env add S3_BUCKET production
vercel env add S3_TOKEN production
# Sólo si quiere carga directa de archivos grandes:
vercel env add S3_REGION production
vercel env add S3_ACCESS_KEY production
vercel env add S3_SECRET_KEY production
vercel --prod
```

### Crear el primer administrador

#### Camino recomendado: flujo de GitHub Actions (sin instalar Node)

`.github/workflows/crear-superadmin.yml` crea el usuario y su primera empresa desde el navegador.

1. **Settings → Secrets and variables → Actions → New repository secret**:
   - `DATABASE_URL`: la misma cadena de Neon/Supabase que usa Vercel (sin `channel_binding`).
   - `ADMIN_PASSWORD`: la contraseña del usuario (mínimo 10 caracteres).
2. **Actions → «Crear superadministrador» → Run workflow** y llene correo, nombre, razón social, RFC y régimen.
3. El flujo ejecuta `scripts/create-admin.js --superadmin` con `ADMIN_PASSWORD` en el entorno; la contraseña nunca aparece en la salida ni en el historial.
4. Las entradas del formulario se pasan como variables de entorno (`IN_EMAIL`, `IN_NOMBRE`, `IN_EMPRESA`, `IN_RFC`, `IN_REGIMEN`) y el script las cita con `"$IN_EMAIL"`. **No se interpolan dentro de `run:`**: un valor con comillas, `$()` o saltos de línea se trataría como texto y no como comando.

Si el usuario ya existe, el flujo falla al intentar crearlo: cámbielo desde la propia aplicación o use otro correo.

#### Alternativa: desde su equipo

```bash
DATABASE_URL='postgres://…' ADMIN_PASSWORD='…' node scripts/create-admin.js \
  --email usted@despacho.mx --name "Su Nombre" \
  --company "RAZÓN SOCIAL SA DE CV" --rfc XXXX010101XXX --superadmin
```

Sin `ADMIN_PASSWORD`, el script pide la contraseña por consola. No use `SEED_DEMO` en producción: la empresa ficticia tiene credenciales conocidas y el código ya no la crea si falta la bandera explícita.

### Verificación después del despliegue

```bash
curl https://<proyecto>.vercel.app/healthz
# {"ok":true,"data":{"status":"up","dialect":"postgres",...}}

curl -X POST https://<proyecto>.vercel.app/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"usted@despacho.mx","password":"…"}'
```

Luego, en el navegador: inicie sesión, suba un CFDI, suba un estado de cuenta, procese el mes y confirme que al recargar en otro equipo los datos siguen ahí. Si eso funciona, la persistencia es real; si el CFDI desaparece, el almacén no está configurado y la app habrá devuelto un error explícito.

### Límites de la plataforma que afectan el uso

| Límite de Vercel | Efecto | Mitigación |
|---|---|---|
| Cuerpo de petición ≈ 4.5 MB | Un ZIP de CFDI muy grande se rechaza antes de llegar a la app | Suba los paquetes por partes o cargue los XML sueltos |
| Duración máxima de función | El proceso mensual con miles de movimientos puede exceder el tiempo | Procese por banco o por quincena; `maxDuration` está en 30 s |
| Sin trabajos en segundo plano | No hay proceso nocturno propio | Use **Vercel Cron** para llamar a un endpoint de respaldo, o programe el respaldo desde su equipo |
| Instancia efímera | La migración corre en la primera petición de cada instancia nueva | Es idempotente; el primer acceso después de un despliegue tarda un poco más |
| Región | La función debe quedar cerca de la base | Elija la misma región para proyecto y base de datos |

### Respaldos en Vercel

El respaldo lógico por empresa (`POST /api/c/:id/backup`) sigue funcionando: escribe el JSON en el almacén S3. Para la base completa use el respaldo del proveedor (Neon y Supabase tienen copias automáticas) o `pg_dump` desde su equipo:

```bash
pg_dump --format=custom --file=respaldo-$(date +%F).dump "$DATABASE_URL"
```

### Costos y advertencia

El plan gratuito de Vercel y de las bases gestionadas tiene límites de cómputo, almacenamiento y transferencia. Para uso contable real —con obligación de conservar información fiscal— revise los términos del proveedor y contrate un plan con respaldo y retención adecuados. Este documento describe la configuración técnica; no sustituye la evaluación de cumplimiento que exige la operación de un despacho.

### Lo que no se ha probado

El despliegue en Vercel **no se ejecutó** desde este entorno: no hay cuenta ni credenciales. Lo que sí está probado localmente es el mismo handler que Vercel invocará (`api/[...path].js` se ejecutó contra un servidor HTTP de prueba y respondió igual que `server.js`), y la aplicación funciona con PostgreSQL mediante el mismo API de datos. Cualquier afirmación de "ya está en producción" sin un despliegue real sería falsa.

---

# 11. Pendientes y limitaciones

Documento de honestidad: lo que falta, por qué falta y qué haría falta para cerrarlo. Nada de esta lista está marcado como terminado en el código ni en la interfaz.

### Estado por bloque de la auditoría de fase 2

| Bloque | Estado | Detalle |
|---|---|---|
| Fase A · Cuatro tipos de póliza | **Terminado** | Sólo 1 Ingresos, 2 Egresos, 3 Diario, 4 Orden. Se eliminaron los tipos configurables, `tipo_original`, el modo fidelidad, `importe_raw`, `guid` de partida y la posición de AM/AD. La póliza de Orden exige cuentas de orden y no entra en resultados ni balance. Un tipo no catalogado detiene la importación sin escribir y pide mapeo |
| Regla 0 · Datos de clientes | **Terminado** | Archivo y copias eliminados; documentación sin conteos medidos; pruebas con fixtures ficticios generados en memoria; `.gitignore` ampliado |
| Fase B · Multiusuario | **Terminada (backend + pantallas)** | Cuentas, invitaciones, sesión de 30 días, preferencias, superadministrador, suspensión, restablecimiento, temporal, CSRF, límite en base, reporte de uso y bitácora. Pantallas: panel de plataforma, aceptar invitación, olvidé, restablecimiento y cambio obligatorio. Pasos 1, 2 y 10 del recorrido E2E activados |
| Fase C · Catálogo y estructura | **Terminada, con E2E pendiente de CI** | C.1 máscara validada y bloqueada con movimientos; C.2 catálogo base de 40 cuentas con subcuenta del Anexo 24 en cada cuenta de último nivel y mapeo confirmable; C.3 menú de 8 grupos y captura por teclado (Tab/Enter/F2/Ctrl+S/Esc). Criterio verificado de extremo a extremo en pruebas. La captura por teclado y el recorrido están **ejecutados en Chromium (15/15)** |
| Fase D · Optimización | **Implementada y probada en local** | Lotes reanudables (3,000 movimientos), URL firmada, PDF leído en JavaScript, 10,000 pólizas / 100,000 partidas por debajo de 1 s. La firma SigV4 no se probó contra un bucket real |
| Fase E · Navegador | **Ejecutada en local** | Playwright 15/15 en Chromium 131 (1280x720, `es-MX`, `America/Mexico_City`); el CI del repositorio lo repite |
| 1 · Driver de PostgreSQL | **Terminado y probado** | INSERT único, `pg` fijo con lock, transacciones por `AsyncLocalStorage`, restauración topológica con `setval`, suite completa contra PostgreSQL real (99/99), pruebas de concurrencia y de "1 inserción = 1 renglón", `ci.yml` con servicio `postgres:16` |
| 2 · Compatibilidad Vercel | **Parcial** | 2.1 ruteo: el handler `api/[...path].js` se ejecutó contra un servidor HTTP local y respondió igual que `server.js` (healthz, login con sesión, endpoint con datos, 404). 2.2 proceso mensual por lotes, 2.3 PDF sin `pdftotext` y 2.4 carga directa con URL firmada: implementados y probados en local |
| 4 · Motor de aprendizaje | **Parcial** | El mapeo de cuentas ya no se deduce del nombre: se confirma en la pantalla `Mapeo de cuentas` (Fase C.2), con 16 claves y contador de faltantes. Sigue pendiente `mineRules`: agrupa por palabras de la descripción en vez de aprender de las pólizas históricas |
| 5 · Reglas fiscales | **Parcial** | IVA en flujo de efectivo: implementado; la DIOT opera en modo *pagado* por omisión y las facturas PPD se reportan en el mes del pago. Pendiente: cuotas patronales de nómina (el CFDI no las trae y el sistema no las inventa) y aprender el tipo de operación DIOT por proveedor en vez de proponer `85 Otros` |
| 6 · E2E y calidad | **Ejecutado en local** | `playwright.config.ts`, `e2e/recorrido.spec.ts` (27 vistas + pasos 1, 2 y 10), `e2e/captura-teclado.spec.ts` y job `e2e` en CI. Corrida local: **15/15**. El CI lo repite al hacer push |

Lo que sigue NO está declarado como hecho: los bloques 2.2 a 2.4, 4 (aprendizaje de reglas) y 5 continúan abiertos con el alcance descrito abajo. El bloque 6 está escrito y pendiente de ejecución en CI. El bloque 1 sí tiene la evidencia de ejecución incluida en [PRUEBAS.md](PRUEBAS.md).

---

### Bloqueos externos (no dependen del código)

#### 1. Descarga masiva del SAT — implementada, no probada

**Estado**: el cliente existe (`src/domain/sat/descarga.js`): configuración de credenciales, creación de la solicitud, verificación, descarga y registro del trabajo en `sat_download_jobs`. El XML de solicitud se construye con la estructura del servicio.

**Qué falta**: probarlo contra el SAT. Requiere e.firma (`.cer`, `.key` y contraseña) o CIEC del contribuyente y un transporte SOAP autorizado. En este entorno no hay credenciales ni salida al dominio del SAT.

**Riesgo si se usa sin probar**: alto. El módulo devuelve `SAT_NO_CONFIGURADO` si no hay credenciales y no simula respuestas exitosas; aun así, no debe usarse en producción sin una prueba real con un RFC de prueba.

**Alternativa ya operativa**: importación manual de los paquetes descargados del portal. Está probada y deduplica por UUID.

#### 2. Validación contra XSD oficial

**Estado**: los XML de catálogo, balanza y pólizas se generan con las estructuras publicadas de Contabilidad Electrónica 1.3 y se validan estructuralmente (etiquetas balanceadas, atributos obligatorios, cuadre, formatos, códigos agrupadores presentes).

**Qué falta**: validar contra el `.xsd` del SAT. Los esquemas no se redistribuyen en el repositorio; deben descargarse del portal del SAT y colocarse en `data/xsd/`. Mientras no se haga, la respuesta incluye `xsdValidated: false` y la interfaz lo muestra antes de descargar.

**Además**: el archivo se entrega **sin sello**. El sello exige el CSD del contribuyente y se aplica en el proceso de envío; aquí no se simula.

#### 3. Auxiliar de folios y auxiliares de cuentas

**Estado**: se generan con la estructura publicada, pero marcados con `requiresXsdConfirmation: true`.

**Por qué**: los nombres de algunos nodos de esos dos esquemas no pudieron confirmarse contra la especificación oficial en este entorno. Se generan para revisión, no para envío directo. Los tres archivos de alta confianza (catálogo, balanza, pólizas) no llevan esa marca.

#### 4. Asistente con modelo generativo

**Estado**: el asistente responde consultas reales contra la base y cita los registros. El cifrado y almacenamiento de claves de proveedor está implementado y probado.

**Qué falta**: la llamada saliente al modelo. No se implementó porque no hay clave ni proveedor autorizado en este entorno, y una llamada sin probar no se declara. Mientras tanto, la respuesta es determinista: no inventa, pero tampoco redacta libremente.

### Limitaciones funcionales conocidas

| Tema | Limitación | Impacto |
|---|---|---|
| `.xls` (Excel 97-2003) | No se lee el formato binario | Exporte a `.xlsx` o `.csv` |
| Retención de ISR | El tipo se define por proveedor en Terceros; la clave del CFDI sólo propone el valor la primera vez | Confirme el tipo en la pantalla de Terceros |
| PDF de estados de cuenta | Se lee en el servidor sin programas externos; un PDF escaneado (sin texto) se rechaza | Exporte CSV/XLSX desde el banco |
| CFDI en moneda extranjera | Se convierte con el tipo de cambio del comprobante; no hay diferencia cambiaria ni reevaluación | Revise manualmente las diferencias al tipo de cambio |
| Cuotas patronales de nómina | El CFDI de nómina no las trae; el sistema lo advierte y no las inventa | Capture la póliza de diario correspondiente |
| Tipos de operación DIOT | Se propone `85 Otros` por omisión; el SAT espera el tipo correcto | Revise por proveedor antes de generar |
| Centros de costos | Se asignan desde reglas o manualmente; no hay distribución automática por porcentaje | Reparta en la propuesta antes de contabilizar |
| Conciliación | Se prepara y reporta diferencia; no hay partidas en conciliación automáticas | Resuelva las diferencias en el Contabilizador |
| Catálogo de agrupadores SAT | Se carga el Anexo 24 RMF 2026 incluido (1,080 códigos); si publican uno nuevo, reemplácelo con el importador | Verifique la vigencia cada ejercicio |
| `node:sqlite` | Es experimental en Node 22 | Producción debe usar PostgreSQL |
| Multi-instancia | Sin estado en el servidor, pero los archivos deben ir a `s3` o volumen compartido | Configure `STORAGE_DRIVER=s3` |

### Riesgos técnicos que conviene atender primero

1. **Probar la descarga del SAT con un RFC real de pruebas** antes de ofrecerla a un cliente.
2. **Cargar los XSD oficiales** y activar la validación, empezando por catálogo y balanza.
3. **Verificación visual en navegador**: en este entorno el navegador no abrió ninguna página (dos timeouts). La interfaz se verificó por contrato (rutas, vistas, selectores) y por recorrido HTTP de todos sus endpoints, pero no visualmente. Es la brecha más visible que queda.
4. **Prueba de carga**: se manejaron miles de registros en consultas paginadas, pero no se ejecutó una prueba de estrés con cientos de miles de movimientos.
5. **Revisión fiscal por un especialista** de los criterios de DIOT y de las cuentas propuestas por omisión, antes de usar el sistema con un cliente real.

### Lo que sí está terminado y probado

Ver [PRUEBAS.md](PRUEBAS.md): 99 pruebas automatizadas, todas aprobadas en SQLite y en PostgreSQL, sin omisiones. Cada punto de aceptación tiene su evidencia o su razón explícita de no tenerla.
