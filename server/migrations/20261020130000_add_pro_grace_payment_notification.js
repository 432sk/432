async function up(knex) {
	await knex.schema.alterTable("users", table => {
		table.boolean("pro_grace_payment_pending").notNullable().defaultTo(false);
	});
}

async function down(knex) {
	await knex.schema.alterTable("users", table => table.dropColumn("pro_grace_payment_pending"));
}

module.exports = { up, down };
