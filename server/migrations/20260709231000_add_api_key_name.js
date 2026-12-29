async function up(knex) {
	const hasName = await knex.schema.hasColumn("api_keys", "name");
	if (!hasName) {
		await knex.schema.alterTable("api_keys", table => {
			table.string("name", 80).nullable();
		});
	}
}

async function down(knex) {
	const hasName = await knex.schema.hasColumn("api_keys", "name");
	if (hasName) {
		await knex.schema.alterTable("api_keys", table => {
			table.dropColumn("name");
		});
	}
}

module.exports = {
	up,
	down,
};
