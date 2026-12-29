const knex = require("../knex");
const utils = require("../utils");

function sanitize(apiKey) {
	return {
		id: apiKey.id,
		description: apiKey.description || apiKey.name || "",
		created_at: apiKey.created_at,
		updated_at: apiKey.updated_at
	};
}

function sanitizeWithSecret(apiKey) {
	return {
		...sanitize(apiKey),
		key: apiKey.key
	};
}

async function getByUser(userId) {
	const keys = await knex("api_keys")
		.select("id", "name", "description", "created_at", "updated_at")
		.where({ user_id: userId })
		.orderBy("created_at", "asc");

	return keys.map(sanitize);
}

async function countByUser(userId) {
	const [{ count }] = await knex("api_keys")
		.where({ user_id: userId })
		.count("* as count");

	return typeof count === "number" ? count : parseInt(count, 10);
}

async function create(userId, key, description) {
	await knex("api_keys").insert({
		user_id: userId,
		key,
		name: description || null,
		description,
		created_at: utils.dateToUTC(new Date()),
		updated_at: utils.dateToUTC(new Date())
	});

	return sanitizeWithSecret(await knex("api_keys").where({ key }).first());
}

async function findUserByKey(key) {
	return knex("api_keys")
		.join("users", "api_keys.user_id", "users.id")
		.select("users.*")
		.where("api_keys.key", key)
		.first();
}

async function remove(userId, keyId) {
	return knex("api_keys")
		.where({ user_id: userId, id: keyId })
		.delete();
}

async function rotate(userId, keyId, key) {
	await knex("api_keys")
		.where({ user_id: userId, id: keyId })
		.update({
			key,
			updated_at: utils.dateToUTC(new Date())
		});

	const apiKey = await knex("api_keys")
		.where({ user_id: userId, id: keyId })
		.first();

	return apiKey ? sanitizeWithSecret(apiKey) : null;
}

module.exports = {
	countByUser,
	create,
	findUserByKey,
	getByUser,
	remove,
	rotate,
};
