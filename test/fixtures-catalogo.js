/**
 * Catálogo de cuentas FICTICIO exportado al estilo CONTPAQi.
 * Respeta la máscara 4-3-3 (4 + 3 + 3 dígitos) y no contiene datos reales.
 */
export const CATALOGO_CONTPAQI_CSV = [
  'codigo,descripcion,cuenta_superior,naturaleza,tipo,codigo_agrupador',
  '1300,OTROS ACTIVOS,,D,activo,100',
  '1300001,GASTOS POR COMPROBAR,1300,D,activo,',
  '1300001001,GASTOS POR COMPROBAR ADMINISTRACION,1300001,D,activo,',
  '1300001002,GASTOS POR COMPROBAR VENTAS,1300001,D,activo,',
  '1300002,IMPUESTOS A FAVOR,1300,D,activo,',
  '1300002001,IVA A FAVOR DEL PERIODO,1300002,D,activo,',
  '6200,GASTOS NO DEDUCIBLES,,D,gastos,600',
  '6200001,GASTOS NO DEDUCIBLES ADMINISTRATIVOS,6200,D,gastos,',
].join('\n');
