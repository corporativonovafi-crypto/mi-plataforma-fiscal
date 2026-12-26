/**
 * Fixtures de CONTPAQi 100 % ficticios, generados en memoria.
 *
 * Reproducen los casos que aparecieron en archivos reales sin contener ningún
 * dato de cliente: importes con uno y dos decimales, partidas en cero,
 * asociaciones AM/AD intercaladas, acentos y ñ en Windows-1252, póliza de
 * orden (tipo 4) y un archivo con tipo fuera de catálogo para probar la
 * detención y el mapeo.
 *
 * No se leen archivos del disco: las pruebas funcionan igual en CI.
 */

import { buildRecord } from '../src/export/contpaqi.js';

const GUID = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const UUID = (n) => `AAAAAAAA-0000-4000-8000-${String(n).padStart(12, '0')}`;

const P = (v) =>
  buildRecord('P', {
    clase: '1',
    idDiario: '0',
    sistOrig: '11',
    impresa: '0',
    ajuste: '0',
    ...v,
  });

// El importe se pasa como texto para poder variar los decimales, que es lo que
// hacía el archivo original.
const M1 = (v) => buildRecord('M1', { idDiario: '0', importeME: '0.0', fechaAplicacion: '20250131', ...v });

/**
 * Archivo ficticio con los cuatro tipos.
 * @param {{tipoExtra?: string}} opts tipoExtra añade una póliza con ese TipoPol.
 */
export function fixtureContpaqi({ tipoExtra = null } = {}) {
  const lineas = [
    // 1 · Ingresos (dos decimales, acentos y AM intercalado)
    P({ fecha: '20250115', tipo: '1', folio: 1, concepto: 'INGRESOS POR SERVICIOS — AÑO 2025', guid: GUID(1) }),
    M1({ cuenta: '9101', tipoMovto: '0', importe: '23200.00', concepto: 'COBRO CLIENTE' }),
    M1({ cuenta: '9401', tipoMovto: '1', importe: '20000.00', concepto: 'INGRESO' }),
    buildRecord('AM', { uuid: UUID(1) }),
    M1({ cuenta: '9202', tipoMovto: '1', importe: '3200.00', concepto: 'IVA TRASLADADO' }),

    // 2 · Egresos (provisión de nómina, con acentos)
    P({ fecha: '20250120', tipo: '2', folio: 1, concepto: 'PROVISIÓN DE NÓMINA ENERO', guid: GUID(2) }),
    M1({ cuenta: '9603', tipoMovto: '0', importe: '8000.00', concepto: 'SUELDOS' }),
    M1({ cuenta: '9203', tipoMovto: '1', importe: '800.00', concepto: 'ISR RETENIDO' }),
    M1({ cuenta: '9204', tipoMovto: '1', importe: '200.00', concepto: 'IMSS OBRERO' }),
    buildRecord('AD', { uuid: UUID(2) }),
    M1({ cuenta: '9205', tipoMovto: '1', importe: '7000.00', concepto: 'SUELDOS POR PAGAR' }),

    // 3 · Diario (un solo decimal y dos partidas en cero)
    P({ fecha: '20250125', tipo: '3', folio: 1, concepto: 'AJUSTE DE REDONDEO', guid: GUID(3) }),
    M1({ cuenta: '9101', tipoMovto: '0', importe: '3500.0', concepto: 'AJUSTE' }),
    M1({ cuenta: '9107', tipoMovto: '0', importe: '0.0', concepto: 'SIN IMPORTE' }),
    M1({ cuenta: '9401', tipoMovto: '1', importe: '3500.0', concepto: 'AJUSTE' }),
    M1({ cuenta: '9401', tipoMovto: '1', importe: '0.0', concepto: 'SIN IMPORTE' }),

    // 4 · Orden (cuentas 98xx)
    P({ fecha: '20250131', tipo: '4', folio: 1, concepto: 'ORDEN: JUICIO LABORAL', guid: GUID(4) }),
    M1({ cuenta: '9801', tipoMovto: '0', importe: '100000.00', concepto: 'ORDEN DEUDORA' }),
    M1({ cuenta: '9802', tipoMovto: '1', importe: '100000.00', concepto: 'ORDEN ACREEDORA' }),
  ];

  if (tipoExtra) {
    lineas.push(
      P({ fecha: '20250131', tipo: tipoExtra, folio: 2, concepto: 'POLIZA DE TIPO NO CATALOGADO', guid: GUID(5) }),
      M1({ cuenta: '9101', tipoMovto: '0', importe: '100.00' }),
      M1({ cuenta: '9401', tipoMovto: '1', importe: '100.00' }),
    );
  }

  return Buffer.from(lineas.join('\r\n') + '\r\n', 'latin1');
}

/** Archivo con errores deliberados, uno por tipo de defecto. */
export function fixtureConErrores() {
  const lineas = [
    P({ fecha: '20250115', tipo: '3', folio: 1, concepto: 'POLIZA BUENA', guid: GUID(10) }),
    M1({ cuenta: '9101', tipoMovto: '0', importe: '100.00' }),
    M1({ cuenta: '9401', tipoMovto: '1', importe: '100.00' }),

    P({ fecha: '20251301', tipo: '3', folio: 2, concepto: 'FECHA IMPOSIBLE', guid: GUID(11) }),
    M1({ cuenta: '9101', tipoMovto: '0', importe: '50.00' }),
    M1({ cuenta: '9401', tipoMovto: '1', importe: '40.00' }),
    M1({ cuenta: 'ABC', tipoMovto: '0', importe: '10.00' }),
    'XX registro desconocido',
  ];
  return Buffer.from(lineas.join('\r\n') + '\r\n', 'latin1');
}

/** Cuentas que usan los fixtures (ficticias). */
export const CUENTAS_FIXTURE = [
  ['9101', 'BANCOS FICTICIOS', 'activo', 'D'],
  ['9107', 'PARTIDAS POR IDENTIFICAR', 'activo', 'D'],
  ['9202', 'IVA TRASLADADO', 'pasivo', 'A'],
  ['9203', 'ISR RETENIDO POR PAGAR', 'pasivo', 'A'],
  ['9204', 'IMSS POR PAGAR', 'pasivo', 'A'],
  ['9205', 'SUELDOS POR PAGAR', 'pasivo', 'A'],
  ['9401', 'INGRESOS POR SERVICIOS', 'ingresos', 'A'],
  ['9603', 'SUELDOS Y SALARIOS', 'gastos', 'D'],
  ['9801', 'ORDEN DEUDORA', 'orden', 'D'],
  ['9802', 'ORDEN ACREEDORA', 'orden', 'A'],
];
