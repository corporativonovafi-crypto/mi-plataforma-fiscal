# Decisiones tomadas sin el usuario

Criterio: ante ambigüedad se elige la opción más segura y conservadora; nada irreversible se hace sin
dejarlo documentado. Todo lo que depende del usuario está en `ESTADO.md`.

## Contabilidad y cálculo

| Tema | Decisión | Por qué |
|---|---|---|
| Moneda extranjera | La naturaleza (activo/pasivo) se toma del tipo de la cuenta contable; si no es pasivo se trata como activo. Se invierte el signo en pasivos: sube el tipo de cambio y hay pérdida. | Es la interpretación de la NIF y evita que un proveedor en USD genere una utilidad falsa. |
| Cuentas de resultado cambiario | Se rechazan cuentas que no sean de las familias 701/702 del Anexo 24; por omisión 701.01 y 702.01. | El usuario pidió validarlas contra el Anexo 24; mejor rechazar que contabilizar en una cuenta equivocada. |
| Baja de activos | En destrucción o donación no se captura precio y la pérdida es el valor contable completo. La venta a crédito exige cuenta de clientes (105.xx). | Sin precio no hay ingreso que reconocer; la contrapartida a crédito sólo puede ser clientes. |
| Inicio de la depreciación | Por omisión el mes de adquisición; opcionalmente el mes siguiente (ajuste por empresa). | Conserva lo que ya hacía y permite el criterio más prudente sin romper datos. |
| Partidas en cero | No se envían partidas con cargo y abono en cero (activo sin depreciación acumulada). | Las reglas contables de la plataforma rechazan pólizas con partidas vacías. |
| Pérdidas fiscales | El factor es INPC del mes de aplicación / INPC de diciembre del ejercicio de origen; si falta el INPC del mes se usa el del año y se avisa. | La ley actualiza por meses; el aviso evita que un factor 1 pase inadvertido. |
| Coeficiente de utilidad | Se calcula con la anual capturada (utilidad/ingresos, 4 decimales); si no hay anual del año anterior se pide el coeficiente en lugar de inventarlo. | Art. 14 LISR; mejor detenerse que suponer. |
| PTU | Si no se captura, se toma de la anual del mismo ejercicio (0 si no hay). | Evita duplicar la captura y respeta lo ya declarado. |
| CUFIN/CUCA | Sin saldo inicial capturado se arrastra el del ejercicio anterior; la CUCA se actualiza por INPC de cierre (factor 1 y aviso si no hay INPC). | La CUFIN no se actualiza; la CUCA sí. |

## Cumplimiento, PLD y descarga masiva

| Tema | Decisión | Por qué |
|---|---|---|
| e.firma | La llave `.key` y su contraseña se cifran con `APP_SECRET` y nunca se devuelven al navegador; si la contraseña no abre la llave se rechaza al cargarla. | Un error de contraseña se detecta al guardar, no al intentar firmar. |
| Firma | XMLDSig RSA-SHA1, como pide el SAT; el digest se calcula sobre el elemento `<des:solicitud>` sin la firma. | Es el esquema que usan las implementaciones conocidas. |
| Paquetes | La importación usa la misma ingesta que el XML suelto: deduplica por UUID y valida RFC propio. | Un paquete repetido no debe duplicar CFDI ni pólizas. |
| Aviso PLD | Se entrega CSV y XML de apoyo y el informe en ceros en PDF; **no** se genera el formato oficial del SPPLD. | No se pudo verificar el formato oficial; se documenta como pendiente en vez de inventar un layout. |
| Umbrales y UMA | Sin umbral cargado o sin UMA no se calcula: se avisa. | Son valores oficiales que cambian; no se escriben en el código. |
| Buzón | Los días inhábiles los carga el superadministrador; sin ellos el plazo corre en días hábiles de calendario. | Más vale un plazo conservador que uno inventado. |

## Cartera, seguridad y datos

| Tema | Decisión | Por qué |
|---|---|---|
| Archivar | Archivar pone `is_active = 0` y marca `archived_at`; los datos quedan intactos y se reactiva. | Es reversible y saca al RFC de la lista activa y del selector. |
| Eliminar | Respaldo ZIP (JSON + XML) antes de pedir la eliminación; confirmación escribiendo el RFC; 30 días; la bitácora se guarda sin `company_id` para que sobreviva al borrado en cascada. | Deja constancia de quién lo pidió y permite cancelar. |
| Purga | Se ejecuta al consultar la cartera; no hay cron en este entorno. | Sin programador disponible, la alternativa es que nunca corra. |
| Aislamiento | Toda acción sobre un RFC pasa por `requireCompanyAccess`; invitar y transferir exige ser administrador del RFC. | El rol se revisa en el servidor, no en la pantalla. |
| Catálogo SAT | Al crear un RFC con catálogo SAT se importa el Anexo 24 incluido en el repositorio si aún no está. | Que un RFC nuevo no nazca vacío por un paso olvidado. |
| Máscara | Catálogo base del despacho con máscara 4-3-3; catálogo SAT con 3-2-4. | Son las estructuras con las que se probaron los generadores. |
| Pruebas con PostgreSQL | Se usa un PostgreSQL embebido instalado fuera del proyecto, nunca como dependencia. | No debe viajar en el ZIP ni instalarse en Vercel. |

## Lo que no se tocó a propósito

- Nómina y Facturación siguen como esqueleto: el usuario lo pidió expresamente.
- No se automatiza ningún portal (SAT, IMSS, Infonavit, Fonacot, estatales, SPPLD) ni se evade captcha.
- No se borran datos de usuario sin respaldo previo y confirmación explícita.
