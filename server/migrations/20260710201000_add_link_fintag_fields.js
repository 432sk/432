async function up(knex) {
  const hasIcanXcb = await knex.schema.hasColumn("links", "fintag_ican_xcb");
  const hasDefiFee = await knex.schema.hasColumn("links", "fintag_defi_fee");

  if (!hasIcanXcb || !hasDefiFee) {
    await knex.schema.alterTable("links", table => {
      if (!hasIcanXcb) table.string("fintag_ican_xcb").nullable();
      if (!hasDefiFee) table.decimal("fintag_defi_fee", 5, 2).nullable();
    });
  }
}

async function down(knex) {
  const hasIcanXcb = await knex.schema.hasColumn("links", "fintag_ican_xcb");
  const hasDefiFee = await knex.schema.hasColumn("links", "fintag_defi_fee");

  if (hasIcanXcb || hasDefiFee) {
    await knex.schema.alterTable("links", table => {
      if (hasIcanXcb) table.dropColumn("fintag_ican_xcb");
      if (hasDefiFee) table.dropColumn("fintag_defi_fee");
    });
  }
}

module.exports = {
  up,
  down,
};
