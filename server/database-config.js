function getDatabaseConnection(env, { isSQLite = false } = {}) {
	if (isSQLite) {
		return { filename: env.DB_FILENAME };
	}

	if (env.DATABASE_URL) {
		return {
			connectionString: env.DATABASE_URL,
			...(env.DB_SSL && { ssl: true }),
		};
	}

	return {
		host: env.DB_HOST,
		port: env.DB_PORT,
		database: env.DB_NAME,
		user: env.DB_USER,
		password: env.DB_PASSWORD,
		ssl: env.DB_SSL,
	};
}

module.exports = { getDatabaseConnection };
