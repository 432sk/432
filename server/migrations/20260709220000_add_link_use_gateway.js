async function up(knex) {
  const hasUseGateway = await knex.schema.hasColumn("links", "use_gateway");
  if (!hasUseGateway) {
    await knex.schema.alterTable("links", table => {
      table.boolean("use_gateway").notNullable().defaultTo(false);
    });
  }

  await knex("links")
    .where("target", "like", "https://payto.money/://%")
    .update({
      target: knex.raw("replace(target, 'https://payto.money/://', 'payto://')"),
      use_gateway: true
    });

  await knex("links")
    .where("target", "like", "https://ipf.sk/ipfs/%")
    .update({
      target: knex.raw("replace(target, 'https://ipf.sk/ipfs/', 'ipfs://')"),
      use_gateway: true
    });
}

async function down(knex) {
  const hasUseGateway = await knex.schema.hasColumn("links", "use_gateway");
  if (hasUseGateway) {
    await knex.schema.alterTable("links", table => {
      table.dropColumn("use_gateway");
    });
  }
}

module.exports = {
  up,
  down,
};
