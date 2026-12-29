const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");

test("player accepts WebTorrent's synchronous streamTo result and starts media playback", async () => {
	let start;
	let played = false;
	const classes = { toggle() {} };
	const status = { classList: classes };
	const button = {
		classList: classes, querySelector: () => ({}), setAttribute() {},
		addEventListener(event, handler) { start = handler; }
	};
	const nodes = {
		"magnet-player": { dataset: { magnet: "magnet:?xt=urn:btih:test" } },
		"magnet-play": button, "magnet-media": { replaceChildren() {} }, "magnet-status": status
	};
	class WebTorrent {
		static WEBRTC_SUPPORT = true;
		on() {}
		createServer() { return { close() {} }; }
		add(target, options, ready) {
			ready({ length: 1, downloaded: 1, files: [{
				name: "movie.mp4", length: 1,
				streamTo(media) { media.src = "/webtorrent/movie.mp4"; return media; }
			}] });
		}
	}
	const source = fs.readFileSync("static/scripts/magnet-player.js", "utf8").replace(/^import WebTorrent.*\n/, "");
	vm.runInNewContext(source, {
		WebTorrent, document: {
			getElementById: id => nodes[id],
			createElement: () => ({
				canPlayType: () => "probably", setAttribute() {}, addEventListener() {},
				play: async () => { played = true; }
			})
		},
		navigator: { serviceWorker: { register: async () => ({}), ready: Promise.resolve({}) } },
		window: { setInterval() {}, addEventListener() {} }, clearInterval() {}
	});
	await start();
	await new Promise(resolve => setImmediate(resolve));
	assert.equal(played, true);
	assert.doesNotMatch(status.textContent, /then is not a function/);
});
