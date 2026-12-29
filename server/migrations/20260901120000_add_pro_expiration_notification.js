/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
async function up(knex) {
	const exists = await knex.schema.hasColumn("users", "pro_expiration_notified_at");
	if (!exists) {
		await knex.schema.alterTable("users", table => {
			table.timestamp("pro_expiration_notified_at").nullable();
		});
	}
}

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
async function down(knex) {
	const exists = await knex.schema.hasColumn("users", "pro_expiration_notified_at");
	if (exists) {
		await knex.schema.alterTable("users", table => {
			table.dropColumn("pro_expiration_notified_at");
		});
	}
}

module.exports = { up, down };
