/**
 * Crea el primer usuario administrador y su empresa.
 *
 *   node scripts/create-admin.js --email a@b.mx --name "Ana" --company "MI EMPRESA SA DE CV" --rfc ABC010101AB1
 *
 * La contraseña se pide por entrada estándar y no se escribe en el historial
 * del shell. No crea datos de demostración.
 */
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { openDb, migrate, insert } from '../src/db/index.js';
import { createUser } from '../src/core/security.js';
import { seedSatGroups } from '../src/domain/catalogo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, arr) => {
    if (cur.startsWith('--')) acc.push([cur.slice(2), arr[i + 1]]);
    return acc;
  }, []),
);

if (!args.email || !args.company || !args.rfc) {
  console.error('Uso: node scripts/create-admin.js --email <correo> --name "<nombre>" --company "<razón social>" --rfc <RFC>');
  process.exit(1);
}

// En un flujo de GitHub Actions no hay terminal: la contraseña llega por la
// variable ADMIN_PASSWORD (secreto) y nunca se escribe en el historial.
let password = process.env.ADMIN_PASSWORD || '';
if (!password) {
  if (!process.stdin.isTTY) {
    console.error('Falta ADMIN_PASSWORD y no hay terminal para pedirla.');
    process.exit(1);
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  password = await rl.question('Contraseña (mínimo 10 caracteres): ');
  rl.close();
}
if (String(password).length < 10) {
  console.error('La contraseña debe tener al menos 10 caracteres.');
  process.exit(1);
}

const db = await openDb(process.env.DATABASE_URL || `sqlite:${path.join(__dirname, '..', 'data', 'erp.db')}`);
await migrate(db);
await seedSatGroups(db);

const now = new Date().toISOString();
const userId = await createUser(db, { email: args.email, name: args.name || args.email, password });
if (process.argv.includes('--superadmin')) {
  await db.run('UPDATE users SET is_superadmin = 1 WHERE id = ?', [userId]);
  console.log('Usuario marcado como SUPERADMINISTRADOR de plataforma.');
}
const orgId = await insert(db, 'orgs', {
  name: args.org || 'DESPACHO',
  kind: 'despacho',
  status: 'activa',
  created_at: now,
  updated_at: now,
});
const companyId = await insert(db, 'companies', {
  org_id: orgId,
  legal_name: args.company,
  rfc: String(args.rfc).toUpperCase(),
  tax_regime: args.regime || '601',
  currency: 'MXN',
  // Estructura por omisión: mayores del SAT (102) y sus subcuentas (102-01).
  account_mask: '3-2-4',
  fiscal_year: Number(args.year) || new Date().getFullYear(),
  settings: JSON.stringify({}),
  is_demo: 0,
  is_active: 1,
  created_at: now,
  updated_at: now,
});
await insert(db, 'company_users', { company_id: companyId, user_id: userId, role: 'admin', created_at: now });
const year = Number(args.year) || new Date().getFullYear();
for (let m = 1; m <= 12; m++) {
  await insert(db, 'periods', { company_id: companyId, year, month: m, status: 'abierto', opened_at: now, created_at: now, updated_at: now });
}
// Catálogo inicial con la estructura del Anexo 24, listo para capturar.
const { crearCatalogoSat } = await import('../src/domain/sat_catalogo.js');
const catalogo = await crearCatalogoSat(db, { companyId, userId, mask: '3-2-4' });
console.log(`Catálogo del SAT: ${catalogo.nivel1} mayores y ${catalogo.nivel2} subcuentas.`);
console.log(`Listo. Empresa ${companyId} (${args.rfc}) con administrador ${args.email}.`);
await db.close();
