async function up(knex) {
	await knex.schema.createTable("connectRequest", table => {
		table.string("id").primary();
		table.string("requestId", 64).notNullable().unique();
		table.text("challenge").notNullable();
		table.string("secretHash", 64).notNullable();
		table.string("status").notNullable();
		table.text("account").nullable();
		table.dateTime("expiresAt").notNullable().index();
	});
	await knex.schema.createTable("connectWallet", table => {
		table.string("id").primary();
		table.string("identity", 64).notNullable().unique();
		table.string("userId").notNullable().references("id").inTable("user").onDelete("CASCADE").index();
		table.dateTime("createdAt").notNullable();
	});
}

async function down(knex) {
	await knex.schema.dropTableIfExists("connectWallet");
	await knex.schema.dropTableIfExists("connectRequest");
}

module.exports = { up, down };
