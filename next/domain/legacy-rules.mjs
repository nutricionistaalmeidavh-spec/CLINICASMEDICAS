/**
 * Regras do sistema atual que já não dependiam da tela. Vieram de js/ com
 * a extensão trocada; um teste confere se continuam iguais enquanto o código antigo existir.
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export const odontology = require('./legacy/odontology-model.cjs');
export const supernumerary = require('./legacy/supernumerary-model.cjs');
export const operations = require('./legacy/operations-model.cjs'); // estoque, repasse, financeiro
export const fiscal = require('./legacy/fiscal-core.cjs');
export const importModel = require('./legacy/import-model.cjs');
export const { parseXlsx } = require('./legacy/xlsx-node.cjs');
export const { createFocusClient } = require('./legacy/focus-client.cjs');
