exports.up = async function(knex) {
	await knex.schema.createTable("refund_requests", table => {
		table.increments("id").primary();
		table.integer("link_id").unsigned().nullable()
			.references("id").inTable("links").onDelete("SET NULL");
		table.integer("requester_user_id").unsigned().nullable()
			.references("id").inTable("users").onDelete("SET NULL");
		table.string("link").notNullable();
		table.string("sender_email").notNullable();
		table.string("seller_email").notNullable();
		table.text("description").notNullable();
		table.string("transaction_id").nullable();
		table.string("status").notNullable().defaultTo("pending");
		table.text("delivery_error").nullable();
		table.timestamp("sent_at").nullable();
		table.timestamp("created_at").notNullable().defaultTo(knex.fn.now());
		table.timestamp("updated_at").notNullable().defaultTo(knex.fn.now());
	});
};

exports.down = async function(knex) {
	await knex.schema.dropTableIfExists("refund_requests");
};
