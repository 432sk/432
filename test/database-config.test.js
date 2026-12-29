const assert = require("node:assert/strict");
const test = require("node:test");

const { getDatabaseConnection } = require("../server/database-config");

const env = {
	DATABASE_URL: "postgresql://postgres:secret@example.supabase.co:5432/postgres",
	DB_FILENAME: "db/data.sqlite",
	DB_HOST: "localhost",
	DB_PORT: 5432,
	DB_NAME: "432",
	DB_USER: "postgres",
	DB_PASSWORD: "password",
	DB_SSL: true,
};

test("DATABASE_URL takes precedence for managed Postgres connections", () => {
	assert.deepEqual(getDatabaseConnection(env), {
		connectionString: env.DATABASE_URL,
		ssl: true,
	});
});

test("individual database settings remain supported", () => {
	assert.deepEqual(getDatabaseConnection({ ...env, DATABASE_URL: "" }), {
		host: "localhost",
		port: 5432,
		database: "432",
		user: "postgres",
		password: "password",
		ssl: true,
	});
});

test("SQLite always uses its database filename", () => {
	assert.deepEqual(getDatabaseConnection(env, { isSQLite: true }), {
		filename: "db/data.sqlite",
	});
});
