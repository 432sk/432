function getCurrentPeriodStart(proExpiresAt) {
  const date = new Date(proExpiresAt);
  date.setUTCDate(date.getUTCDate() - 30);
  return date;
}

async function up(knex) {
  const hasProStartedAt = await knex.schema.hasColumn("users", "pro_started_at");
  if (!hasProStartedAt) {
    await knex.schema.alterTable("users", table => {
      table.timestamp("pro_started_at").nullable();
    });
  }

  const users = await knex("users")
    .select("id", "pro_expires_at")
    .whereNot("pro_status", "free")
    .whereNotNull("pro_expires_at")
    .whereNull("pro_started_at");

  for (const user of users) {
    await knex("users")
      .where({ id: user.id })
      .update({ pro_started_at: getCurrentPeriodStart(user.pro_expires_at) });
  }
}

async function down(knex) {
  const hasProStartedAt = await knex.schema.hasColumn("users", "pro_started_at");
  if (hasProStartedAt) {
    await knex.schema.alterTable("users", table => {
      table.dropColumn("pro_started_at");
    });
  }
}

module.exports = {
  up,
  down,
};
