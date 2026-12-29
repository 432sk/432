/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
async function up(knex) {
  await knex.transaction(async function(trx) {
    // Add pro membership fields
    const hasProStatus = await trx.schema.hasColumn("users", "pro_status");
    if (!hasProStatus) {
      await trx.schema.alterTable("users", table => {
        table
          .enu("pro_status", ["free", "pro", "pro_plus"])
          .notNullable()
          .defaultTo("free");
      });
    }

    const hasProExpiresAt = await trx.schema.hasColumn("users", "pro_expires_at");
    if (!hasProExpiresAt) {
      await trx.schema.alterTable("users", table => {
        table.timestamp("pro_expires_at").nullable();
      });
    }

    const hasProFeatures = await trx.schema.hasColumn("users", "pro_features");
    if (!hasProFeatures) {
      await trx.schema.alterTable("users", table => {
        table.json("pro_features").nullable();
      });
    }

    const hasStripeCustomerId = await trx.schema.hasColumn("users", "stripe_customer_id");
    if (!hasStripeCustomerId) {
      await trx.schema.alterTable("users", table => {
        table.string("stripe_customer_id").nullable();
      });
    }

    const hasStripeSubscriptionId = await trx.schema.hasColumn("users", "stripe_subscription_id");
    if (!hasStripeSubscriptionId) {
      await trx.schema.alterTable("users", table => {
        table.string("stripe_subscription_id").nullable();
      });
    }
  });
}

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
async function down(knex) {
  await knex.transaction(async function(trx) {
    await trx.schema.alterTable("users", table => {
      table.dropColumn("pro_status");
      table.dropColumn("pro_expires_at");
      table.dropColumn("pro_features");
      table.dropColumn("stripe_customer_id");
      table.dropColumn("stripe_subscription_id");
    });
  });
}

module.exports = {
  up,
  down,
} 
