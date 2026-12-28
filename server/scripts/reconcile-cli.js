import { closeDb } from '../db.js';
import { runReconciliation } from '../services/reconciliation.js';

const summary = await runReconciliation();
console.log(JSON.stringify(summary, null, 2));
closeDb();
