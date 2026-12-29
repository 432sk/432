async function up(knex) {
	const hasIncludePlayer = await knex.schema.hasColumn("links", "include_player");
	if (!hasIncludePlayer) {
		await knex.schema.alterTable("links", table => {
			table.boolean("include_player").notNullable().defaultTo(false);
		});
	}
}

async function down(knex) {
	const hasIncludePlayer = await knex.schema.hasColumn("links", "include_player");
	if (hasIncludePlayer) {
		await knex.schema.alterTable("links", table => {
			table.dropColumn("include_player");
		});
	}
}

module.exports = { up, down };
