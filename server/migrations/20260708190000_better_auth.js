async function up(knex) {
  const hasUsers = await knex.schema.hasTable("users");
  if (hasUsers) {
    await knex.schema.alterTable("users", table => {
      table.string("password").nullable().alter();
    });
  }

  const hasUser = await knex.schema.hasTable("user");
  if (!hasUser) {
    await knex.schema.createTable("user", table => {
      table.string("id").primary();
      table.string("name").notNullable();
      table.string("email").notNullable().unique();
      table.boolean("emailVerified").notNullable().defaultTo(false);
      table.string("image");
      table.dateTime("createdAt").notNullable();
      table.dateTime("updatedAt").notNullable();
    });
  }

  const hasSession = await knex.schema.hasTable("session");
  if (!hasSession) {
    await knex.schema.createTable("session", table => {
      table.string("id").primary();
      table.dateTime("expiresAt").notNullable();
      table.string("token").notNullable().unique();
      table.dateTime("createdAt").notNullable();
      table.dateTime("updatedAt").notNullable();
      table.string("ipAddress");
      table.string("userAgent");
      table.string("userId").notNullable().references("id").inTable("user").onDelete("CASCADE");
      table.index("userId");
    });
  }

  const hasAccount = await knex.schema.hasTable("account");
  if (!hasAccount) {
    await knex.schema.createTable("account", table => {
      table.string("id").primary();
      table.string("accountId").notNullable();
      table.string("providerId").notNullable();
      table.string("userId").notNullable().references("id").inTable("user").onDelete("CASCADE");
      table.text("accessToken");
      table.text("refreshToken");
      table.text("idToken");
      table.dateTime("accessTokenExpiresAt");
      table.dateTime("refreshTokenExpiresAt");
      table.string("scope");
      table.text("password");
      table.dateTime("createdAt").notNullable();
      table.dateTime("updatedAt").notNullable();
      table.index("userId");
    });
  }

  const hasVerification = await knex.schema.hasTable("verification");
  if (!hasVerification) {
    await knex.schema.createTable("verification", table => {
      table.string("id").primary();
      table.string("identifier").notNullable();
      table.text("value").notNullable();
      table.dateTime("expiresAt").notNullable();
      table.dateTime("createdAt").notNullable();
      table.dateTime("updatedAt").notNullable();
      table.index("identifier");
    });
  }
}

async function down(knex) {
  await knex.schema.dropTableIfExists("verification");
  await knex.schema.dropTableIfExists("account");
  await knex.schema.dropTableIfExists("session");
  await knex.schema.dropTableIfExists("user");
}

module.exports = {
  up,
  down
};
