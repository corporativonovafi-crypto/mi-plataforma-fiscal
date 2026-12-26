/**
 * Esquema único de la plataforma.
 *
 * Una sola definición (este archivo) genera el DDL de SQLite y de PostgreSQL.
 * Motivo: el diseño debe contemplar todos los módulos desde el principio y no
 * puede haber divergencia entre el motor de desarrollo y el de producción.
 *
 * Convenciones (aplicadas en todo el sistema):
 *  - Importes monetarios: enteros en CENTAVOS (`money`). Nunca floats.
 *  - Tipos de cambio: enteros en diezmilésimos (`rate`), 1 USD = 175000 -> 17.5000.
 *  - Fechas: texto ISO 'YYYY-MM-DD'. Marcas de tiempo: ISO 8601 completo.
 *  - Booleanos: SMALLINT 0/1 en ambos motores (evita diferencias de driver).
 *  - JSON: texto serializado; el acceso pasa siempre por src/core/json.js.
 *  - Toda tabla de negocio lleva company_id (aislamiento por empresa, regla 22).
 */

export const T = {
  id: 'id',
  ref: 'ref',
  text: 'text',
  int: 'int',
  money: 'money',
  rate: 'rate',
  bool: 'bool',
  date: 'date',
  dt: 'dt',
  json: 'json',
  num: 'num',
};

/** Define una columna. */
export const f = (name, type, opts = {}) => ({ name, type, ...opts });

const tenant = () => [
  f('company_id', T.ref, { notNull: true, ref: 'companies', onDelete: 'cascade' }),
];
const stamps = () => [
  f('created_at', T.dt, { notNull: true }),
  f('updated_at', T.dt),
];

export const TABLES = [
  /* ------------------------------------------------------------------ */
  /* Núcleo: usuarios, empresas, periodos                                */
  /* ------------------------------------------------------------------ */
  {
    name: 'users',
    cols: [
      f('email', T.text, { notNull: true, unique: true }),
      f('name', T.text, { notNull: true }),
      f('password_hash', T.text, { notNull: true }),
      f('password_salt', T.text, { notNull: true }),
      f('is_active', T.bool, { notNull: true, default: 1 }),
      // Superadministrador de PLATAFORMA, separado de los roles por empresa.
      f('is_superadmin', T.bool, { notNull: true, default: 0 }),
      f('status', T.text, { notNull: true, default: 'activo' }), // activo|suspendido
      f('must_change_password', T.bool, { notNull: true, default: 0 }),
      f('invited_by', T.ref, { ref: 'users' }),
      f('last_login_at', T.dt),
      f('failed_attempts', T.int, { default: 0 }),
      f('locked_until', T.dt),
      ...stamps(),
    ],
  },
  {
    name: 'sessions',
    cols: [
      f('user_id', T.ref, { notNull: true, ref: 'users', onDelete: 'cascade' }),
      f('token_hash', T.text, { notNull: true, unique: true }),
      f('csrf_token', T.text, { notNull: true }),
      f('remember', T.bool, { notNull: true, default: 0 }),
      f('expires_at', T.dt, { notNull: true }),
      f('revoked_at', T.dt),
      f('ip', T.text),
      f('user_agent', T.text),
      f('last_seen_at', T.dt),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['token_hash'], ['user_id']],
  },
  {
    name: 'companies',
    cols: [
      f('org_id', T.ref, { ref: 'orgs' }),
      // Máscara de niveles y dígitos, como en CONTPAQi: 4-3-3, 3-2-3-3...
      f('account_mask', T.text, { notNull: true, default: '4-3-3' }),
      f('legal_name', T.text, { notNull: true }),
      f('rfc', T.text, { notNull: true }),
      f('tax_regime', T.text, { notNull: true }), // clave SAT del régimen
      f('fiscal_address', T.text),
      f('zip_code', T.text),
      f('currency', T.text, { notNull: true, default: 'MXN' }),
      f('fiscal_year', T.int, { notNull: true }),
      f('settings', T.json), // {ai:{provider,model}, contpaqi:{...}, diot:{...}}
      f('is_demo', T.bool, { default: 0 }),
      f('is_active', T.bool, { default: 1 }),
      f('archived_at', T.text), // archivado: oculto de la lista activa, datos intactos
      f('delete_requested_at', T.text),
      f('delete_requested_by', T.ref, { ref: 'users' }),
      f('delete_after', T.text), // fecha en que se purga (30 días)
      ...stamps(),
    ],
    index: [['rfc']],
  },
  {
    name: 'company_users',
    cols: [
      f('company_id', T.ref, { notNull: true, ref: 'companies', onDelete: 'cascade' }),
      f('user_id', T.ref, { notNull: true, ref: 'users', onDelete: 'cascade' }),
      f('role', T.text, { notNull: true }), // admin|contador|auxiliar|revisor|consulta
      f('created_at', T.dt, { notNull: true }),
    ],
    primary: ['company_id', 'user_id'],
    index: [['user_id']],
  },
  {
    name: 'periods',
    cols: [
      ...tenant(),
      f('year', T.int, { notNull: true }),
      f('month', T.int, { notNull: true }),
      f('status', T.text, { notNull: true, default: 'abierto' }), // abierto|cerrado|bloqueado
      f('opened_at', T.dt),
      f('closed_at', T.dt),
      f('closed_by', T.ref, { ref: 'users' }),
      f('notes', T.text),
      ...stamps(),
    ],
    unique: [['company_id', 'year', 'month']],
    index: [['company_id', 'status']],
  },

  /* ------------------------------------------------------------------ */
  /* Catálogo de cuentas y agrupadores SAT                               */
  /* ------------------------------------------------------------------ */
  {
    name: 'sat_account_groups',
    // Catálogo oficial (Anexo 24). Global, no por empresa.
    cols: [
      f('code', T.text, { notNull: true, unique: true }),
      f('name', T.text, { notNull: true }),
      f('level', T.int, { notNull: true }),
      f('parent_code', T.text),
      f('nature', T.text), // D|A
      f('source', T.text, { notNull: true, default: 'semilla' }), // semilla|importado
      f('is_verified', T.bool, { default: 0 }), // validado contra el Anexo 24 vigente
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['level']],
  },
  {
    name: 'accounts',
    cols: [
      ...tenant(),
      f('code', T.text, { notNull: true }),
      f('name', T.text, { notNull: true }),
      f('parent_id', T.ref, { ref: 'accounts' }),
      f('level', T.int, { notNull: true, default: 1 }),
      f('nature', T.text, { notNull: true }), // D deudora | A acreedora
      f('type', T.text, { notNull: true }), // activo|pasivo|capital|ingresos|costos|gastos|rif|orden
      f('sat_code', T.text), // código agrupador
      f('sat_source', T.text), // de dónde salió el agrupador (semilla, importado, manual)
      f('is_postable', T.bool, { default: 1 }), // acepta movimientos (hoja)
      f('is_active', T.bool, { default: 1 }),
      f('is_favorite', T.bool, { default: 0 }), // se conserva en el filtro «ocultar sin uso»
      f('currency', T.text, { default: 'MXN' }),
      f('notes', T.text),
      ...stamps(),
    ],
    unique: [['company_id', 'code']],
    index: [['company_id', 'type'], ['company_id', 'sat_code'], ['parent_id']],
  },
  {
    name: 'account_history',
    // Historial de modificaciones del catálogo (requisito 6).
    cols: [
      ...tenant(),
      f('account_id', T.ref, { notNull: true, ref: 'accounts', onDelete: 'cascade' }),
      f('action', T.text, { notNull: true }),
      f('before', T.json),
      f('after', T.json),
      f('user_id', T.ref, { ref: 'users' }),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['account_id']],
  },
  {
    name: 'cost_centers',
    cols: [
      ...tenant(),
      f('code', T.text, { notNull: true }),
      f('name', T.text, { notNull: true }),
      f('kind', T.text, { notNull: true, default: 'centro' }), // centro|obra|proyecto
      f('responsible', T.text),
      f('parent_id', T.ref, { ref: 'cost_centers' }),
      f('is_active', T.bool, { default: 1 }),
      f('notes', T.text),
      ...stamps(),
    ],
    unique: [['company_id', 'code']],
    index: [['company_id', 'kind']],
  },
  {
    name: 'third_parties',
    cols: [
      ...tenant(),
      f('rfc', T.text, { notNull: true }),
      f('name', T.text, { notNull: true }),
      f('kind', T.text, { notNull: true, default: 'proveedor' }), // cliente|proveedor|ambos
      f('tax_regime', T.text),
      f('zip_code', T.text),
      f('email', T.text),
      f('diot_type', T.text, { default: '04' }), // 04 proveedor nacional
      // Tipo de retención de ISR declarado por el proveedor. Si está definido
      // manda sobre la clave de producto del CFDI; 'propuesta' indica que lo
      // dedujo la heurística la primera vez y el usuario aún no lo confirma.
      f('isr_retention_type', T.text), // sueldos|servicios|arrendamiento|otro
      f('isr_retention_origin', T.text),
      f('is_foreign', T.bool, { default: 0 }),
      f('foreign_tax_id', T.text),
      f('default_account_id', T.ref, { ref: 'accounts' }),
      f('notes', T.text),
      ...stamps(),
    ],
    unique: [['company_id', 'rfc', 'kind']],
    index: [['company_id', 'name']],
  },

  /* ------------------------------------------------------------------ */
  /* CFDI                                                                */
  /* ------------------------------------------------------------------ */
  {
    name: 'cfdi',
    cols: [
      ...tenant(),
      f('uuid', T.text, { notNull: true }),
      // Referencia libre del contador, notas y etiquetas separadas por coma.
      f('referencia', T.text),
      f('notas', T.text),
      f('tags', T.text),
      f('version', T.text, { notNull: true, default: '4.0' }),
      f('type', T.text, { notNull: true }), // I|E|T|P|N
      f('rfc_emisor', T.text, { notNull: true }),
      f('nombre_emisor', T.text),
      f('rfc_receptor', T.text, { notNull: true }),
      f('nombre_receptor', T.text),
      f('fecha', T.dt, { notNull: true }),
      f('serie', T.text),
      f('folio', T.text),
      f('subtotal', T.money, { notNull: true, default: 0 }),
      f('descuento', T.money, { default: 0 }),
      f('total', T.money, { notNull: true, default: 0 }),
      f('iva_trasladado', T.money, { default: 0 }),
      f('isr_retenido', T.money, { default: 0 }),
      f('iva_retenido', T.money, { default: 0 }),
      f('ieps_trasladado', T.money, { default: 0 }),
      f('otros_impuestos', T.money, { default: 0 }),
      f('moneda', T.text, { default: 'MXN' }),
      f('fx_rate_e4', T.rate, { default: 10000 }),
      f('forma_pago', T.text),
      f('metodo_pago', T.text), // PUE|PPD
      f('uso_cfdi', T.text),
      f('tipo_comprobante', T.text),
      f('lugar_expedicion', T.text),
      f('estado_sat', T.text, { notNull: true, default: 'vigente' }), // vigente|cancelado
      f('cancel_date', T.text), // fecha de cancelación (para filtrar por ella)
      f('responsable', T.text),
      f('proceso', T.text),
      f('estado_contable', T.text, { notNull: true, default: 'sin_contabilizar' }),
      // sin_contabilizar|pendiente_asociacion|asociada|contabilizada|parcial|cancelada|duplicada
      f('payment_status', T.text, { default: 'pendiente' }), // pendiente|parcial|pagada
      f('paid_amount', T.money, { default: 0 }),
      f('xml_hash', T.text),
      f('file_id', T.ref, { ref: 'files' }),
      f('pdf_file_id', T.ref, { ref: 'files' }),
      f('source', T.text, { notNull: true, default: 'manual' }), // manual|zip|sat|api
      f('sat_job_id', T.ref, { ref: 'sat_download_jobs' }),
      f('duplicate_of', T.ref, { ref: 'cfdi' }),
      f('nomina', T.json), // resumen del complemento de nómina (percepciones/deducciones)
      f('is_issued', T.bool, { default: 0 }), // 1 si la empresa es el emisor
      f('notes', T.text),
      f('created_by', T.ref, { ref: 'users' }),
      ...stamps(),
    ],
    unique: [['company_id', 'uuid']],
    index: [['company_id', 'type', 'fecha'], ['company_id', 'rfc_emisor'], ['company_id', 'estado_contable'], ['company_id', 'metodo_pago']],
  },
  {
    name: 'cfdi_items',
    cols: [
      ...tenant(),
      f('cfdi_id', T.ref, { notNull: true, ref: 'cfdi', onDelete: 'cascade' }),
      f('line_no', T.int, { notNull: true }),
      f('clave_prod_serv', T.text),
      f('descripcion', T.text),
      f('cantidad', T.num),
      f('unidad', T.text),
      f('valor_unitario', T.money),
      f('importe', T.money),
      f('descuento', T.money, { default: 0 }),
      f('objeto_imp', T.text),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['cfdi_id']],
  },
  {
    name: 'cfdi_taxes',
    cols: [
      ...tenant(),
      f('cfdi_id', T.ref, { notNull: true, ref: 'cfdi', onDelete: 'cascade' }),
      f('item_id', T.ref, { ref: 'cfdi_items' }),
      f('scope', T.text, { notNull: true }), // traslado|retencion
      f('tax', T.text, { notNull: true }), // 001 ISR | 002 IVA | 003 IEPS
      f('factor', T.text), // Tasa|Cuota|Exento
      f('rate_e4', T.rate, { default: 0 }), // 0.1600 -> 1600
      f('base', T.money, { default: 0 }),
      f('amount', T.money, { default: 0 }),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['cfdi_id'], ['tax']],
  },
  {
    name: 'cfdi_relations',
    cols: [
      ...tenant(),
      f('cfdi_id', T.ref, { notNull: true, ref: 'cfdi', onDelete: 'cascade' }),
      f('related_uuid', T.text, { notNull: true }),
      f('relation_type', T.text), // 01 nota de crédito, 04 sustitución, 07 PPD
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['cfdi_id'], ['related_uuid']],
  },
  {
    name: 'cfdi_payments',
    // Complemento de pago 2.0: un pago puede cubrir varias facturas.
    cols: [
      ...tenant(),
      f('cfdi_id', T.ref, { notNull: true, ref: 'cfdi', onDelete: 'cascade' }), // complemento
      f('related_uuid', T.text, { notNull: true }),
      f('fecha_pago', T.date, { notNull: true }),
      f('forma_pago', T.text),
      f('monto', T.money, { notNull: true, default: 0 }),
      f('num_parcialidad', T.int),
      f('saldo_insoluto', T.money),
      f('moneda', T.text, { default: 'MXN' }),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['cfdi_id'], ['related_uuid']],
  },
  {
    name: 'sat_download_jobs',
    cols: [
      ...tenant(),
      f('kind', T.text, { notNull: true, default: 'recibidos' }), // emitidos|recibidos
      f('filters', T.json),
      f('status', T.text, { notNull: true, default: 'pendiente' }),
      f('request_id', T.text),
      f('packages', T.json),
      f('error', T.text),
      f('request_xml', T.text), // XML firmado de la solicitud
      f('created_by', T.ref, { ref: 'users' }),
      f('created_at', T.dt, { notNull: true }),
      f('completed_at', T.dt),
    ],
    index: [['company_id', 'status']],
  },

  /* ------------------------------------------------------------------ */
  /* Bancos                                                              */
  /* ------------------------------------------------------------------ */
  {
    name: 'bank_accounts',
    cols: [
      ...tenant(),
      f('bank_name', T.text, { notNull: true }),
      f('alias', T.text),
      f('account_number', T.text),
      f('clabe', T.text),
      f('currency', T.text, { default: 'MXN' }),
      f('account_id', T.ref, { ref: 'accounts' }), // cuenta contable de bancos
      f('opening_balance', T.money, { default: 0 }),
      f('is_active', T.bool, { default: 1 }),
      ...stamps(),
    ],
    index: [['company_id']],
  },
  {
    name: 'bank_import_profiles',
    cols: [
      ...tenant(),
      f('name', T.text, { notNull: true }),
      f('bank_account_id', T.ref, { ref: 'bank_accounts', onDelete: 'cascade' }),
      f('format', T.text, { notNull: true }), // csv|txt|xlsx|pdf
      f('mapping', T.json, { notNull: true }), // {date:0, description:1, ...}
      f('date_format', T.text, { default: 'DD/MM/YYYY' }),
      f('decimal_style', T.text, { default: 'mx' }), // mx (1,234.56) | us (1,234.56) | eu (1.234,56)
      f('header_rows', T.int, { default: 1 }),
      f('sign_convention', T.text, { default: 'columns' }), // columns|single (una columna con signo)
      f('is_default', T.bool, { default: 0 }),
      ...stamps(),
    ],
    index: [['company_id', 'bank_account_id']],
  },
  {
    name: 'bank_statements',
    cols: [
      ...tenant(),
      f('bank_account_id', T.ref, { notNull: true, ref: 'bank_accounts', onDelete: 'cascade' }),
      f('year', T.int, { notNull: true }),
      f('month', T.int, { notNull: true }),
      f('file_id', T.ref, { ref: 'files' }),
      f('file_name', T.text),
      f('file_hash', T.text),
      f('format', T.text),
      f('row_count', T.int, { default: 0 }),
      f('opening_balance', T.money),
      f('closing_balance', T.money),
      f('status', T.text, { notNull: true, default: 'importado' }), // importado|procesado|conciliado
      f('closed_at', T.dt),
      f('closed_by', T.ref, { ref: 'users' }),
      f('imported_by', T.ref, { ref: 'users' }),
      f('created_at', T.dt, { notNull: true }),
    ],
    unique: [['company_id', 'bank_account_id', 'year', 'month', 'file_hash']],
    index: [['company_id', 'year', 'month']],
  },
  {
    name: 'bank_transactions',
    cols: [
      ...tenant(),
      f('bank_account_id', T.ref, { notNull: true, ref: 'bank_accounts', onDelete: 'cascade' }),
      f('statement_id', T.ref, { ref: 'bank_statements' }),
      f('date', T.date, { notNull: true }),
      f('reference', T.text),
      f('description', T.text),
      f('beneficiary', T.text),
      f('deposit', T.money, { default: 0 }),
      f('withdrawal', T.money, { default: 0 }),
      f('amount', T.money, { notNull: true }), // con signo: +entrada / -salida
      f('balance', T.money),
      f('currency', T.text, { default: 'MXN' }),
      f('row_index', T.int),
      f('dedupe_hash', T.text, { notNull: true }),
      f('status', T.text, { notNull: true, default: 'sin_contabilizar' }),
      // sin_contabilizar|pendiente_identificacion|identificado|asociado_cfdi|asociado_poliza|conciliado
      f('matched_amount', T.money, { default: 0 }),
      f('poliza_id', T.ref, { ref: 'polizas' }),
      f('is_internal_transfer', T.bool, { default: 0 }),
      f('transfer_group', T.text),
      f('notes', T.text),
      ...stamps(),
    ],
    unique: [['company_id', 'dedupe_hash']],
    index: [['company_id', 'date'], ['bank_account_id', 'date'], ['company_id', 'status'], ['poliza_id']],
  },
  {
    name: 'transaction_matches',
    cols: [
      ...tenant(),
      f('transaction_id', T.ref, { notNull: true, ref: 'bank_transactions', onDelete: 'cascade' }),
      f('cfdi_id', T.ref, { ref: 'cfdi' }),
      f('poliza_id', T.ref, { ref: 'polizas' }),
      f('amount', T.money, { notNull: true, default: 0 }),
      f('match_type', T.text, { notNull: true, default: '1:1' }), // 1:1|1:N|N:1|parcial|anticipo|comision|transferencia
      // Identificador de la propuesta a la que pertenece la fila: agrupa las
      // filas de un 1:N o de un anticipo sin depender del puntaje.
      f('proposal_id', T.text),
      f('score', T.int, { default: 0 }),
      f('reasons', T.json),
      f('status', T.text, { notNull: true, default: 'propuesta' }), // propuesta|confirmada|descartada
      f('created_by', T.ref, { ref: 'users' }),
      f('created_at', T.dt, { notNull: true }),
      f('confirmed_at', T.dt),
    ],
    index: [['transaction_id'], ['cfdi_id'], ['company_id', 'status']],
  },
  {
    name: 'bank_reconciliations',
    cols: [
      ...tenant(),
      f('bank_account_id', T.ref, { notNull: true, ref: 'bank_accounts', onDelete: 'cascade' }),
      f('year', T.int, { notNull: true }),
      f('month', T.int, { notNull: true }),
      f('statement_id', T.ref, { ref: 'bank_statements' }),
      f('ledger_balance', T.money, { default: 0 }),
      f('bank_balance', T.money, { default: 0 }),
      f('difference', T.money, { default: 0 }),
      f('unmatched_count', T.int, { default: 0 }),
      f('status', T.text, { notNull: true, default: 'pendiente' }),
      f('notes', T.text),
      ...stamps(),
    ],
    unique: [['company_id', 'bank_account_id', 'year', 'month']],
  },

  /* ------------------------------------------------------------------ */
  /* Pólizas, provisiones, reglas                                        */
  /* ------------------------------------------------------------------ */
  {
    name: 'polizas',
    cols: [
      ...tenant(),
      f('period_id', T.ref, { notNull: true, ref: 'periods' }),
      f('type', T.text, { notNull: true }), // I|E|D|O
      f('number', T.int, { notNull: true }),
      f('date', T.date, { notNull: true }),
      f('concept', T.text, { notNull: true }),
      f('status', T.text, { notNull: true, default: 'borrador' }),
      // borrador|pendiente_revision|autorizada|contabilizada|cancelada
      f('total_debit', T.money, { notNull: true, default: 0 }),
      f('total_credit', T.money, { notNull: true, default: 0 }),
      f('guid', T.text),
      f('source', T.text, { notNull: true, default: 'manual' }), // manual|contabilizador|provision|importado|ia
      f('origin_ref', T.text), // p.ej. "tx:123" para trazabilidad de origen
      f('version', T.int, { notNull: true, default: 1 }),
      f('created_by', T.ref, { ref: 'users' }),
      f('authorized_by', T.ref, { ref: 'users' }),
      f('authorized_at', T.dt),
      f('posted_at', T.dt),
      f('cancelled_at', T.dt),
      f('cancellation_reason', T.text),
      f('reversed_by', T.ref, { ref: 'polizas' }),
      f('reversed_at', T.dt),
      f('reversal_reason', T.text),
      f('notes', T.text),
      ...stamps(),
    ],
    unique: [['company_id', 'type', 'number', 'period_id']],
    index: [['company_id', 'date'], ['company_id', 'status'], ['period_id']],
  },
  {
    name: 'poliza_lines',
    cols: [
      ...tenant(),
      f('poliza_id', T.ref, { notNull: true, ref: 'polizas', onDelete: 'cascade' }),
      f('line_no', T.int, { notNull: true }),
      f('account_id', T.ref, { notNull: true, ref: 'accounts' }),
      f('account_code', T.text, { notNull: true }),
      f('account_name', T.text),
      f('debit', T.money, { notNull: true, default: 0 }),
      f('credit', T.money, { notNull: true, default: 0 }),
      f('reference', T.text),
      f('beneficiary', T.text),
      f('rfc', T.text),
      f('cost_center_id', T.ref, { ref: 'cost_centers' }),
      f('project_id', T.ref, { ref: 'cost_centers' }),
      f('cfdi_uuid', T.text),
      f('bank_transaction_id', T.ref, { ref: 'bank_transactions' }),
      f('concept', T.text),
      f('observations', T.text),
      f('segment', T.text),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['poliza_id'], ['account_id'], ['cfdi_uuid'], ['cost_center_id']],
  },
  {
    name: 'poliza_cfdi',
    // Relación explícita póliza <-> CFDI con su naturaleza (trazabilidad 21).
    cols: [
      ...tenant(),
      f('poliza_id', T.ref, { notNull: true, ref: 'polizas', onDelete: 'cascade' }),
      f('cfdi_id', T.ref, { notNull: true, ref: 'cfdi' }),
      f('amount', T.money, { notNull: true, default: 0 }),
      f('relation', T.text, { notNull: true, default: 'pago' }), // provision|pago|ajuste
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['poliza_id'], ['cfdi_id']],
  },
  {
    name: 'provisions',
    cols: [
      ...tenant(),
      f('period_id', T.ref, { notNull: true, ref: 'periods' }),
      f('kind', T.text, { notNull: true }), // ingreso|egreso|nomina
      f('cfdi_id', T.ref, { ref: 'cfdi' }),
      f('poliza_id', T.ref, { ref: 'polizas' }),
      f('amount', T.money, { notNull: true, default: 0 }),
      f('status', T.text, { notNull: true, default: 'propuesta' }), // propuesta|aplicada|descartada
      f('dedupe_key', T.text, { notNull: true }),
      f('notes', T.text),
      f('created_by', T.ref, { ref: 'users' }),
      ...stamps(),
    ],
    unique: [['company_id', 'dedupe_key']],
    index: [['company_id', 'period_id', 'kind']],
  },
  {
    name: 'accounting_rules',
    cols: [
      ...tenant(),
      f('name', T.text, { notNull: true }),
      f('priority', T.int, { notNull: true, default: 100 }),
      f('is_active', T.bool, { notNull: true, default: 1 }),
      f('conditions', T.json, { notNull: true }),
      f('actions', T.json, { notNull: true }),
      f('confidence', T.int, { default: 0 }),
      f('evidence_count', T.int, { default: 1 }),
      f('source', T.text, { notNull: true, default: 'manual' }), // manual|ia|importado
      f('approved_by', T.ref, { ref: 'users' }),
      f('approved_at', T.dt),
      f('uses', T.int, { default: 0 }),
      f('last_used_at', T.dt),
      ...stamps(),
    ],
    index: [['company_id', 'is_active', 'priority']],
  },
  {
    name: 'learning_events',
    cols: [
      ...tenant(),
      f('kind', T.text, { notNull: true }), // correccion|aprobacion|excepcion
      f('poliza_id', T.ref, { ref: 'polizas' }),
      f('proposal', T.json),
      f('final', T.json),
      f('diff', T.json),
      f('classified_as', T.text), // regla_general|excepcion|reclasificacion|cambio_centro|correccion_impuestos
      f('rule_id', T.ref, { ref: 'accounting_rules' }),
      f('user_id', T.ref, { ref: 'users' }),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['company_id', 'created_at']],
  },

  /* ------------------------------------------------------------------ */
  /* SAT: DIOT y contabilidad electrónica                                */
  /* ------------------------------------------------------------------ */
  {
    name: 'diot_declarations',
    cols: [
      ...tenant(),
      f('year', T.int, { notNull: true }),
      f('month', T.int, { notNull: true }),
      f('status', T.text, { notNull: true, default: 'borrador' }), // borrador|validada|generada
      f('totals', T.json),
      f('file_id', T.ref, { ref: 'files' }),
      f('validation', T.json),
      f('generated_by', T.ref, { ref: 'users' }),
      ...stamps(),
    ],
    unique: [['company_id', 'year', 'month']],
  },
  {
    name: 'diot_records',
    cols: [
      ...tenant(),
      f('declaration_id', T.ref, { notNull: true, ref: 'diot_declarations', onDelete: 'cascade' }),
      f('tipo_tercero', T.text, { notNull: true, default: '04' }),
      f('tipo_operacion', T.text, { notNull: true, default: '03' }), // 03 proveedor
      f('rfc', T.text, { notNull: true }),
      f('foreign_id', T.text),
      f('name', T.text),
      f('base_16', T.money, { default: 0 }),
      f('iva_16', T.money, { default: 0 }),
      f('base_8', T.money, { default: 0 }),
      f('iva_8', T.money, { default: 0 }),
      f('base_0', T.money, { default: 0 }),
      f('exento', T.money, { default: 0 }),
      f('no_objeto', T.money, { default: 0 }),
      f('ret_iva', T.money, { default: 0 }),
      f('ret_isr', T.money, { default: 0 }),
      f('invoiced_amount', T.money, { default: 0 }),
      f('paid_amount', T.money, { default: 0 }),
      f('cfdi_count', T.int, { default: 0 }),
      f('warnings', T.json),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['declaration_id'], ['rfc']],
  },
  {
    name: 'electronic_accounting',
    cols: [
      ...tenant(),
      f('year', T.int, { notNull: true }),
      f('month', T.int, { notNull: true }),
      f('kind', T.text, { notNull: true }), // catalogo|balanza|polizas|auxfolios|auxcuenta|auxsubcuenta
      f('status', T.text, { notNull: true, default: 'generado' }),
      f('file_id', T.ref, { ref: 'files' }),
      f('validation', T.json),
      f('generated_by', T.ref, { ref: 'users' }),
      f('created_at', T.dt, { notNull: true }),
    ],
    unique: [['company_id', 'year', 'month', 'kind']],
  },

  /* ------------------------------------------------------------------ */
  /* Archivos, auditoría, IA, respaldos                                  */
  /* ------------------------------------------------------------------ */
  {
    name: 'files',
    cols: [
      ...tenant(),
      f('kind', T.text, { notNull: true }), // xml|pdf|estado_cuenta|reporte|logo|backup
      f('name', T.text, { notNull: true }),
      f('mime', T.text),
      f('size', T.int, { default: 0 }),
      f('hash', T.text),
      f('storage', T.text, { notNull: true, default: 'local' }), // local|s3|supabase
      f('path', T.text, { notNull: true }),
      f('uploaded_by', T.ref, { ref: 'users' }),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['company_id', 'kind'], ['hash']],
  },
  {
    name: 'audit_log',
    cols: [
      // Nullable: hay eventos de plataforma (login, suspensión) sin empresa.
      f('company_id', T.ref, { ref: 'companies', onDelete: 'cascade' }),
      f('user_id', T.ref, { ref: 'users' }),
      f('entity', T.text, { notNull: true }),
      f('entity_id', T.text),
      f('action', T.text, { notNull: true }),
      f('before', T.json),
      f('after', T.json),
      f('ip', T.text),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['company_id', 'created_at'], ['entity', 'entity_id']],
  },
  {
    name: 'ai_conversations',
    cols: [
      ...tenant(),
      f('user_id', T.ref, { ref: 'users' }),
      f('title', T.text),
      f('mode', T.text, { notNull: true }), // contabilizar | fiscal
      f('question', T.text),
      f('answer', T.text),
      f('tools', T.text),
      f('proposed', T.text),
      f('citations', T.text),
      ...stamps(),
    ],
    index: [['company_id', 'user_id']],
  },
  {
    name: 'ai_messages',
    cols: [
      ...tenant(),
      f('conversation_id', T.ref, { notNull: true, ref: 'ai_conversations', onDelete: 'cascade' }),
      f('role', T.text, { notNull: true }), // user|assistant
      f('content', T.text, { notNull: true }),
      f('citations', T.json),
      f('meta', T.json),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['conversation_id']],
  },
  {
    name: 'ai_consent',
    cols: [
      ...tenant(),
      f('user_id', T.ref, { ref: 'users' }),
      f('accepted_at', T.dt),
      f('payload', T.text), // qué información se envía al proveedor
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['company_id']],
  },
  {
    name: 'ai_usage',
    cols: [
      ...tenant(),
      f('user_id', T.ref, { ref: 'users' }),
      f('period', T.text, { notNull: true }), // AAAA-MM
      f('tokens', T.int, { default: 0 }),
      f('calls', T.int, { default: 0 }),
      f('created_at', T.dt, { notNull: true }),
      f('updated_at', T.dt, { notNull: true }),
    ],
    index: [['company_id', 'period']],
  },
  {
    name: 'ai_kb_docs',
    cols: [
      f('company_id', T.ref, { ref: 'companies' }), // nulo = texto de ley global
      f('clave', T.text, { notNull: true }), // LISR-34, CFF-29, RMF-3.1.1
      f('titulo', T.text, { notNull: true }),
      f('fuente', T.text), // DOF | SAT
      f('publicado', T.text),
      f('url', T.text),
      f('texto', T.text, { notNull: true }),
      f('created_at', T.dt, { notNull: true }),
      f('updated_at', T.dt, { notNull: true }),
    ],
    index: [['company_id', 'clave']],
  },
  {
    name: 'ai_provider_keys',
    cols: [
      ...tenant(),
      f('provider', T.text, { notNull: true }),
      f('base_url', T.text),
      f('model', T.text),
      f('key_encrypted', T.text, { notNull: true }),
      f('is_active', T.bool, { default: 1 }),
      ...stamps(),
    ],
    unique: [['company_id', 'provider']],
  },
  {
    name: 'backups',
    cols: [
      f('company_id', T.ref, { ref: 'companies' }),
      f('kind', T.text, { notNull: true, default: 'completo' }),
      f('path', T.text, { notNull: true }),
      f('size', T.int),
      f('checksum', T.text),
      f('created_by', T.ref, { ref: 'users' }),
      f('created_at', T.dt, { notNull: true }),
    ],
  },
  /* ------------------------- Plataforma multiusuario ---------------------- */
  {
    // Cuenta: despacho contable o cliente directo. Agrupa empresas.
    name: 'orgs',
    cols: [
      f('name', T.text, { notNull: true }),
      f('kind', T.text, { notNull: true, default: 'despacho' }), // despacho|cliente
      f('status', T.text, { notNull: true, default: 'activa' }), // activa|suspendida
      f('notes', T.text),
      ...stamps(),
    ],
    index: [['status']],
  },
  {
    name: 'invitations',
    cols: [
      f('token_hash', T.text, { notNull: true, unique: true }),
      f('email', T.text, { notNull: true }),
      f('name', T.text),
      f('org_id', T.ref, { ref: 'orgs', onDelete: 'cascade' }),
      f('company_id', T.ref, { ref: 'companies', onDelete: 'cascade' }),
      f('role', T.text, { notNull: true, default: 'consulta' }),
      f('is_superadmin', T.bool, { default: 0 }),
      f('expires_at', T.dt, { notNull: true }),
      f('accepted_at', T.dt),
      f('revoked_at', T.dt),
      f('created_by', T.ref, { ref: 'users' }),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['email'], ['token_hash']],
  },
  {
    name: 'password_resets',
    cols: [
      f('user_id', T.ref, { notNull: true, ref: 'users', onDelete: 'cascade' }),
      f('token_hash', T.text, { notNull: true }),
      f('expires_at', T.dt, { notNull: true }),
      f('used_at', T.dt),
      f('created_by', T.ref, { ref: 'users' }), // quien lo generó si fue manual
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['user_id'], ['token_hash']],
  },
  {
    // Preferencias por usuario: al volver, entra donde se quedó.
    name: 'user_prefs',
    cols: [
      f('user_id', T.ref, { notNull: true, ref: 'users', onDelete: 'cascade', unique: true }),
      f('last_company_id', T.ref, { ref: 'companies' }),
      f('last_org_id', T.ref, { ref: 'orgs' }),
      f('last_year', T.int),
      f('last_month', T.int),
      f('ui', T.json),
      ...stamps(),
    ],
  },
  {
    // Contador de intentos compartido entre instancias: en Vercel cada proceso
    // tiene su propia memoria, así que el límite debe vivir en la base.
    name: 'rate_limits',
    cols: [
      f('clave', T.text, { notNull: true, unique: true }),
      f('contador', T.int, { notNull: true, default: 0 }),
      f('ventana_fin', T.dt, { notNull: true }),
      f('updated_at', T.dt, { notNull: true }),
    ],
    index: [['ventana_fin']],
  },
  {
    name: 'cfdi_views',
    cols: [
      ...tenant(),
      f('user_id', T.ref, { notNull: true, ref: 'users' }),
      f('name', T.text, { notNull: true }),
      f('rama', T.text, { notNull: true, default: 'recibidos' }),
      f('config', T.text),
      ...stamps(),
    ],
  },
  {
    name: 'indices_economicos',
    cols: [
      f('clave', T.text, { notNull: true }), // INPC|UMA
      f('fecha', T.text, { notNull: true }), // AAAA-MM-DD (diario UMA) o AAAA-MM (INPC)
      f('valor', T.num, { notNull: true }),
      f('fuente', T.text),
    ],
    index: [['clave', 'fecha']],
  },
  {
    name: 'saldos_favor',
    cols: [
      ...tenant(),
      f('impuesto', T.text, { notNull: true }), // ISR|IVA
      f('ejercicio', T.int, { notNull: true }),
      f('origen', T.text, { notNull: true, default: 'declaracion' }), // declaracion|pago_indebido
      f('monto', T.int, { notNull: true }),
      f('remanente', T.int, { notNull: true }),
      f('notas', T.text),
      ...stamps(),
    ],
  },
  {
    name: 'saldos_movimientos',
    cols: [
      ...tenant(),
      f('saldo_id', T.ref, { ref: 'saldos_favor', notNull: true }),
      f('fecha', T.text, { notNull: true }),
      f('tipo', T.text, { notNull: true }), // compensacion|devolucion|actualizacion
      f('monto', T.int, { notNull: true }),
      f('contra', T.text), // impuesto o ejercicio contra el que se compensa
      f('created_at', T.dt, { notNull: true }),
    ],
  },
  {
    name: 'cufin',
    cols: [
      ...tenant(),
      f('ejercicio', T.int, { notNull: true }),
      f('saldo_inicial', T.int, { notNull: true }),
      f('utilidad_fiscal', T.int, { notNull: true }),
      f('isr_ejercicio', T.int, { notNull: true, default: 0 }),
      f('ptu', T.int, { notNull: true, default: 0 }),
      f('no_deducibles', T.int, { notNull: true, default: 0 }),
      f('ufin', T.int, { notNull: true }),
      f('dividendos', T.int, { notNull: true, default: 0 }),
      f('isr_dividendos', T.int, { notNull: true, default: 0 }),
      f('saldo_final', T.int, { notNull: true }),
      f('acciones', T.int, { notNull: true, default: 0 }),
      f('cufin_por_accion', T.int), // centavos
      ...stamps(),
    ],
  },
  {
    name: 'cuca',
    cols: [
      ...tenant(),
      f('ejercicio', T.int, { notNull: true }),
      f('saldo_inicial', T.int, { notNull: true }),
      f('inpc_inicio', T.num, { notNull: true, default: 1 }),
      f('inpc_final', T.num, { notNull: true, default: 1 }),
      f('aportaciones', T.int, { notNull: true, default: 0 }),
      f('reembolsos', T.int, { notNull: true, default: 0 }),
      f('saldo_final', T.int, { notNull: true }),
      ...stamps(),
    ],
  },
  {
    name: 'isn_tarifas',
    cols: [
      f('estado', T.text, { notNull: true }),
      f('tasa', T.num, { notNull: true }), // por ciento
      f('fuente', T.text),
      f('vigencia_desde', T.text),
      f('vigencia_hasta', T.text),
    ],
  },
  {
    name: 'ema_emisiones',
    cols: [
      ...tenant(),
      f('registro_patronal', T.text),
      f('periodo', T.text, { notNull: true }), // AAAA-MM
      f('rama', T.text, { notNull: true }), // imss|infonavit|sar|isn...
      f('importe', T.int, { notNull: true }),
      f('fuente', T.text),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['company_id', 'periodo']],
  },
  {
    name: 'pld_umbrales',
    cols: [
      f('actividad', T.text, { notNull: true }), // comercio_exterior|inmuebles|...
      f('descripcion', T.text),
      f('umbral_uma', T.num, { notNull: true }), // número de UMA
      f('fuente', T.text),
      f('vigencia_desde', T.text),
      f('vigencia_hasta', T.text),
    ],
  },
  {
    name: 'pld_config',
    cols: [
      ...tenant(),
      f('actividad', T.text, { notNull: true }),
      f('umbral_uma', T.num), // sobrescribe la tabla oficial si se captura
      f('notas', T.text),
      ...stamps(),
    ],
  },
  {
    name: 'pld_operaciones',
    cols: [
      ...tenant(),
      f('fecha', T.text, { notNull: true }),
      f('periodo', T.text, { notNull: true }),
      f('tercero', T.text),
      f('rfc', T.text),
      f('monto', T.int, { notNull: true }),
      f('moneda', T.text, { notNull: true, default: 'MXN' }),
      f('forma_pago', T.text), // efectivo|transferencia|cheque|tarjeta|otro
      f('cfdi_uuid', T.text),
      f('origen', T.text, { notNull: true, default: 'manual' }),
      f('relevante', T.int, { notNull: true, default: 0 }),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['company_id', 'periodo'], ['company_id', 'rfc']],
  },
  {
    name: 'pld_avisos',
    cols: [
      ...tenant(),
      f('periodo', T.text, { notNull: true }), // AAAA-MM
      f('acumulado', T.int, { notNull: true, default: 0 }),
      f('umbral', T.int, { notNull: true, default: 0 }),
      f('operaciones', T.int, { notNull: true, default: 0 }),
      f('fecha_limite', T.text),
      f('presentado', T.int, { notNull: true, default: 0 }),
      f('fecha_presentacion', T.text),
      f('folio', T.text),
      f('acuse', T.text),
      ...stamps(),
    ],
  },
  {
    name: 'pld_expedientes',
    cols: [
      ...tenant(),
      f('rfc', T.text, { notNull: true }),
      f('nombre', T.text),
      f('identificacion', T.int, { notNull: true, default: 0 }),
      f('comprobante_domicilio', T.int, { notNull: true, default: 0 }),
      f('pep', T.int, { notNull: true, default: 0 }),
      f('riesgo', T.text),
      f('notas', T.text),
      ...stamps(),
    ],
  },
  {
    name: 'ai_reglas',
    cols: [
      ...tenant(),
      f('palabra', T.text, { notNull: true }), // clave del concepto (renta, papeleria...)
      f('cuenta_code', T.text, { notNull: true }),
      f('created_by', T.ref, { ref: 'users' }),
      ...stamps(),
    ],
    index: [['company_id', 'palabra']],
  },
  {
    name: 'ai_instrucciones',
    cols: [
      ...tenant(),
      f('user_id', T.ref, { ref: 'users' }),
      f('texto', T.text, { notNull: true }),
      f('intencion', T.text),
      f('resultado', T.json),
      f('poliza_id', T.ref, { ref: 'polizas' }),
      f('estado', T.text, { notNull: true, default: 'propuesta' }), // propuesta|aceptada|descartada|pregunta
      f('pregunta', T.text),
      f('created_at', T.dt, { notNull: true }),
    ],
  },
  {
    name: 'ce_xsd',
    cols: [
      f('tipo', T.text, { notNull: true }), // catalogo|balanza|polizas|auxfolios|auxctas
      f('version', T.text),
      f('content', T.text, { notNull: true }),
      f('sha256', T.text),
      f('bytes', T.int),
      f('uploaded_by', T.ref, { ref: 'users' }),
      f('created_at', T.dt, { notNull: true }),
    ],
  },
  {
    name: 'sat_efirma',
    cols: [
      ...tenant(),
      f('rfc', T.text, { notNull: true }),
      f('cer_b64', T.text, { notNull: true }),
      f('key_cifrada', T.text, { notNull: true }),
      f('password_cifrada', T.text, { notNull: true }),
      f('vigencia_inicio', T.text),
      f('vigencia_fin', T.text),
      f('created_by', T.ref, { ref: 'users' }),
      ...stamps(),
    ],
  },
  {
    name: 'vault_items',
    cols: [
      ...tenant(),
      f('kind', T.text, { notNull: true }), // imss|infonavit|isn|fonacot|ciec|otro
      f('title', T.text, { notNull: true }),
      f('username', T.text),
      f('secret', T.text), // cifrado con APP_SECRET
      f('url', T.text),
      f('notes', T.text),
      f('revoked_at', T.dt),
      f('created_by', T.ref, { ref: 'users' }),
      ...stamps(),
    ],
  },
  {
    name: 'certificados',
    cols: [
      ...tenant(),
      f('tipo', T.text, { notNull: true, default: 'CSD' }), // CSD|FIEL
      f('rfc', T.text, { notNull: true }),
      f('nombre', T.text),
      f('serie', T.text),
      f('inicio', T.text),
      f('fin', T.text),
      f('archivo', T.text),
      f('created_by', T.ref, { ref: 'users' }),
      ...stamps(),
    ],
  },
  {
    name: 'buzon_notificaciones',
    cols: [
      ...tenant(),
      f('buzon', T.text, { notNull: true, default: 'SAT' }), // SAT|IMSS
      f('fecha', T.text, { notNull: true }),
      f('autoridad', T.text),
      f('tipo', T.text),
      f('folio', T.text),
      f('plazo_dias', T.int, { notNull: true, default: 10 }),
      f('vencimiento', T.text),
      f('responsable', T.text),
      f('estado', T.text, { notNull: true, default: 'pendiente' }), // pendiente|atendida
      f('notas', T.text),
      f('evidencia_file_id', T.ref, { ref: 'files' }),
      f('atendida_at', T.text),
      ...stamps(),
    ],
  },
  {
    name: 'dias_inhabiles',
    cols: [
      ...tenant(),
      f('fecha', T.text, { notNull: true }),
      f('descripcion', T.text),
    ],
  },
  {
    name: 'expediente_docs',
    cols: [
      ...tenant(),
      f('periodo', T.text, { notNull: true }), // YYYY-MM
      f('tipo', T.text, { notNull: true }), // csf|opinion_sat|opinion_imss|opinion_infonavit
      f('fecha', T.text), // fecha de emisión
      f('folio', T.text),
      f('resultado', T.text), // positiva|negativa|sin_opinion|no_aplica
      f('regimen', T.text), // sólo CSF
      f('domicilio', T.text), // sólo CSF
      f('file_id', T.ref, { ref: 'files' }),
      f('notas', T.text),
      f('created_by', T.ref, { ref: 'users' }),
      ...stamps(),
    ],
    index: [['company_id', 'periodo', 'tipo']],
  },
  {
    name: 'enlaces_sat',
    cols: [
      ...tenant(),
      f('clave', T.text, { notNull: true }),
      f('titulo', T.text, { notNull: true }),
      f('url', T.text, { notNull: true }),
      f('notas', T.text),
      ...stamps(),
    ],
    index: [['company_id', 'clave']],
  },
  {
    name: 'fonacot_creditos',
    cols: [
      ...tenant(),
      f('trabajador', T.text, { notNull: true }),
      f('curp', T.text),
      f('numero_credito', T.text),
      f('institucion', T.text, { notNull: true, default: 'FONACOT' }),
      f('descuento_mensual', T.int, { notNull: true, default: 0 }), // centavos
      f('saldo', T.int, { notNull: true, default: 0 }),
      f('inicio', T.text),
      f('estatus', T.text, { notNull: true, default: 'activo' }), // activo|liquidado|suspendido
      f('notas', T.text),
      ...stamps(),
    ],
  },
  {
    name: 'tasas_depreciacion',
    cols: [
      f('categoria', T.text, { notNull: true }),
      f('tasa_anual', T.int, { notNull: true }), // por ciento entero
      f('cuenta_activo', T.text),
      f('cuenta_depreciacion', T.text),
      f('cuenta_gasto', T.text),
      f('fuente', T.text),
      f('vigencia_desde', T.text),
      f('vigencia_hasta', T.text),
    ],
  },
  {
    name: 'activos_fijos',
    cols: [
      ...tenant(),
      f('nombre', T.text, { notNull: true }),
      f('categoria', T.text, { notNull: true }),
      f('fecha_adquisicion', T.text, { notNull: true }),
      f('monto', T.int, { notNull: true }), // centavos, sin IVA
      f('valor_salvamento', T.int, { notNull: true, default: 0 }),
      f('tasa_anual', T.int, { notNull: true }),
      f('meses_depreciados', T.int, { notNull: true, default: 0 }),
      f('depreciacion_acumulada', T.int, { notNull: true, default: 0 }),
      f('cuenta_activo', T.text), f('cuenta_depreciacion', T.text), f('cuenta_gasto', T.text),
      f('estatus', T.text, { notNull: true, default: 'activo' }), // activo|baja
      f('fecha_baja', T.text),
      f('tipo_baja', T.text), // venta|destruccion|donacion
      f('a_credito', T.int, { notNull: true, default: 0 }),
      f('precio_venta', T.int),
      f('resultado_baja', T.int), // positivo = utilidad, negativo = pérdida
      f('poliza_baja_id', T.ref, { ref: 'polizas' }),
      f('recuperacion_seguro', T.int, { notNull: true, default: 0 }), // lo que pagó el seguro después de la baja
      f('poliza_recuperacion_id', T.ref, { ref: 'polizas' }),
      f('notas', T.text),
      ...stamps(),
    ],
  },
  {
    name: 'depreciacion_registros',
    cols: [
      ...tenant(),
      f('activo_id', T.ref, { ref: 'activos_fijos', notNull: true }),
      f('periodo', T.text, { notNull: true }), // AAAA-MM
      f('importe', T.int, { notNull: true }),
      f('acumulado', T.int, { notNull: true }),
      f('poliza_id', T.ref, { ref: 'polizas' }),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['company_id', 'periodo']],
  },
  {
    name: 'tipos_cambio',
    cols: [
      ...tenant(),
      f('fecha', T.text, { notNull: true }),
      f('moneda', T.text, { notNull: true }), // USD, EUR...
      f('tipo_cambio', T.num, { notNull: true }), // pesos por unidad de moneda extranjera
      f('fuente', T.text),
    ],
    index: [['company_id', 'moneda', 'fecha']],
  },
  {
    name: 'cuentas_extranjeras',
    cols: [
      ...tenant(),
      f('cuenta', T.text, { notNull: true }), // cuenta contable (código)
      f('moneda', T.text, { notNull: true }),
      f('saldo_me', T.int, { notNull: true, default: 0 }), // centavos de la moneda extranjera
      f('naturaleza', T.text, { notNull: true, default: 'activo' }), // activo|pasivo (según la cuenta contable)
      f('tc_original', T.num, { notNull: true, default: 1 }),
      f('tc_actual', T.num, { notNull: true, default: 1 }),
      ...stamps(),
    ],
  },
  {
    name: 'revaluaciones',
    cols: [
      ...tenant(),
      f('cuenta_id', T.ref, { ref: 'cuentas_extranjeras', notNull: true }),
      f('fecha', T.text, { notNull: true }),
      f('moneda', T.text),
      f('saldo_me', T.int, { notNull: true }),
      f('tc_anterior', T.num, { notNull: true }),
      f('tc_nuevo', T.num, { notNull: true }),
      f('diferencia', T.int, { notNull: true }), // centavos de peso; positivo = ganancia
      f('poliza_id', T.ref, { ref: 'polizas' }),
      f('created_at', T.dt, { notNull: true }),
    ],
  },
  {
    name: 'pagos_provisionales',
    cols: [
      ...tenant(),
      f('ejercicio', T.int, { notNull: true }),
      f('mes', T.int, { notNull: true }), // 1..12
      f('ingresos_nominales', T.int, { notNull: true }),
      f('coeficiente', T.num, { notNull: true }),
      f('utilidad_estimada', T.int, { notNull: true }),
      f('ptu_pagada', T.int, { notNull: true, default: 0 }),
      f('perdidas_aplicadas', T.int, { notNull: true, default: 0 }),
      f('base', T.int, { notNull: true }),
      f('tasa', T.int, { notNull: true, default: 30 }),
      f('impuesto', T.int, { notNull: true }),
      f('pagos_anteriores', T.int, { notNull: true, default: 0 }),
      f('a_cargo', T.int, { notNull: true }),
      f('pago_en_exceso', T.int, { notNull: true, default: 0 }), // cuando los pagos previos superan el impuesto del mes
      f('created_by', T.ref, { ref: 'users' }),
      f('created_at', T.dt, { notNull: true }),
    ],
    index: [['company_id', 'ejercicio', 'mes']],
  },
  {
    name: 'declaraciones_anuales',
    cols: [
      ...tenant(),
      f('ejercicio', T.int, { notNull: true }),
      f('ingresos_nominales', T.int, { notNull: true }), // centavos
      f('utilidad_fiscal', T.int, { notNull: true }),
      f('ptu_pagada', T.int, { notNull: true, default: 0 }),
      f('coeficiente', T.num, { notNull: true }), // utilidad / ingresos, 4 decimales
      ...stamps(),
    ],
    index: [['company_id', 'ejercicio']],
  },
  {
    name: 'perdidas_fiscales',
    cols: [
      ...tenant(),
      f('ejercicio_origen', T.int, { notNull: true }),
      f('monto_original', T.int, { notNull: true }),
      f('remanente', T.int, { notNull: true }),
      f('inpc_cierre', T.num),
      ...stamps(),
    ],
  },
  {
    name: 'perdidas_aplicaciones',
    cols: [
      ...tenant(),
      f('perdida_id', T.ref, { ref: 'perdidas_fiscales', notNull: true }),
      f('ejercicio', T.int, { notNull: true }),
      f('monto', T.int, { notNull: true }),
      f('factor', T.num, { notNull: true, default: 1 }),
      f('created_at', T.dt, { notNull: true }),
    ],
  },
  {
    name: 'efos',
    cols: [
      f('rfc', T.text, { notNull: true }),
      f('nombre', T.text),
      f('situacion', T.text), // presunto|desvirtuado|definitivo|sentencia
      f('lista', T.text, { notNull: true, default: '69B' }), // 69|69B
      f('publicado', T.text),
      f('fuente', T.text),
      f('created_at', T.dt, { notNull: true }),
    ],
  },
  {
    name: 'process_jobs',
    cols: [
      ...tenant(),
      f('year', T.int, { notNull: true }),
      f('month', T.int, { notNull: true }),
      f('status', T.text, { notNull: true, default: 'pendiente' }),
      f('cursor_id', T.ref, { notNull: true, default: 0 }),
      f('total', T.int, { notNull: true, default: 0 }),
      f('processed', T.int, { notNull: true, default: 0 }),
      f('committed', T.int, { notNull: true, default: 0 }),
      f('pending', T.int, { notNull: true, default: 0 }),
      f('created_by', T.ref, { ref: 'users' }),
      f('finished_at', T.dt),
      f('created_at', T.dt, { notNull: true }),
      f('updated_at', T.dt, { notNull: true }),
    ],
    index: [['company_id', 'year', 'month']],
  },
  {
    name: 'schema_version',
    cols: [
      f('version', T.int, { notNull: true }),
      f('applied_at', T.dt, { notNull: true }),
      f('note', T.text),
    ],
  },
];

/* -------------------------------------------------------------------- */
/* Generador de DDL                                                      */
/* -------------------------------------------------------------------- */

const PG_TYPES = {
  [T.id]: 'BIGSERIAL',
  [T.ref]: 'BIGINT',
  [T.text]: 'TEXT',
  [T.int]: 'INTEGER',
  [T.money]: 'BIGINT',
  [T.rate]: 'BIGINT',
  [T.bool]: 'SMALLINT',
  [T.date]: 'TEXT',
  [T.dt]: 'TEXT',
  [T.json]: 'TEXT',
  [T.num]: 'NUMERIC(18,6)',
};

const SQLITE_TYPES = {
  [T.id]: 'INTEGER',
  [T.ref]: 'INTEGER',
  [T.text]: 'TEXT',
  [T.int]: 'INTEGER',
  [T.money]: 'INTEGER',
  [T.rate]: 'INTEGER',
  [T.bool]: 'INTEGER',
  [T.date]: 'TEXT',
  [T.dt]: 'TEXT',
  [T.json]: 'TEXT',
  [T.num]: 'REAL',
};

const q = (name) => `"${name}"`;

/** DDL para un motor: 'sqlite' | 'postgres'. */
export function generateDdl(dialect = 'sqlite') {
  const isPg = dialect === 'postgres';
  const types = isPg ? PG_TYPES : SQLITE_TYPES;
  const out = [];
  out.push('-- Generado por src/db/schema.js. No editar a mano.');

  for (const t of TABLES) {
    const defs = [];
    const hasId = !t.primary;
    if (hasId) {
      defs.push(isPg ? '"id" BIGSERIAL PRIMARY KEY' : '"id" INTEGER PRIMARY KEY AUTOINCREMENT');
    }
    for (const c of t.cols) {
      let def = `${q(c.name)} ${types[c.type]}`;
      if (t.primary && t.primary.includes(c.name)) def += ' NOT NULL';
      else if (c.notNull) def += ' NOT NULL';
      if (c.unique) def += ' UNIQUE';
      if (c.default !== undefined) {
        def += ` DEFAULT ${typeof c.default === 'string' ? `'${c.default}'` : c.default}`;
      }
      defs.push(def);
    }
    if (t.primary) defs.push(`PRIMARY KEY (${t.primary.map(q).join(', ')})`);
    // PostgreSQL exige que la tabla referenciada exista: las llaves se agregan
    // al final con ALTER TABLE para permitir referencias hacia adelante.
    if (!isPg) {
      for (const c of t.cols) {
        if (c.ref) {
          defs.push(`FOREIGN KEY (${q(c.name)}) REFERENCES ${q(c.ref)}("id") ON DELETE ${c.onDelete ? c.onDelete.toUpperCase() : 'RESTRICT'}`);
        }
      }
    }
    out.push(`\nCREATE TABLE IF NOT EXISTS ${q(t.name)} (\n  ${defs.join(',\n  ')}\n);`);
    for (const u of t.unique || []) {
      out.push(`CREATE UNIQUE INDEX IF NOT EXISTS ${q(`ux_${t.name}_${u.join('_')}`)} ON ${q(t.name)} (${u.map(q).join(', ')});`);
    }
    for (const ix of t.index || []) {
      out.push(`CREATE INDEX IF NOT EXISTS ${q(`ix_${t.name}_${ix.join('_')}`)} ON ${q(t.name)} (${ix.map(q).join(', ')});`);
    }
  }

  if (isPg) {
    for (const t of TABLES) {
      for (const c of t.cols) {
        if (!c.ref) continue;
        const cn = `fk_${t.name}_${c.name}`;
        out.push(`ALTER TABLE ${q(t.name)} DROP CONSTRAINT IF EXISTS ${q(cn)};`);
        out.push(
          `ALTER TABLE ${q(t.name)} ADD CONSTRAINT ${q(cn)} FOREIGN KEY (${q(c.name)}) REFERENCES ${q(c.ref)}("id") ON DELETE ${c.onDelete ? c.onDelete.toUpperCase() : 'RESTRICT'};`,
        );
      }
    }
  }
  return out.join('\n');
}

/** Lista de tablas en orden de declaración. */
export const TABLE_NAMES = TABLES.map((t) => t.name);

/**
 * Tablas ordenadas de padres a hijos según sus llaves foráneas.
 *
 * Sirve para restaurar respaldos sin desactivar la verificación de llaves —algo
 * que en Neon o Supabase requeriría superusuario y no está disponible—:
 * se borra en orden inverso (hijos primero) y se inserta en orden directo.
 * Las auto-referencias y los ciclos se ignoran, porque dentro de una misma
 * transacción el orden entre esas tablas no puede satisfacerse de otra forma.
 */
export function topoOrderTables() {
  const deps = new Map(
    TABLES.map((t) => [t.name, new Set(t.cols.filter((c) => c.ref && c.ref !== t.name).map((c) => c.ref))]),
  );
  const out = [];
  const done = new Set();
  const visiting = new Set();

  const visit = (name) => {
    if (done.has(name) || visiting.has(name)) return;
    visiting.add(name);
    for (const dep of deps.get(name) || []) if (deps.has(dep)) visit(dep);
    visiting.delete(name);
    done.add(name);
    out.push(name);
  };

  for (const t of TABLES) visit(t.name);
  return out;
}

/** Tablas que tienen columna `id` (todas menos las de llave compuesta). */
export const TABLES_WITH_ID = TABLES.filter((t) => !t.primary).map((t) => t.name);

export default { TABLES, generateDdl, TABLE_NAMES, topoOrderTables, TABLES_WITH_ID, T, f };

/**
 * DDL para agregar una columna que falta en una base ya creada. Nunca lleva
 * NOT NULL: la tabla puede tener filas y el valor queda vacío hasta capturarlo.
 */
export function alterColumnDdl(table, col, dialect = 'sqlite') {
  const tipos = dialect === 'postgres' ? PG_TYPES : SQLITE_TYPES;
  let def = `ALTER TABLE "${table}" ADD COLUMN "${col.name}" ${tipos[col.type]}`;
  if (col.default !== undefined) {
    def += ` DEFAULT ${typeof col.default === 'string' ? `'${col.default}'` : col.default}`;
  }
  return `${def};`;
}

/** Columnas definidas en el esquema para una tabla. */
export function columnsOf(table) {
  const t = TABLES.find((x) => x.name === table);
  return t ? t.cols.filter((c) => c.name !== 'id') : [];
}
