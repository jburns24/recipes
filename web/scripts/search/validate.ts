/** Score the committed weights on held-out titles. Exits 1 when correctly typed words fail. */
import { buildCatalogues } from './catalogues.js';
import { evaluate, fitness, formatReport } from './evaluate.js';

const report = evaluate(buildCatalogues('held out', 777));
console.log(formatReport(report));
console.log(`Fitness ${fitness(report).toFixed(4)}`);
const failed = Object.values(report).some((scores) =>
  (['word', 'half word', 'words'] as const).some((kind) => {
    const score = scores[kind];
    return !score || score.right < score.total || score.exact < score.total;
  }),
);
if (failed) {
  console.error('Correctly typed words must always find exactly the right titles.');
  process.exit(1);
}
