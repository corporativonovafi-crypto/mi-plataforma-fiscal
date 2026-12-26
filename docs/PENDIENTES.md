# Pendientes

Lo que **no** está terminado. Lo que aquí aparece no debe anunciarse como hecho. Lo que sí funciona está
en `ESTADO.md` y cada caso numérico en `docs/PRUEBAS.md`.

## Nómina y Facturación (esqueleto, por instrucción del usuario)

- Los 13 módulos anunciados con «Próximamente»: trabajadores, altas y salario, contratos, nómina firmada,
  finiquitos, créditos Fonacot/Infonavit, incapacidades, pólizas de nómina, emitir y cancelar CFDI,
  catálogos, CSD y envío por correo. Sus rutas responden 501.
- Por eso mismo quedan sin resolver: ISN calculado desde nómina (hoy es calculadora por estado), la
  «vista desde nómina» del cruce EFOS y la lectura del layout oficial EMA/EBA (hoy importa un CSV simple).

## Depende de usted (está listo para que lo cargue o lo pruebe)

- **e.firma real**: la descarga masiva ya verifica la solicitud y descarga e importa los paquetes; la
  llamada al SAT no se ha podido probar aquí. Cargue `.cer`, `.key` y contraseña en *Descarga SAT* y use
  «Enviar al SAT» → «Verificar» → «Bajar paquete».
- **XSD oficiales** de Contabilidad Electrónica: cárguelos en *Contabilidad electrónica → Esquemas XSD*.
  La revisión ya valida raíz, namespace, atributos obligatorios y declarados, tipo, longitud, patrón y
  cardinalidad, pero **no es el validador XSD completo** (no resuelve tipos por nombre, herencia,
  `xs:choice` ni varios namespaces). Si el XSD oficial nombra distinto los atributos o no usa `<Ctas>`,
  la revisión lo reportará y habrá que corregir los generadores de `src/domain/sat/ce.js`.
- **Leyes** (textos oficiales), **UMA**, **INPC**, **tarifas de ISN**, **umbrales de PLD** y **listas 69 y
  69-B**: se cargan desde la aplicación; sin ellos los módulos avisan en lugar de inventar.
- **Constancia de Situación Fiscal real**: el lector está probado con un PDF de prueba con el formato
  textual; si el PDF del SAT cambia de texto, hay que ajustar `src/domain/csf.js`.
- **Restauración de respaldo**: probada de ida y vuelta en la suite (respaldo, borrado, restauración y
  rechazo si la empresa no coincide); falta probarla con un archivo real de producción y con el respaldo
  grande de un RFC con muchos CFDI.
- **Vercel en producción**: no se ha probado la descarga de balanza en Excel ni el tiempo de las funciones;
  la purga de RFC a 30 días corre al consultar la cartera, no con un verificador programado.

## Pendientes menores que quedan en la plataforma

### Bloque 3 · Cumplimiento
- **Sellos**: el tipo CSD/FIEL se elige a mano (no se deduce del certificado). Las alertas de vencimiento
  ya se muestran al entrar al Dashboard.
- **Bóveda**: la bitácora por acceso ya se consulta desde la fila (alta, ediciones, consultas, intentos
  negados, revocaciones y reactivaciones).

### Bloque 4 · Fiscal
- **Moneda extranjera**: la revaluación es por posición de cuenta (no por documento) y no genera el CFDI
  de la ganancia cambiaria.
- **Depreciación**: prorratea el mes de adquisición (opción por empresa), maneja baja por siniestro con
  recuperación inmediata y recuperación posterior (disminuye la pérdida). Falta sólo la baja por robo con
  recuperación parcial ya registrada.
- **Pagos provisionales**: ya reporta el pago en exceso cuando lo pagado supera el impuesto acumulado; no
  arma la solicitud de devolución ni compensación de ese exceso.
- **Pérdidas fiscales**: la actualización mensual usa el INPC del mes capturado o, si falta, el del año
  (y avisa); no hace la actualización automática mes a mes.
- **Saldos a favor**: registro, compensación, actualización y pago de lo indebido; no arma la declaración
  ni la solicitud de devolución.
- **CUFIN/CUCA**: arrastran el saldo del ejercicio anterior (CUCA con INPC) y ya informan la CUFIN por acción;
  falta el detalle de la integración de la CUFIN del ejercicio (partidas que la modifican).

### Bloque 5 · PLD
- La detección usa los CFDI en efectivo (forma de pago 01) y la captura manual; no lee estados de cuenta.
- El aviso se entrega en CSV y XML de apoyo para capturarlo en el portal del SPPLD (no se automatiza el
  portal) y el informe en ceros en PDF; no genera el formato oficial del SPPLD.
- El expediente del cliente es una ficha (identificación, comprobante, PEP, riesgo); no guarda documentos.

### Bloque 6 · IA contable
- El intérprete es determinista (reglas), sin modelo externo; **19 de 20** instrucciones ficticias bien
  resueltas. Falla cuando el concepto no está en el catálogo o hay dos cuentas con el mismo nombre.
- Ya aprende de las correcciones: cuando pregunta y el contador responde con una cuenta, se guarda la regla
  (concepto → cuenta) y el siguiente concepto igual ya no pregunta. Falta aprender de una corrección hecha
  directamente en la póliza, sin pasar por la pregunta.

### Cartera de clientes
- La migración desde CONTPAQi en el paso 4 abre la pantalla de importación; no se ejecuta dentro del
  asistente.
- Eliminar un RFC borra también el ZIP de respaldo que se guardó en la empresa (descárguelo antes de que
  se cumplan los 30 días).
- No hay reasignación masiva de un RFC entre despachos: es por invitación de administrador.

### Otros
- **Visor de CFDI**: la vista preliminar es en pantalla; no imprime ni guarda nada.
- **Buzón**: la evidencia se puede adjuntar al atender, después o reemplazarse por otra.
