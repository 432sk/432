const query = require("./queries");
const env = require("./env");
const mail = require("./mail");

// Delete anonymous links after 30 days and expired free-account links every 30 seconds.
setInterval(function () {
  query.link.batchRemoveExpiredNonPro(new Date()).catch();
}, 30_000);

setInterval(() => {
	query.checkout.removeAbandoned().catch(error => console.error("CorePort cleanup failed", error.message));
}, 60 * 60 * 1_000);

function deactivateExpiredProUsers() {
  query.user.deactivateExpiredPro(new Date()).catch(error => console.error("Pro expiry cleanup failed:", error));
}

async function sendProExpirationNotices() {
	if (!env.CLOUDFLARE_EMAIL_ENABLED) return;
	try {
		const users = await query.user.findProExpirationNotices(new Date(), env.PRO_EXPIRATION_NOTICE_DAYS);
		for (const user of users) {
			if (!user.email || user.email.endsWith("@corepass.example")) continue;
			try {
				await mail.sendProExpirationEmail(user);
				await query.user.markProExpirationNotified(user.id, user.pro_expires_at);
			} catch (error) {
				console.error(`Pro expiration email failed for user ${user.id}:`, error.message);
			}
		}
	} catch (error) {
		console.error("Pro expiration notification job failed:", error.message);
	}
}

async function sendProGraceNotices() {
	if (!env.CLOUDFLARE_EMAIL_ENABLED) return;
	try {
		for (const user of await query.user.findProGraceNotices()) {
			if (!user.email || user.email.endsWith("@corepass.example")) continue;
			try {
				await (user.pro_grace_payment_pending ? mail.sendProGracePaymentEmail(user) : mail.sendProGraceEmail(user));
				await query.user.markProGraceNotified(user);
			} catch (error) {
				console.error(`Pro grace email failed for user ${user.id}:`, error.message);
			}
		}
	} catch (error) {
		console.error("Pro grace notification job failed:", error.message);
	}
}

deactivateExpiredProUsers();
sendProExpirationNotices();
sendProGraceNotices();
setInterval(deactivateExpiredProUsers, 60 * 60 * 1_000);
setInterval(sendProExpirationNotices, 60 * 60 * 1_000);

setInterval(sendProGraceNotices, 60 * 60 * 1_000);

module.exports = { sendProExpirationNotices, sendProGraceNotices };
