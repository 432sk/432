exports.up = async function(knex) {
	await knex.schema.createTable("coreport_payments", table => {
		table.string("transaction_id").primary();
		table.timestamp("created_at").notNullable().defaultTo(knex.fn.now());
	});
};

exports.down = async function(knex) {
	await knex.schema.dropTableIfExists("coreport_payments");
};
