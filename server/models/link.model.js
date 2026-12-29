async function createLinkTable(knex) {
  const hasTable = await knex.schema.hasTable("links");

  if (!hasTable) {
    await knex.schema.createTable("links", table => {
      table.increments("id").primary();
      table.string("address").notNullable();
      table.string("description");
      table
        .boolean("favorite")
        .notNullable()
        .defaultTo(false);
      table
        .boolean("banned")
        .notNullable()
        .defaultTo(false);
      table
        .integer("banned_by_id")
        .unsigned()
        .references("id")
        .inTable("users");
      table
        .integer("domain_id")
        .unsigned()
        .references("id")
        .inTable("domains");
      table.string("domain_name");
      table.string("password");
      table.dateTime("expire_in");
      table.string("target", 2040).notNullable();
      table
        .boolean("use_gateway")
        .notNullable()
        .defaultTo(false);
		table
			.boolean("include_player")
			.notNullable()
			.defaultTo(false);
		table.string("payment_format", 32).notNullable().defaultTo("payto");
      table.string("fintag_ican_xcb");
      table.decimal("fintag_defi_fee", 5, 2);
      table.boolean("fresh").notNullable().defaultTo(false);
      table.integer("directory_category_id").unsigned().nullable();
      table.boolean("paid").notNullable().defaultTo(false);
      table.string("payment_core_id", 128).nullable();
      table.decimal("payment_amount", 18, 2).nullable();
      table
        .integer("user_id")
        .unsigned();
      table
        .foreign("user_id")
        .references("id")
        .inTable("users")
        .onDelete("CASCADE")
        .withKeyName("links_user_id_foreign");
      table
        .integer("visit_count")
        .notNullable()
        .defaultTo(0);
      table
        .uuid("uuid")
        .notNullable()
        .defaultTo(knex.fn.uuid());
      table.timestamps(false, true);
    });
  }

	if (!await knex.schema.hasColumn("links", "payment_format")) {
		await knex.schema.alterTable("links", table => {
			table.string("payment_format", 32).notNullable().defaultTo("payto");
		});
	}

  const hasUUID = await knex.schema.hasColumn("links", "uuid");
  if (!hasUUID) {
    await knex.schema.alterTable("links", table => {
      table
        .uuid("uuid")
        .notNullable()
        .defaultTo(knex.fn.uuid());
    });
  }

  const hasDomainName = await knex.schema.hasColumn("links", "domain_name");
  if (!hasDomainName) {
    await knex.schema.alterTable("links", table => {
      table.string("domain_name").nullable();
    });
  }

  const hasUseGateway = await knex.schema.hasColumn("links", "use_gateway");
  if (!hasUseGateway) {
    await knex.schema.alterTable("links", table => {
      table
        .boolean("use_gateway")
        .notNullable()
        .defaultTo(false);
    });
  }

	const hasIncludePlayer = await knex.schema.hasColumn("links", "include_player");
	if (!hasIncludePlayer) {
		await knex.schema.alterTable("links", table => {
			table.boolean("include_player").notNullable().defaultTo(false);
		});
	}

  const hasFintagIcanXcb = await knex.schema.hasColumn("links", "fintag_ican_xcb");
  const hasFintagDefiFee = await knex.schema.hasColumn("links", "fintag_defi_fee");
  if (!hasFintagIcanXcb || !hasFintagDefiFee) {
    await knex.schema.alterTable("links", table => {
      if (!hasFintagIcanXcb) table.string("fintag_ican_xcb").nullable();
      if (!hasFintagDefiFee) table.decimal("fintag_defi_fee", 5, 2).nullable();
    });
  }

  const hasFavorite = await knex.schema.hasColumn("links", "favorite");
  if (!hasFavorite) {
    await knex.schema.alterTable("links", table => {
      table
        .boolean("favorite")
        .notNullable()
        .defaultTo(false);
    });
  }
}

module.exports = {
  createLinkTable
}
