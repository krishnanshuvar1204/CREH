import "reflect-metadata";
import path from "path";
import { DataSource } from "typeorm";
import * as dotenv from "dotenv";

dotenv.config();

// Schema: production uses migrations (`npm run db:migrate`, starting from the ReleaseBaseline migration).
// `npm run db:setup` (synchronize) is a local-only shortcut. Paths are relative to this file so the same
// config works from src/ (ts-node) and from the compiled dist/ (node).
export const AppDataSource = new DataSource({
    type: "postgres",
    host: process.env.DB_HOST || "localhost",
    port: parseInt(process.env.DB_PORT || "5432"),
    username: process.env.DB_USER || "postgres",
    password: process.env.DB_PASSWORD || "postgres",
    database: process.env.DB_NAME || "creh",
    synchronize: false,
    logging: false,
    entities: [path.join(__dirname, "entity/**/*.{ts,js}")],
    migrations: [path.join(__dirname, "migration/**/*.{ts,js}")],
    subscribers: [],
});
