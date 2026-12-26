# Plataforma Contable

Aplicación web de contabilidad y cumplimiento fiscal mexicano: catálogo de cuentas, CFDI, estados de cuenta, Contabilizador, pólizas, provisiones, estados financieros, contabilidad electrónica y DIOT, con un motor que aprende de la forma de contabilizar de cada empresa.

No es una maqueta: hay base de datos real, servidor, autenticación, archivos permanentes y 170 pruebas automatizadas, aprobadas en SQLite y en PostgreSQL, sin omisiones.

## Arranque en 3 comandos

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

## Comandos

| Comando | Qué hace |
|---|---|
| `npm start` | Servidor en el puerto 3000 |
| `SEED_DEMO=1 npm start` | Crea la empresa ficticia si la base está vacía |
| `npm test` | 170 pruebas en el motor indicado por `TEST_DATABASE_URL` (SQLite por omisión) |
| `npm run check` | Contrato interfaz ↔ API (rutas, vistas, selectores) |
| `npm run docs` | Regenera `DOCUMENTACION.md` desde los Markdown del repo |
| `npm run fixtures` | Regenera CFDI, estados de cuenta y ZIP de prueba |
| `node scripts/migrate.js` | Aplica el esquema |

## Qué está implementado y probado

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

## Qué no está terminado

Ver [docs/PENDIENTES.md](docs/PENDIENTES.md). En resumen: la descarga del SAT está implementada como cliente pero **no probada contra el SAT** (requiere e.firma o CIEC del contribuyente); la validación contra XSD oficial requiere cargar el esquema del SAT; y la respuesta del asistente es determinista, no generativa.

## Documentación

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
