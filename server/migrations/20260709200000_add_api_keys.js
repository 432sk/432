/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
async function up(knex) {
	const hasTable = await knex.schema.hasTable("api_keys");
	if (!hasTable) {
		await knex.schema.createTable("api_keys", table => {
			table.increments("id").primary();
			table
				.integer("user_id")
				.unsigned()
				.notNullable()
				.references("id")
				.inTable("users")
				.onDelete("CASCADE");
			table.string("key").notNullable().unique();
			table.string("name", 80).nullable();
			table.timestamps(false, true);
		});
	}

	const legacyKeys = await knex("users")
		.select("id", "apikey")
		.whereNotNull("apikey")
		.whereNot("apikey", "");

	for (const user of legacyKeys) {
		const existing = await knex("api_keys").where({ key: user.apikey }).first();
		if (existing) continue;

		await knex("api_keys").insert({
			user_id: user.id,
			key: user.apikey,
			created_at: new Date(),
			updated_at: new Date()
		});
	}
}

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
async function down(knex) {
	await knex.schema.dropTableIfExists("api_keys");
}

module.exports = {
	up,
	down,
};
