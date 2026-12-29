async function up(knex) {
	const hasDescription = await knex.schema.hasColumn("api_keys", "description");
	if (!hasDescription) {
		await knex.schema.alterTable("api_keys", table => {
			table.string("description", 128).nullable();
		});
	}

	const hasName = await knex.schema.hasColumn("api_keys", "name");
	if (hasName) {
		await knex("api_keys")
			.whereNull("description")
			.whereNotNull("name")
			.update({ description: knex.ref("name") });
	}
}

async function down(knex) {
	const hasDescription = await knex.schema.hasColumn("api_keys", "description");
	if (hasDescription) {
		await knex.schema.alterTable("api_keys", table => {
			table.dropColumn("description");
		});
	}
}

module.exports = {
	up,
	down,
};
