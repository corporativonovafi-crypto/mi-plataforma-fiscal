# Despliegue, respaldos y recuperación

## Requisitos

- Node.js 22 o superior.
- PostgreSQL 14 o superior para producción (SQLite sirve para desarrollo y para una instalación de un solo usuario).
- Un volumen persistente para archivos, o un bucket S3 / Supabase Storage.

## Variables de entorno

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

## Opción A · Docker Compose (PostgreSQL incluido)

```bash
cp .env.example .env
# edite .env: APP_SECRET y POSTGRES_PASSWORD
docker compose up -d --build
docker compose logs -f app
```

La aplicación queda en `http://localhost:8080`. El volumen `pgdata` conserva la base y `files` conserva los XML y estados de cuenta.

## Opción B · Servicio administrado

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

## Migración inicial

```bash
DATABASE_URL=postgres://... node scripts/migrate.js
```

Es idempotente: crea lo que falta y registra la versión del esquema.

## Respaldos

### 1. Base de datos

PostgreSQL:

```bash
pg_dump --format=custom --file=respaldo-$(date +%F).dump "$DATABASE_URL"
```

SQLite: copie `data/erp.db` con la aplicación detenida, o use `sqlite3 data/erp.db ".backup 'respaldo.db'"`.

### 2. Archivos

`tar -czf archivos-$(date +%F).tar.gz "$DATA_DIR/files"`, o active la versión y el ciclo de vida del bucket si usa `s3`.

### 3. Respaldo lógico por empresa (incluido en la aplicación)

`POST /api/c/:id/backup` con sesión de administrador. Genera un JSON con todas las tablas de esa empresa y su checksum SHA-256. Sirve para entregar la contabilidad de un cliente sin exponer a los demás.

Frecuencia sugerida: diaria automática de la base y de los archivos; respaldo lógico mensual por empresa al cierre.

## Recuperación

### Base completa

```bash
pg_restore --clean --if-exists --dbname="$DATABASE_URL" respaldo-2026-11-30.dump
```

SQLite: detenga el servicio, reemplace `data/erp.db` por el respaldo y arranque.

### Empresa individual

1. Administración → **Restaurar respaldo**.
2. Seleccione el JSON.
3. Confirme y escriba `RESTAURAR`.

El procedimiento reemplaza únicamente los datos de esa empresa, desactiva la verificación de llaves durante la transacción y la restaura al terminar. Queda registrado en la bitácora.

### Verificación de que el respaldo sirve

Un respaldo no comprobado no es un respaldo. La prueba `respaldos: exportación y restauración con verificación` altera un dato, restaura y confirma que volvió el valor original. Repita ese ejercicio en producción al menos una vez al trimestre con una base de staging.

## Operación

- **Bitácora**: Administración muestra los últimos 300 eventos; la tabla `audit_log` conserva todo.
- **Sesiones**: expiran a las 12 h; se revocan al cerrar sesión. Para invalidar todas las de un usuario: `UPDATE sessions SET revoked_at = now() WHERE user_id = ...`.
- **Cierre de periodo**: bloquea altas y modificaciones; se revierte desde el mismo módulo, con registro.
- **Escalado**: el servidor es sin estado (la sesión vive en la base). Puede correr varias instancias detrás de un balanceador; los archivos deben estar en `s3` o en un volumen compartido.

## Lo que este documento no puede afirmar

No se incluye una URL de producción porque este entorno no tiene acceso a la cuenta de hosting ni a las credenciales del contribuyente. El despliegue está preparado (Dockerfile, Compose, variables, migración, healthcheck) pero **no ejecutado** en un proveedor. Cualquier afirmación de "ya está en la nube" sin ese paso sería falsa.
