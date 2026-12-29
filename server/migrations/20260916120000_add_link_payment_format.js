exports.up = async knex => {
	if (!await knex.schema.hasColumn("links", "payment_format")) {
		await knex.schema.alterTable("links", table => {
			table.string("payment_format", 32).notNullable().defaultTo("payto");
		});
	}
};

exports.down = async knex => {
	if (await knex.schema.hasColumn("links", "payment_format")) {
		await knex.schema.alterTable("links", table => table.dropColumn("payment_format"));
	}
};
