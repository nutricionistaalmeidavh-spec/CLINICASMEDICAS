/**
 * Regras do sistema atual que já não dependiam da tela. Ficam numa fonte só:
 * a interface nova usa os mesmos arquivos até a antiga ser desligada.
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export const odontology = require('../../js/core/odontology-model.js');
export const supernumerary = require('../../js/core/supernumerary-model.js');
export const operations = require('../../js/core/operations-model.js'); // estoque, repasse, financeiro
export const fiscal = require('../../js/modules/fiscal/fiscal-core.js');
export const importModel = require('../../js/core/import-model.js');
export const { parseXlsx } = require('../../js/core/xlsx-node.js');
