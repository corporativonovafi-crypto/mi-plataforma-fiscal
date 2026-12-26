# Revisión global · visión de producto y de producción

Revisión del proyecto completo hecha antes de entregar. El estado de cada módulo está en `ESTADO.md`,
los pendientes en `docs/PENDIENTES.md` y las decisiones tomadas sin el usuario en `docs/DECISIONES.md`.

## 1. Qué necesita la plataforma para funcionar en producción (Vercel + Neon + Supabase)

### Variables de entorno

| Variable | Obligatoria | Para qué |
|---|---|---|
| `DATABASE_URL` | sí | Neon (PostgreSQL). Sin `?sslmode=require` en Vercel suele fallar la conexión. |
| `APP_SECRET` | sí | Cifra llaves de IA, contraseñas de la bóveda y la llave `.key` de la e.firma. Si se cambia, lo cifrado deja de leerse. |
| `SESSION_SECRET` (si aplica en el código de sesiones) | sí | Firma de la cookie de sesión. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET` | no (sólo con Supabase Storage) | Guardar XML, PDF, respaldos y paquetes fuera del disco. |
| `RATE_LIMIT_LOGIN_IP`, `RATE_LIMIT_LOGIN_CUENTA` | no | Se dejan vacías: 30 y 8 intentos por minuto. |

Nada de esto se guarda en el repositorio; `.env.example` documenta el formato.

### Migraciones

- `npm run migrate` (o el script equivalente del proyecto) crea las tablas que falten. Es idempotente.
- **Antes de migrar**: respaldo de la base (`pg_dump`). En este corte se agregaron columnas y tablas
  (moneda con naturaleza, bajas de activos, declaraciones anuales, `ce_xsd`, `ai_instrucciones`, columnas
  de e.firma y de borrado diferido en `companies`). Todas son aditivas; no se borra nada.
- El Anexo 24 (CSV de códigos agrupador) viaja en el repositorio y se **auto-importa** la primera vez que
  se crea un RFC con catálogo SAT (1,068 cuentas), así que en una instalación nueva no hay que cargarlo a
  mano para que el asistente funcione.

### Crons y trabajos programados

En el plan gratuito de Vercel los crons se limitan y en este entorno no se pueden programar. Hoy:

- La **purga de RFC a los 30 días** corre al consultar la cartera (`GET /api/clientes`), no con un cron.
- El **envío de avisos** y los recordatorios no existen: son alertas al iniciar sesión.
- La **descarga masiva** se dispara a mano desde la pantalla.

Si se quiere cron: una función `/api/cron/purga` que llame a `clientes.ejecutarEliminaciones()` y otra que
recorra notificaciones del buzón. Queda anotado como pendiente de infraestructura, no de dominio.

### Permisos

- Roles por RFC: `admin`, `contador`, `revisor`, `auxiliar`, `consulta`. Sólo el administrador del RFC
  archiva, elimina, transfiere e invita.
- Permisos por acción del usuario (`consultar`, `crear`, `editar`, `contabilizar`, `exportar`,
  `administrar`), verificados en `companyRoute`.
- El superadministrador (`is_superadmin`) carga catálogos oficiales: índices, tarifas de ISN, umbrales de
  PLD, listas 69-B, XSD y catálogo del SAT, y revoca accesos de la bóveda.
- El aislamiento se prueba por HTTP en `test/auditoria.test.js`: otro contador recibe 403/404 en lectura,
  exportación, archivar, eliminar, transferir, invitar y salir.

### Límites de Vercel (30 s y 4.5 MB)

- **30 segundos**: la importación de CFDI, la descarga masiva de paquetes y la generación de una balanza
  anual pueden pasarse con empresas grandes. Lo que ya está acotado: los paquetes se importan por lote
  (una llamada por paquete), la creación de catálogo SAT tarda ~1–2 s (1,068 cuentas), la revisión XSD es
  por archivo y mes. Lo que **no** está acotado todavía: un ZIP de CFDI de más de ~2,000 XML en una sola
  llamada y la descarga de un paquete completo del SAT (base64 grande) en una sola función.
- **4.5 MB** de cuerpo de petición: un paquete del SAT comprimido suele pesar menos, pero uno de nómina
  anual puede acercarse. El límite hay que vigilarlo al cargar ZIP; hoy la plataforma no trocea el archivo
  subido. La exportación de Excel/PDF se genera en memoria y se responde completa: con miles de partidas
  puede acercarse al límite de respuesta.
- Recomendación operativa: en Vercel, función Node 20+, memoria 1024 MB para las rutas de importación.

## 2. Recorrido de un contador real, de punta a punta

| # | Paso | Estado | Nota |
|---|---|---|---|
| 1 | Crear cuenta e iniciar sesión | funciona | Registro/invitación, sesión con cookie firmada, límite de intentos. |
| 2 | Agregar 3 RFC (asistente) | funciona | Pasos datos → catálogo → ejercicio; lee la CSF en PDF; catálogo SAT completo (1,068 cuentas) o base; no permite RFC repetido; archivar/reactivar; eliminar con respaldo ZIP y 30 días. |
| 3 | Cargar CFDI (XML/ZIP) | funciona | Ingesta con validación de RFC propio, deduplicación por UUID, árbol recibidos/emitidos y visor con todas las columnas. Límite: ZIP muy grandes en una llamada. |
| 4 | Provisionar (Contabilizador) | funciona con limitaciones | Reglas por proveedor con aprendizaje y propuestas en borrador; requiere el mapeo de cuentas confirmado. La IA por instrucciones propone 19/20 casos ficticios. |
| 5 | Conciliar bancos | funciona | Importación CSV/Excel/PDF de texto, propuestas por confianza, aceptar/descartar (descartes persistentes), aceptar genera **póliza en borrador** y el reporte banco vs libros está en el modal del mes. |
| 6 | IVA del mes en flujo de efectivo | funciona | Pantalla por mes con trasladado, acreditable, retenido y pendiente de cobro/pago; PPD, pagos parciales, PUE. |
| 7 | Pago provisional de ISR | funciona | Coeficiente desde la declaración anual capturada, PTU disminuida, pagos anteriores acumulados. |
| 8 | Balanza y estados financieros | funciona (básico en exportación masiva) | Pantallas y exportación a Excel/PDF/TXT; ver límite de tamaño. |
| 9 | Contabilidad electrónica | funciona con limitaciones | XML de catálogo, balanza, pólizas y auxiliares; la revisión contra el XSD cargado es un subconjunto (raíz, namespace, atributos, tipo, longitud, patrón y cardinalidad). |
| 10 | Cierre del ejercicio | funciona | Cierre en periodo 13, reapertura, apertura del ejercicio; original contabilizada y contra-póliza; probado que cerrar → reabrir → volver a cerrar da los mismos números. |
| 11 | Cumplimiento (sellos, buzón, expediente, EFOS, e.firma) | funciona; descarga masiva sin probar contra el SAT | La e.firma se guarda cifrada y firma; la llamada real al SAT falta probarla con la del contribuyente. |
| 12 | Cartera con varios RFC aislados | funciona | Aislamiento por HTTP probado; equipo por RFC, transferencia por invitación, alertas por RFC. |
| 13 | Nómina y Facturación | esqueleto | Por instrucción del usuario; sus rutas responden 501. |

## 3. Lista priorizada de lo que falta (sin Nómina ni Facturación)

1. **Probar la descarga masiva con la e.firma real** y corregir lo que el SAT responda (la lógica de
   verificación y de importación de paquetes ya está y se prueba con ZIP ficticios).
2. **Validador XSD completo** (tipos por nombre, herencia, `xs:choice`, varios namespaces) o un validador
   externo; hoy es un subconjunto honesto.
3. **Acotar trabajos largos** en Vercel: importación de ZIP grandes por lotes, descarga de paquete en varias
   llamadas y exportaciones que se transmitan por partes.
4. **Cron de purga y de avisos** (buzón y PLD) en `/api/cron/*`.
5. **ISN desde nómina**, «vista desde nómina» del cruce EFOS y layout oficial EMA/EBA: dependen de Nómina.
6. **Depreciación**: prorrateo del mes de adquisición y baja por siniestro ya están; queda el siniestro con recuperación posterior al reconocimiento.
7. **Periodos cerrados**: bloquear contabilización en periodo cerrado en todos los caminos (hoy lo valida
   la creación de póliza; conviene probarlo también desde conciliación y desde la IA).
8. **Restauración de respaldo** ya probada de ida y vuelta en la suite; falta con un archivo real de producción y la bitácora filtrada por acceso de la bóveda.
9. **Aprendizaje de la IA** a partir de correcciones de cuenta (hoy se corrige la póliza, no la regla).
10. **Bordes menores**: reemplazar evidencia del buzón, ISN con histórico de tarifas por fecha, CUFIN por
    acción, reasignación masiva de RFC entre despachos.
