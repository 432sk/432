const env = require("./env");
const knex = require("./knex");
const corepass = require("./corepass");
const { getDatabaseConnection } = require("./database-config");
const query = require("./queries");
const utils = require("./utils");
const { ROLES } = require("./consts");

let authPromise;
let handlerPromise;
let helpersPromise;

function getBaseURL() {
	const protocol = process.env.NODE_ENV === "production" || env.CUSTOM_DOMAIN_USE_HTTPS ? "https" : "http";
	return (env.BETTER_AUTH_URL || `${protocol}://${env.DEFAULT_DOMAIN}`).replace(/\/$/, "");
}

async function ensureAppUser(authUser, sessionRecord) {
	if (!authUser?.isCorePass || !sessionRecord?.id) return null;
	const { registered, coreId } = await corepass.state({ user: authUser, session: sessionRecord });
	if (!registered) return null;

	const email = authUser.email.toLowerCase();
	const isAdmin = utils.getAdminEmails().includes(email);
	let user = await query.user.find({ email });

	if (!user) {
		user = await query.user.create({
			email,
			password: null,
			role: isAdmin ? ROLES.ADMIN : ROLES.USER,
			verified: authUser.emailVerified ?? true,
		});
	} else if (isAdmin && user.role !== ROLES.ADMIN) {
		user = await query.user.update({ id: user.id }, { role: ROLES.ADMIN });
	}

	return {
		...user,
		coreId,
		coreIdLabel: coreId.slice(0, 4) + "…" + coreId.slice(-4),
		admin: utils.isAdmin(user),
		pro: utils.hasProAccess(user),
		apiKeyLimit: utils.getApiKeyLimit(user),
		proStatus: user.pro_status,
		proExpiresAt: user.pro_expires_at,
		proFeatures: user.pro_features
	};
}

async function findAuthUserByEmail(email) {
	return knex("user").where({ email: email.toLowerCase() }).first();
}

async function removeAuthUserByEmail(email) {
	const authUser = await findAuthUserByEmail(email);
	if (!authUser) return;

	await knex("account").where({ userId: authUser.id }).delete();
	await knex("session").where({ userId: authUser.id }).delete();
	await knex("connectWallet").where({ userId: authUser.id }).delete();
	for (const table of ["passkey", "corepass_profile", "restore_challenge"]) {
		await knex(table).where({ userId: authUser.id }).delete();
	}
	await knex("user").where({ id: authUser.id }).delete();
}

async function createDatabase() {
	if (knex.isPostgres) {
		const { Pool } = require("pg");
		return new Pool({
			...getDatabaseConnection(env),
			min: env.DB_POOL_MIN,
			max: env.DB_POOL_MAX,
		});
	}

	if (knex.isMySQL) {
		const { createPool } = require("mysql2/promise");
		return createPool({
			host: env.DB_HOST,
			port: env.DB_PORT,
			database: env.DB_NAME,
			user: env.DB_USER,
			password: env.DB_PASSWORD,
			ssl: env.DB_SSL,
			waitForConnections: true,
			connectionLimit: env.DB_POOL_MAX,
		});
	}

	const Database = require("better-sqlite3");
	return new Database(env.DB_FILENAME);
}

async function getAuth() {
	if (!authPromise) {
		authPromise = (async () => {
			const { betterAuth } = await import("better-auth");
			const database = await createDatabase();
			return betterAuth({
				...await corepass.options(getBaseURL()),
				appName: env.SITE_NAME,
				baseURL: getBaseURL(),
				basePath: "/api/auth",
				secret: env.BETTER_AUTH_SECRET,
				database,
				databaseHooks: {
					session: { create: { before: corepass.bindRecovery } },
				},
			});
		})();
	}

	return authPromise;
}

async function getNodeHelpers() {
	if (!helpersPromise) {
		helpersPromise = import("better-auth/node");
	}
	return helpersPromise;
}

async function getHandler() {
	if (!handlerPromise) {
		handlerPromise = (async () => {
			const auth = await getAuth();
			const { toNodeHandler } = await getNodeHelpers();
			return toNodeHandler(auth);
		})();
	}
	return handlerPromise;
}

async function getSession(req) {
	const auth = await getAuth();
	const { fromNodeHeaders } = await getNodeHelpers();
	return auth.api.getSession({
		headers: fromNodeHeaders(req.headers),
	});
}

module.exports = {
	ensureAppUser,
	getAuth,
	getBaseURL,
	getHandler,
	getSession,
	removeAuthUserByEmail,
};
