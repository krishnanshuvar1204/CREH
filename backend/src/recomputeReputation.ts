import { AppDataSource } from "./data-source";
import { recomputeAll } from "./services/reputationService";

// Backfill / formula-change helper: recomputes users.reputation_score for everyone.
// Usage: npm run reputation:recompute
async function main() {
    await AppDataSource.initialize();
    const n = await recomputeAll();
    console.log(`Recomputed reputation for ${n} users`);
    await AppDataSource.destroy();
    process.exit(0); // the cache connection keeps the event loop alive
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
