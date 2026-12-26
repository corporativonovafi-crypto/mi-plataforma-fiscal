/** Aplica el esquema y, opcionalmente, crea la empresa de demostración. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../src/db/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const db = await openDb(process.env.DATABASE_URL || `sqlite:${path.join(__dirname, '..', 'data', 'erp.db')}`);
await migrate(db);
console.log(`Esquema aplicado en ${db.dialect}${db.file ? ` · ${db.file}` : ''}`);
// Catálogo de agrupadores: si sólo hay la semilla, carga el Anexo 24 incluido.
const { seedSatGroups } = await import('../src/domain/catalogo.js');
const agrupadores = await seedSatGroups(db);
console.log(`Agrupadores SAT disponibles: ${agrupadores}`);
if (process.env.SEED_DEMO === '1') {
  const { seedDemo } = await import('../src/db/seed.js');
  const r = await seedDemo(db);
  console.log(`Empresa demo: ${r.companyId} (creada: ${r.created})`);
}
await db.close();
