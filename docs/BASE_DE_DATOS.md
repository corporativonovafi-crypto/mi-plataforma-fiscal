# Base de datos

## Definición única

El esquema se declara una sola vez en `src/db/schema.js` y de ahí se genera el DDL de SQLite y de PostgreSQL. No hay dos versiones que puedan divergir: si se agrega una columna, se agrega en un archivo y ambos motores la reciben.

```bash
node -e "import('./src/db/schema.js').then(m=>console.log(m.generateDdl('postgres')))" > schema.postgres.sql
node scripts/migrate.js
```

## Convenciones

| Tema | Regla | Motivo |
|---|---|---|
| Dinero | Entero en **centavos** (`money` → `BIGINT`) | Evita el error de coma flotante en sumas de miles de partidas. |
| Tipo de cambio | Entero en diezmilésimos (`rate`) | 17.5000 se guarda como 175000. |
| Fechas | Texto ISO `YYYY-MM-DD` | Igual en ambos motores, sin conversiones de zona horaria. |
| Booleanos | `SMALLINT` 0/1 | Evita diferencias entre drivers. |
| JSON | Texto serializado | Flexible sin depender de tipos JSON del motor. |
| Multiempresa | `company_id` en toda tabla de negocio | Una sola consulta mal escrita no puede mezclar empresas si además se valida el acceso. |

## Tablas (38)

### Núcleo y acceso
`users`, `sessions`, `companies`, `company_users`, `periods`, `schema_version`

### Catálogo y maestros
`sat_account_groups` (catálogo oficial, global), `accounts` (catálogo interno por empresa), `account_history`, `cost_centers`, `third_parties`

### CFDI
`cfdi` (42 columnas, incluida `nomina` JSON e `is_issued`), `cfdi_items`, `cfdi_taxes`, `cfdi_relations`, `cfdi_payments` (complemento de pago), `sat_download_jobs`

### Bancos
`bank_accounts`, `bank_import_profiles`, `bank_statements`, `bank_transactions`, `transaction_matches`, `bank_reconciliations`

### Contabilidad
`polizas`, `poliza_lines`, `poliza_cfdi`, `provisions`, `accounting_rules`, `learning_events`

### Cumplimiento
`diot_declarations`, `diot_records`, `electronic_accounting`

### Plataforma
`files`, `audit_log`, `ai_conversations`, `ai_messages`, `ai_provider_keys`, `backups`

## Relaciones que sostienen la trazabilidad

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

## Restricciones que imponen las reglas de negocio

| Restricción | Dónde |
|---|---|
| Un UUID por empresa | Índice único `(company_id, uuid)` en `cfdi` |
| Un movimiento bancario no se duplica | Índice único `(company_id, dedupe_hash)`; el hash incluye la ocurrencia para permitir cargos legítimamente repetidos |
| Una provisión por CFDI | Índice único `(company_id, dedupe_key)` con `provision:<uuid>` |
| Un folio por tipo y periodo | Índice único `(company_id, type, number, period_id)` en `polizas` |
| Un archivo de estado de cuenta no se reimporta | Índice único `(company_id, bank_account_id, year, month, file_hash)` |

## Cómo se evita el redondeo

Todos los importes se convierten a centavos en la frontera (`toCents`) y se suman como enteros. La conversión de moneda usa `Math.round(cents * fx / 10000)` una sola vez, por importe. La comprobación de cuadre es exacta (`===`), no por tolerancia. La tolerancia de un centavo sólo se usa en la ecuación del balance para absorber redondeos de presentación, y se reporta.

## Migraciones y respaldo

- `migrate()` aplica el DDL de forma idempotente (`CREATE TABLE IF NOT EXISTS`) y registra la versión.
- Respaldo lógico por empresa: `POST /api/c/:id/backup` exporta todas las tablas filtradas por `company_id` a JSON con checksum SHA-256.
- Restauración: `POST /api/c/:id/restore` con confirmación explícita; desactiva la verificación de llaves durante el reemplazo y la restaura al terminar.
- Respaldo físico de PostgreSQL: `pg_dump` (ver DESPLIEGUE.md).
