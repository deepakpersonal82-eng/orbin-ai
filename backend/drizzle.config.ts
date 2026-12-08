import { defineConfig } from 'drizzle-kit';
// dotenv is not a dependency; Node (>= 20.12) can read .env itself.
try {
  process.loadEnvFile();
} catch (error) {
  if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
}
export default defineConfig({
  schema: './src/database/schema.ts',
  out: './src/database/migrations',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL ?? '' },
});
