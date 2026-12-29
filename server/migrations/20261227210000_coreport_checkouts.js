exports.up = async function(knex) {
	await knex.schema.createTable("coreport_checkouts", table => {
		table.string("id", 36).primary();
		table.integer("user_id").unsigned().references("id").inTable("users").onDelete("CASCADE");
		table.integer("link_id").unsigned().references("id").inTable("links").onDelete("CASCADE");
		table.string("receiver", 128).notNullable();
		table.decimal("amount", 12, 2).notNullable();
		table.string("currency", 8).notNullable();
		table.decimal("monthly_price", 12, 2);
		table.string("collector", 128);
		table.decimal("fee_percent", 7, 4).notNullable().defaultTo(0);
		table.boolean("signed").notNullable().defaultTo(false);
		table.string("transaction_id").unique();
		table.timestamp("created_at").notNullable().defaultTo(knex.fn.now()).index();
		table.timestamp("paid_at");
	});
};

exports.down = async function(knex) {
	await knex.schema.dropTableIfExists("coreport_checkouts");
};
