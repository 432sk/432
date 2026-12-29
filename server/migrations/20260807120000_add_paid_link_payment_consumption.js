exports.up = async function(knex) {
	await knex.schema.alterTable("paid_link_payments", table => {
		table.timestamp("used_at").nullable();
	});
};

exports.down = async function(knex) {
	await knex.schema.alterTable("paid_link_payments", table => {
		table.dropColumn("used_at");
	});
};
