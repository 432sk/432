async function up(knex) {
  const hasNormalTotal = await knex.schema.hasColumn("visits", "normal_total");
  const hasQrTotal = await knex.schema.hasColumn("visits", "qr_total");

  if (!hasNormalTotal || !hasQrTotal) {
    await knex.schema.alterTable("visits", table => {
      if (!hasNormalTotal) {
        table.integer("normal_total").notNullable().defaultTo(0);
      }
      if (!hasQrTotal) {
        table.integer("qr_total").notNullable().defaultTo(0);
      }
    });
  }

  if (!hasNormalTotal) {
    await knex("visits").update({
      normal_total: knex.raw("total")
    });
  }
}

async function down(knex) {
  const hasNormalTotal = await knex.schema.hasColumn("visits", "normal_total");
  const hasQrTotal = await knex.schema.hasColumn("visits", "qr_total");

  if (hasNormalTotal || hasQrTotal) {
    await knex.schema.alterTable("visits", table => {
      if (hasNormalTotal) {
        table.dropColumn("normal_total");
      }
      if (hasQrTotal) {
        table.dropColumn("qr_total");
      }
    });
  }
}

module.exports = {
  up,
  down,
};
