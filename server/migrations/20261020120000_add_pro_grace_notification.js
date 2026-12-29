async function up(knex) {
	await knex.schema.alterTable("users", table => {
		table.timestamp("pro_grace_notified_at").nullable();
	});
}

async function down(knex) {
	await knex.schema.alterTable("users", table => table.dropColumn("pro_grace_notified_at"));
}

module.exports = { up, down };
