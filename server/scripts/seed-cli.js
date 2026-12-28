import { closeDb } from '../db.js';
import { seedAll } from '../services/seed.js';
import { config } from '../config.js';

seedAll();
console.log(`Seed complete. Database: ${config.dbPath}`);
closeDb();
