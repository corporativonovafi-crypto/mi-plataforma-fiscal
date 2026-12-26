/**
 * Genera los archivos de prueba (CFDI XML, estados de cuenta CSV y un ZIP).
 * Todos los datos son ficticios y verificables a mano.
 *
 *   node scripts/make-fixtures.js
 */

import fs from 'node:fs';
import path from 'node:path';
import { buildZip } from '../src/export/xlsx.js';

const OUT = path.join(process.cwd(), 'fixtures');
fs.mkdirSync(OUT, { recursive: true });

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const RFC_EMP = 'DEMO010101AB1';
const NOMBRE_EMP = 'EMPRESA DEMO FICTICIA, S.A. DE C.V.';

function timbre(n, fecha) {
  return `  <cfdi:Complemento>
    <tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="1.1" UUID="${uuid(n)}" FechaTimbrado="${fecha}T12:00:00" RfcProvCertif="AAA010101AAA" SelloCFD="SELLO_FICTICIO" NoCertificadoSAT="00001000000000000000" SelloSAT="SELLO_FICTICIO"/>
  </cfdi:Complemento>`;
}

function comprobante({ n, fecha, tipo, emisor, receptor, serie, folio, subtotal, descuento = 0, total, iva = 0, isrRet = 0, ivaRet = 0, formaPago, metodoPago, uso = 'G03', moneda = 'MXN', conceptos, complemento = '', related = '' }) {
  const concepts = conceptos
    .map(
      (c, i) => `    <cfdi:Concepto ClaveProdServ="${c.clave}" NoIdentificacion="${i + 1}" Cantidad="${c.cantidad}" ClaveUnidad="E48" Unidad="SERVICIO" Descripcion="${c.descripcion}" ValorUnitario="${c.valor.toFixed(2)}" Importe="${c.importe.toFixed(2)}" Descuento="${(c.descuento || 0).toFixed(2)}" ObjetoImp="02">
      <cfdi:Impuestos>
        <cfdi:Traslados>
          <cfdi:Traslado Base="${c.importe.toFixed(2)}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="${(c.iva || 0).toFixed(2)}"/>
        </cfdi:Traslados>
      </cfdi:Impuestos>
    </cfdi:Concepto>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sat.gob.mx/cfd/4 http://www.sat.gob.mx/sitio_internet/cfd/4/cfdv40.xsd" Version="4.0" Serie="${serie}" Folio="${folio}" Fecha="${fecha}T10:00:00" FormaPago="${formaPago}" MetodoPago="${metodoPago}" Moneda="${moneda}" SubTotal="${subtotal.toFixed(2)}" Descuento="${descuento.toFixed(2)}" Total="${total.toFixed(2)}" TipoDeComprobante="${tipo}" Exportacion="01" LugarExpedicion="01000" NoCertificado="00001000000000000000" Sello="SELLO_FICTICIO">
  <cfdi:Emisor Rfc="${emisor.rfc}" Nombre="${emisor.nombre}" RegimenFiscal="${emisor.regimen}"/>
  <cfdi:Receptor Rfc="${receptor.rfc}" Nombre="${receptor.nombre}" DomicilioFiscalReceptor="01000" RegimenFiscalReceptor="${receptor.regimen}" UsoCFDI="${uso}"/>
  <cfdi:Conceptos>
${concepts}
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="${iva.toFixed(2)}"${isrRet || ivaRet ? ` TotalImpuestosRetenidos="${(isrRet + ivaRet).toFixed(2)}"` : ''}>
    <cfdi:Traslados>
      <cfdi:Traslado Base="${(subtotal - descuento).toFixed(2)}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="${iva.toFixed(2)}"/>
    </cfdi:Traslados>${
      isrRet || ivaRet
        ? `
    <cfdi:Retenciones>
      ${isrRet ? `<cfdi:Retencion Base="${(subtotal - descuento).toFixed(2)}" Impuesto="001" TipoFactor="Tasa" TasaOCuota="0.100000" Importe="${isrRet.toFixed(2)}"/>` : ''}
      ${ivaRet ? `<cfdi:Retencion Base="${(subtotal - descuento).toFixed(2)}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.106667" Importe="${ivaRet.toFixed(2)}"/>` : ''}
    </cfdi:Retenciones>`
        : ''
    }
  </cfdi:Impuestos>
${related}${complemento}${timbre(n, fecha)}
</cfdi:Comprobante>
`;
}

const archivos = {};

// 1. CFDI recibido, PUE, 16% IVA. 10,000 + 1,600 = 11,600
archivos['cfdi_recibido_prov001.xml'] = comprobante({
  n: 1,
  fecha: '2026-11-05',
  tipo: 'I',
  emisor: { rfc: 'PROV010101AA1', nombre: 'PROVEEDOR DEMO UNO SA DE CV', regimen: '601' },
  receptor: { rfc: RFC_EMP, nombre: NOMBRE_EMP, regimen: '601' },
  serie: 'A',
  folio: '1001',
  subtotal: 10000,
  total: 11600,
  iva: 1600,
  formaPago: '03',
  metodoPago: 'PUE',
  conceptos: [{ clave: '43211500', descripcion: 'SERVICIO DE MANTENIMIENTO', cantidad: 1, valor: 10000, importe: 10000, iva: 1600 }],
});

// 2. CFDI recibido con retenciones ISR 10% e IVA 2/3. 5,000 + 800 - 500 - 533.33 = 4,766.67
archivos['cfdi_recibido_prov002_retenciones.xml'] = comprobante({
  n: 2,
  fecha: '2026-11-08',
  tipo: 'I',
  emisor: { rfc: 'PROV020202BB2', nombre: 'SERVICIOS DEMO DOS SA DE CV', regimen: '612' },
  receptor: { rfc: RFC_EMP, nombre: NOMBRE_EMP, regimen: '601' },
  serie: 'B',
  folio: '2002',
  subtotal: 5000,
  total: 4766.67,
  iva: 800,
  isrRet: 500,
  ivaRet: 533.33,
  formaPago: '03',
  metodoPago: 'PUE',
  uso: 'G03',
  conceptos: [{ clave: '86111500', descripcion: 'HONORARIOS PROFESIONALES', cantidad: 1, valor: 5000, importe: 5000, iva: 800 }],
});

// 3. CFDI emitido, PPD. 20,000 + 3,200 = 23,200
archivos['cfdi_emitido_clie001.xml'] = comprobante({
  n: 3,
  fecha: '2026-11-10',
  tipo: 'I',
  emisor: { rfc: RFC_EMP, nombre: NOMBRE_EMP, regimen: '601' },
  receptor: { rfc: 'CLIE010101CC3', nombre: 'CLIENTE DEMO TRES SA DE CV', regimen: '601' },
  serie: 'F',
  folio: '3003',
  subtotal: 20000,
  total: 23200,
  iva: 3200,
  formaPago: '99',
  metodoPago: 'PPD',
  conceptos: [{ clave: '81101500', descripcion: 'SERVICIO DE CONSULTORIA', cantidad: 1, valor: 20000, importe: 20000, iva: 3200 }],
});

// 4. Complemento de pago del CFDI 3. 23,200 pagados el 25/11/2026
const pagos = `  <cfdi:Complemento>
    <pago20:Pagos xmlns:pago20="http://www.sat.gob.mx/Pagos20" Version="2.0">
      <pago20:Totales MontoTotalPagos="23200.00"/>
      <pago20:Pago FechaPago="2026-11-25T09:00:00" FormaDePagoP="03" MonedaP="MXN" Monto="23200.00">
        <pago20:DoctoRelacionado IdDocumento="${uuid(3)}" MonedaDR="MXN" NumParcialidad="1" ImpSaldoAnt="23200.00" ImpPagado="23200.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="02"/>
      </pago20:Pago>
    </pago20:Pagos>
  </cfdi:Complemento>`;

const pagoXml = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sat.gob.mx/cfd/4 http://www.sat.gob.mx/sitio_internet/cfd/4/cfdv40.xsd" Version="4.0" Serie="P" Folio="4004" Fecha="2026-11-25T09:00:00" FormaPago="03" MetodoPago="PUE" Moneda="XXX" SubTotal="0" Total="0" TipoDeComprobante="P" Exportacion="01" LugarExpedicion="01000" NoCertificado="00001000000000000000" Sello="SELLO_FICTICIO">
  <cfdi:Emisor Rfc="${RFC_EMP}" Nombre="${NOMBRE_EMP}" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="CLIE010101CC3" Nombre="CLIENTE DEMO TRES SA DE CV" DomicilioFiscalReceptor="01000" RegimenFiscalReceptor="601" UsoCFDI="CP01"/>
${pagos}${timbre(4, '2026-11-25')}
</cfdi:Comprobante>
`;
archivos['cfdi_pago_clie001.xml'] = pagoXml;

// 5. Nómina: percepciones 8,000, deducciones 1,000 (ISR 800 + IMSS 200), neto 7,000
archivos['cfdi_nomina_001.xml'] = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:nomina12="http://www.sat.gob.mx/nomina12" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sat.gob.mx/cfd/4 http://www.sat.gob.mx/sitio_internet/cfd/4/cfdv40.xsd" Version="4.0" Serie="N" Folio="5005" Fecha="2026-11-15T10:00:00" FormaPago="99" MetodoPago="PUE" Moneda="MXN" SubTotal="8000.00" Total="7000.00" TipoDeComprobante="N" Exportacion="01" LugarExpedicion="01000" NoCertificado="00001000000000000000" Sello="SELLO_FICTICIO">
  <cfdi:Emisor Rfc="${RFC_EMP}" Nombre="${NOMBRE_EMP}" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="XAXX010101000" Nombre="EMPLEADO DEMO" DomicilioFiscalReceptor="01000" RegimenFiscalReceptor="605" UsoCFDI="CN01"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="84111505" Cantidad="1" ClaveUnidad="ACT" Descripcion="PAGO DE NOMINA" ValorUnitario="8000.00" Importe="8000.00" Descuento="1000.00" ObjetoImp="01"/>
  </cfdi:Conceptos>
  <cfdi:Complemento>
    <nomina12:Nomina Version="1.2" TipoNomina="O" FechaPago="2026-11-15" FechaInicialPago="2026-11-01" FechaFinalPago="2026-11-15" NumDiasPagados="15" TotalPercepciones="8000.00" TotalDeducciones="1000.00" TotalOtrosPagos="0.00">
      <nomina12:Emisor RegistroPatronal="A0000000000"/>
      <nomina12:Receptor Curp="DEMO010101HDFXXX01" NumSeguridadSocial="00000000000" FechaInicioRelLaboral="2020-01-01" TipoContrato="01" TipoRegimen="02" NumEmpleado="001" Departamento="ADMINISTRACION" Puesto="AUXILIAR" PeriodicidadPago="04" SalarioDiarioIntegrado="500.00"/>
      <nomina12:Percepciones TotalGravado="8000.00" TotalExento="0.00" TotalSueldos="8000.00">
        <nomina12:Percepcion TipoPercepcion="001" Clave="P001" Concepto="SUELDO" ImporteGravado="8000.00" ImporteExento="0.00"/>
      </nomina12:Percepciones>
      <nomina12:Deducciones TotalOtrasDeducciones="0.00" TotalImpuestosRetenidos="1000.00">
        <nomina12:Deduccion TipoDeduccion="002" Clave="D002" Concepto="ISR" Importe="800.00"/>
        <nomina12:Deduccion TipoDeduccion="001" Clave="D001" Concepto="IMSS" Importe="200.00"/>
      </nomina12:Deducciones>
    </nomina12:Nomina>
    <tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="1.1" UUID="${uuid(5)}" FechaTimbrado="2026-11-15T10:05:00" RfcProvCertif="AAA010101AAA" SelloCFD="SELLO_FICTICIO" NoCertificadoSAT="00001000000000000000" SelloSAT="SELLO_FICTICIO"/>
  </cfdi:Complemento>
</cfdi:Comprobante>
`;

for (const [name, xml] of Object.entries(archivos)) {
  fs.writeFileSync(path.join(OUT, name), xml, 'utf8');
}

// ZIP con los XML (para probar la carga por lote)
const zip = buildZip(Object.entries(archivos).map(([name, xml]) => ({ name, data: Buffer.from(xml, 'utf8') })));
fs.writeFileSync(path.join(OUT, 'paquete_cfdi.zip'), zip);

// Estados de cuenta ficticios
const csv1 = [
  'Fecha,Referencia,Descripcion,Deposito,Retiro,Saldo',
  '05/11/2026,REF001,PAGO PROVEEDOR DEMO UNO SA DE CV,,11600.00,-11600.00',
  '12/11/2026,REF002,TRANSFERENCIA A CUENTA COMPLEMENTARIA,,5000.00,-16600.00',
  '25/11/2026,REF003,COBRO CLIENTE DEMO TRES SA DE CV,23200.00,,6600.00',
  '28/11/2026,REF004,COMISION BANCARIA,,150.00,6450.00',
].join('\r\n');
fs.writeFileSync(path.join(OUT, 'estado_cuenta_banco_demo_nov2026.csv'), csv1, 'utf8');

const csv2 = ['Fecha,Referencia,Descripcion,Deposito,Retiro,Saldo', '12/11/2026,REF002,TRANSFERENCIA DE CUENTA PRINCIPAL,5000.00,,5000.00'].join('\r\n');
fs.writeFileSync(path.join(OUT, 'estado_cuenta_banco_demo2_nov2026.csv'), csv2, 'utf8');

console.log('Fixtures generados en', OUT);
console.log(fs.readdirSync(OUT).join('\n'));
