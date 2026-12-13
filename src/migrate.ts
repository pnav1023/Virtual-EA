import { z } from "zod";
import { createDb, migrateToLatest } from "./packages/store/index.js";

const databaseUrl = z.string().min(1).parse(process.env.DATABASE_URL);
const db = createDb(databaseUrl);
try {
  const applied = await migrateToLatest(db);
  console.log(
    applied.length ? `Applied: ${applied.join(", ")}` : "Already up to date"
  );
} finally {
  await db.destroy();
}
