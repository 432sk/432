exports.up = async function(knex) {
	const exists = await knex.schema.hasColumn("users", "adult_content_enabled");
	if (!exists) {
		await knex.schema.alterTable("users", table => {
			table.boolean("adult_content_enabled").notNullable().defaultTo(false);
		});
	}
};

exports.down = async function(knex) {
	const exists = await knex.schema.hasColumn("users", "adult_content_enabled");
	if (exists) {
		await knex.schema.alterTable("users", table => {
			table.dropColumn("adult_content_enabled");
		});
	}
};
