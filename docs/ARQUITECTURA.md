# Arquitectura

## Decisión de stack y por qué

| Capa | Implementación | Motivo |
|---|---|---|
| Servidor | Node.js 22, `node:http` | Un solo proceso, sin dependencias externas, arranca en cualquier host con Node. Las reglas contables viven en módulos puros y son trasladables. |
| Base de datos | PostgreSQL en producción · SQLite (`node:sqlite`) en desarrollo | Un solo API asíncrono (`src/db/index.js`) con dos drivers. El esquema se genera desde una única definición (`src/db/schema.js`), de modo que no puede haber divergencia entre motores. |
| Archivos | Disco con volumen persistente (`local`) o cualquier almacén compatible S3 / Supabase Storage (`s3`) | La base guarda sólo metadatos; el contenido vive en el almacén y sobrevive a sesiones y equipos. |
| Interfaz | SPA en JavaScript de módulos nativos, sin compilación | Cero cadena de suministro, despliegue = copiar una carpeta, y el contrato con la API es el mismo que consumiría un cliente React. Se verificó por contrato (110 rutas, 90 llamadas, 28 vistas, 228 identificadores). |
| Pruebas | `node:test` | Sin instalación, corre en CI con un solo comando. |

La interfaz se escribió sin framework por una razón operativa: cualquier dependencia de compilación introduce un paso que puede fallar en el servidor del cliente. Si más adelante se migra a React, la API no cambia; sólo el cliente.

## Capas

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

## Flujo principal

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

## Principios que el código hace cumplir

1. **Nada se inventa.** Si falta la cuenta, el CFDI o el dato, la operación se detiene y se reporta qué falta. No hay valores por omisión silenciosos.
2. **El importe no basta.** Una coincidencia exacta de importe sin RFC, nombre, folio o complemento se degrada a "ambigua" y exige revisión humana. Está cubierto por prueba.
3. **Provisión ≠ pago.** Son dos hechos con pólizas distintas; el mismo UUID aparece en ambas a propósito.
4. **Una póliza contabilizada no se edita.** Se revierte con contra-póliza, que también queda auditada.
5. **Aislamiento por empresa.** Toda ruta de negocio pasa por `requireCompanyAccess`; las consultas llevan `company_id`; el asistente no puede leer otra empresa.
6. **La base es la fuente de verdad.** El navegador no guarda estado contable; sólo el token de sesión (cookie HttpOnly).

## Seguridad

- Contraseñas: scrypt (N=16384, r=8, p=1) con sal por usuario; bloqueo tras 5 intentos.
- Sesiones: token aleatorio de 32 bytes; en base sólo el SHA-256; expiración 12 h; revocación.
- Cabeceras: CSP sin CDNs, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`.
- Claves de API de IA y credenciales del SAT: AES-256-GCM con `APP_SECRET`; nunca se devuelven al cliente.
- Bitácora: cada escritura de negocio deja evento con usuario, IP, antes y después.

## Rendimiento

- Índices por empresa + fecha + estado en las tablas de movimiento.
- Paginación en servidor (`LIMIT/OFFSET`) en CFDI, pólizas y movimientos.
- Agregaciones contables en JavaScript sobre centavos enteros, no en `SUM` del motor, para evitar diferencias de redondeo entre SQLite y PostgreSQL.
- El proceso mensual recorre sólo los movimientos sin póliza.
