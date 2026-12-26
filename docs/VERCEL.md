# Despliegue en GitHub + Vercel

## Lo que cambia en Vercel

Vercel ejecuta funciones serverless, no un servidor permanente. Eso obliga a tres cambios, ya resueltos en el código:

| En un servidor | En Vercel | Cómo quedó resuelto |
|---|---|---|
| `node:sqlite` en disco | No hay disco persistente | PostgreSQL obligatorio (`DATABASE_URL`). Si falta, la app falla con un mensaje explícito en lugar de arrancar en modo degradado |
| Archivos en `DATA_DIR` | `/tmp` es efímero | `STORAGE_DRIVER=s3` obligatorio; guardar en local lanza error claro |
| `http.createServer` | Handler `(req, res)` | `src/app.js` expone `createApp()`; lo usan `server.js` y `api/[...path].js` |

El código de negocio, las rutas, la sesión y las pruebas son los mismos en ambos entornos. La diferencia es sólo el transporte.

## Requisitos previos

1. Repositorio en GitHub.
2. Cuenta en Vercel.
3. Base PostgreSQL en la nube: **Neon**, **Supabase** o **Vercel Postgres**. Copie la cadena de conexión.
4. Almacén de archivos compatible S3: **Supabase Storage** (lo más simple), Cloudflare R2 o AWS S3.

### Crear el bucket en Supabase Storage

1. Supabase → Storage → **New bucket** → nombre `documentos` → privado.
2. Copie la URL del proyecto: `https://<proyecto>.supabase.co`.
3. Use la clave `service_role` (Settings → API). **Nunca** la exponga en el frontend: sólo vive en variables de entorno del servidor.

## Subir a GitHub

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

## Configurar Vercel

### Opción A · Panel web (recomendada)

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

### De dónde salen las llaves en Supabase

**Project Settings → Storage → S3 Connection** (en algunos proyectos aparece como *Storage → S3 access keys*). Ahí Supabase muestra, para un proyecto concreto:

| Dato de Supabase | Variable |
|---|---|
| Endpoint (`https://<ref>.supabase.co/storage/v1/s3`) | `S3_ENDPOINT` |
| Region (`us-east-1`, `sa-east-1`, …) | `S3_REGION` |
| Access key ID | `S3_ACCESS_KEY` |
| Secret access key | `S3_SECRET_KEY` |

Las llaves se crean en esa misma pantalla (*New access key*); el secreto se muestra **una sola vez**. El bucket se crea en **Storage → New bucket**, privado, con el nombre que ponga en `S3_BUCKET`.

### Qué funciona con `S3_TOKEN` y qué exige las llaves S3

| Operación | `S3_TOKEN` (service_role) | `S3_ACCESS_KEY` + `S3_SECRET_KEY` |
|---|---|---|
| Guardar XML, PDF y estados de cuenta desde el servidor | Sí | Sí |
| Descargar un archivo guardado | Sí | Sí |
| **URL firmada para que el navegador suba directo** (archivos > 4.5 MB) | **No**: Supabase no permite firmar con el token de servicio; la app responde `directa: false` y explica el motivo | **Sí**: firma SigV4 con caducidad (15 min por omisión) |

Con sólo `S3_TOKEN` todo funciona excepto la carga directa: los archivos de más de 4.5 MB chocarán con el límite del cuerpo de una función de Vercel y la interfaz mostrará el aviso con el motivo exacto. Para habilitarla, agregue las tres variables del modo llaves (`S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`) y **use el endpoint `/storage/v1/s3`**; el modo token y el modo llaves no comparten ruta.

> La firma SigV4 está implementada y probada en su estructura (caducidad, alcance y cambio de firma al cambiar la ruta), pero **no se ha ejecutado contra un bucket real** porque este entorno no tiene credenciales de Supabase.

5. **Deploy**.

### Opción B · CLI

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

## Crear el primer administrador

### Camino recomendado: flujo de GitHub Actions (sin instalar Node)

`.github/workflows/crear-superadmin.yml` crea el usuario y su primera empresa desde el navegador.

1. **Settings → Secrets and variables → Actions → New repository secret**:
   - `DATABASE_URL`: la misma cadena de Neon/Supabase que usa Vercel (sin `channel_binding`).
   - `ADMIN_PASSWORD`: la contraseña del usuario (mínimo 10 caracteres).
2. **Actions → «Crear superadministrador» → Run workflow** y llene correo, nombre, razón social, RFC y régimen.
3. El flujo ejecuta `scripts/create-admin.js --superadmin` con `ADMIN_PASSWORD` en el entorno; la contraseña nunca aparece en la salida ni en el historial.
4. Las entradas del formulario se pasan como variables de entorno (`IN_EMAIL`, `IN_NOMBRE`, `IN_EMPRESA`, `IN_RFC`, `IN_REGIMEN`) y el script las cita con `"$IN_EMAIL"`. **No se interpolan dentro de `run:`**: un valor con comillas, `$()` o saltos de línea se trataría como texto y no como comando.

Si el usuario ya existe, el flujo falla al intentar crearlo: cámbielo desde la propia aplicación o use otro correo.

### Alternativa: desde su equipo

```bash
DATABASE_URL='postgres://…' ADMIN_PASSWORD='…' node scripts/create-admin.js \
  --email usted@despacho.mx --name "Su Nombre" \
  --company "RAZÓN SOCIAL SA DE CV" --rfc XXXX010101XXX --superadmin
```

Sin `ADMIN_PASSWORD`, el script pide la contraseña por consola. No use `SEED_DEMO` en producción: la empresa ficticia tiene credenciales conocidas y el código ya no la crea si falta la bandera explícita.

## Verificación después del despliegue

```bash
curl https://<proyecto>.vercel.app/healthz
# {"ok":true,"data":{"status":"up","dialect":"postgres",...}}

curl -X POST https://<proyecto>.vercel.app/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"usted@despacho.mx","password":"…"}'
```

Luego, en el navegador: inicie sesión, suba un CFDI, suba un estado de cuenta, procese el mes y confirme que al recargar en otro equipo los datos siguen ahí. Si eso funciona, la persistencia es real; si el CFDI desaparece, el almacén no está configurado y la app habrá devuelto un error explícito.

## Límites de la plataforma que afectan el uso

| Límite de Vercel | Efecto | Mitigación |
|---|---|---|
| Cuerpo de petición ≈ 4.5 MB | Un ZIP de CFDI muy grande se rechaza antes de llegar a la app | Suba los paquetes por partes o cargue los XML sueltos |
| Duración máxima de función | El proceso mensual con miles de movimientos puede exceder el tiempo | Procese por banco o por quincena; `maxDuration` está en 30 s |
| Sin trabajos en segundo plano | No hay proceso nocturno propio | Use **Vercel Cron** para llamar a un endpoint de respaldo, o programe el respaldo desde su equipo |
| Instancia efímera | La migración corre en la primera petición de cada instancia nueva | Es idempotente; el primer acceso después de un despliegue tarda un poco más |
| Región | La función debe quedar cerca de la base | Elija la misma región para proyecto y base de datos |

## Respaldos en Vercel

El respaldo lógico por empresa (`POST /api/c/:id/backup`) sigue funcionando: escribe el JSON en el almacén S3. Para la base completa use el respaldo del proveedor (Neon y Supabase tienen copias automáticas) o `pg_dump` desde su equipo:

```bash
pg_dump --format=custom --file=respaldo-$(date +%F).dump "$DATABASE_URL"
```

## Costos y advertencia

El plan gratuito de Vercel y de las bases gestionadas tiene límites de cómputo, almacenamiento y transferencia. Para uso contable real —con obligación de conservar información fiscal— revise los términos del proveedor y contrate un plan con respaldo y retención adecuados. Este documento describe la configuración técnica; no sustituye la evaluación de cumplimiento que exige la operación de un despacho.

## Lo que no se ha probado

El despliegue en Vercel **no se ejecutó** desde este entorno: no hay cuenta ni credenciales. Lo que sí está probado localmente es el mismo handler que Vercel invocará (`api/[...path].js` se ejecutó contra un servidor HTTP de prueba y respondió igual que `server.js`), y la aplicación funciona con PostgreSQL mediante el mismo API de datos. Cualquier afirmación de "ya está en producción" sin un despliegue real sería falsa.
