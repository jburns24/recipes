/** Score the committed model against its snapshot. Exits 1 when a required query is wrong. */
import { createSearch } from '../../src/lib/search/model.js';
import { buildCases } from './cases.js';
import { evaluate, formatReport } from './evaluate.js';
import { readModel, readSnapshot } from './files.js';

const model = readModel();
const snapshot = readSnapshot();
if (model.snapshot.sha256 !== snapshot.sha256) {
  console.error('The model was not trained on this snapshot. Run `task search:train`.');
  process.exit(1);
}
const report = evaluate(buildCases(snapshot.recipes.map((r) => r.title)), createSearch(model));
console.log(
  `Model ${model.snapshot.id}: ${model.paths.length} recipes, ${atob(model.weights).length} bytes of weights + ${atob(model.pairs).length} byte pair bitmap`,
);
console.log(formatReport(report));
if (report.failures.length) process.exit(1);
