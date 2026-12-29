async function up(knex) {
	const hasFavorite = await knex.schema.hasColumn("links", "favorite");
	if (hasFavorite) return;

	await knex.schema.alterTable("links", table => {
		table.boolean("favorite").notNullable().defaultTo(false);
	});
}

async function down(knex) {
	const hasFavorite = await knex.schema.hasColumn("links", "favorite");
	if (!hasFavorite) return;

	await knex.schema.alterTable("links", table => {
		table.dropColumn("favorite");
	});
}

module.exports = { up, down };
