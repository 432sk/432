async function up(knex) {
	await knex.schema.alterTable("user", table => {
		table.boolean("isAnonymous").notNullable().defaultTo(false);
		table.boolean("isCorePass").notNullable().defaultTo(false);
	});
	await knex.schema.alterTable("session", table => {
		table.string("corepassRestoreId").nullable();
	});
	await knex.schema.createTable("passkey", table => {
		table.string("id").primary();
		table.string("userId").notNullable().references("id").inTable("user").onDelete("CASCADE").index();
		table.string("name");
		table.text("publicKey").notNullable();
		// WebAuthn credential IDs are case-sensitive base64url strings.
		const credential = knex.client.dialect === "mysql"
			? table.specificType("credentialID", "varchar(1364) CHARACTER SET ascii COLLATE ascii_bin")
			: table.string("credentialID", 1364);
		credential.notNullable().unique();
		table.bigInteger("counter").notNullable();
		table.string("deviceType").notNullable();
		table.boolean("backedUp").notNullable();
		table.string("transports");
		table.dateTime("createdAt");
		table.string("aaguid");
	});
	await knex.schema.createTable("corepass_profile", table => {
		table.string("id").primary();
		table.string("userId").notNullable().unique().references("id").inTable("user").onDelete("CASCADE");
		table.string("coreId").notNullable().unique();
		table.integer("o18y").notNullable();
		table.integer("o21y").notNullable();
		table.integer("kyc").notNullable();
		table.text("kycDoc");
		table.integer("backedUp");
		table.integer("providedTill");
	});
	await knex.schema.createTable("restore_challenge", table => {
		table.string("id").primary();
		table.string("userId").nullable().references("id").inTable("user").onDelete("CASCADE").index();
		table.string("status").notNullable();
		table.integer("expiresAt").notNullable().index();
	});
}

async function down(knex) {
	await knex.schema.dropTableIfExists("restore_challenge");
	await knex.schema.dropTableIfExists("corepass_profile");
	await knex.schema.dropTableIfExists("passkey");
	await knex.schema.alterTable("session", table => table.dropColumn("corepassRestoreId"));
	await knex.schema.alterTable("user", table => table.dropColumns("isAnonymous", "isCorePass"));
}

module.exports = { up, down };
