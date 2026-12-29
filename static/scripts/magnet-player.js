import WebTorrent from "/webtorrent.min.js";

(function() {
	const root = document.getElementById("magnet-player");
	const playButton = document.getElementById("magnet-play");
	const mediaContainer = document.getElementById("magnet-media");
	const status = document.getElementById("magnet-status");
	if (!root || !playButton || !mediaContainer || !status) return;

	const mediaTypes = {
		mp4: ["video", "video/mp4"],
		m4v: ["video", "video/mp4"],
		webm: ["video", "video/webm"],
		ogv: ["video", "video/ogg"],
		ogg: ["audio", "audio/ogg"],
		oga: ["audio", "audio/ogg"],
		mp3: ["audio", "audio/mpeg"],
		m4a: ["audio", "audio/mp4"],
		aac: ["audio", "audio/aac"],
		wav: ["audio", "audio/wav"],
		flac: ["audio", "audio/flac"],
		opus: ["audio", "audio/ogg; codecs=opus"]
	};

	let client;
	let server;
	let state = "idle";
	let runId = 0;
	let progressTimer;
	let loadingTorrent;
	let loadingStartedAt;
	let lastProgressAt;
	let lastDownloaded = 0;
	const METADATA_TIMEOUT = 45000;
	const STALL_TIMEOUT = 60000;

	function setStatus(message, isError) {
		status.textContent = message;
		status.classList.toggle("error", !!isError);
	}

	function extension(file) {
		return file.name.split(".").pop().toLowerCase();
	}

	function supportedFile(file) {
		const details = mediaTypes[extension(file)];
		if (!details) return false;
		const probe = document.createElement(details[0]);
		return probe.canPlayType(details[1]) !== "";
	}

	function formatBytes(bytes) {
		if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
		const megabytes = bytes / 1000000;
		if (megabytes < 0.1) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
		return `${megabytes < 10 ? megabytes.toFixed(1) : Math.round(megabytes)} MB`;
	}

	function updateProgress() {
		if (state !== "loading") return;
		if (!loadingTorrent?.length) {
			if (Date.now() - loadingStartedAt >= METADATA_TIMEOUT) {
				failLoading("Unable to find torrent metadata. No compatible peers may be available.");
				return;
			}
			setStatus("Finding peers and loading media information…");
			return;
		}
		if (loadingTorrent.downloaded > lastDownloaded) {
			lastDownloaded = loadingTorrent.downloaded;
			lastProgressAt = Date.now();
		} else if (Date.now() - lastProgressAt >= STALL_TIMEOUT) {
			failLoading("The download stopped making progress. Check your connection or try again later.");
			return;
		}
		const downloaded = formatBytes(Math.min(loadingTorrent.downloaded, loadingTorrent.length));
		const total = formatBytes(loadingTorrent.length);
		setStatus(`${downloaded} of ${total}`);
	}

	function stopProgress() {
		clearInterval(progressTimer);
		progressTimer = undefined;
		loadingTorrent = undefined;
	}

	function setButton(mode) {
		const symbol = playButton.querySelector(".magnet-play-symbol");
		const label = playButton.querySelector(".magnet-play-label");
		playButton.hidden = mode === "hidden";
		playButton.classList.toggle("loading", mode === "loading");
		if (mode === "loading") {
			symbol.textContent = "×";
			label.textContent = "Cancel loading";
			playButton.setAttribute("aria-label", "Cancel loading torrent media");
		} else if (mode !== "hidden") {
			symbol.textContent = "▶";
			label.textContent = mode === "retry" ? "Retry" : "Play";
			playButton.setAttribute("aria-label", `${label.textContent} torrent media`);
		}
	}

	function resetMedia() {
		const video = document.createElement("video");
		video.controls = true;
		video.playsInline = true;
		video.preload = "none";
		video.setAttribute("aria-label", "Magnet media player");
		mediaContainer.replaceChildren(video);
	}

	function destroyClient() {
		stopProgress();
		try {
			if (server) server.close();
		} catch {}
		server = undefined;
		if (client) {
			try { client.destroy(); } catch {}
		}
		client = undefined;
	}

	function cancelLoading() {
		if (state !== "loading") return;
		runId += 1;
		destroyClient();
		resetMedia();
		state = "idle";
		setButton("play");
		setStatus("Loading cancelled. Press Play to try again.");
	}

	function failLoading(message) {
		if (state !== "loading") return;
		runId += 1;
		destroyClient();
		resetMedia();
		state = "idle";
		setButton("retry");
		setStatus(message, true);
	}

	async function registerServer() {
		if (!("serviceWorker" in navigator)) {
			throw new Error("This browser does not support the streaming service worker.");
		}
		const registration = await navigator.serviceWorker.register("/webtorrent-sw.min.js", { scope: "/" });
		await navigator.serviceWorker.ready;
		server = client.createServer({ controller: registration });
	}

	async function start() {
		if (state === "loading") return cancelLoading();
		if (state !== "idle") return;
		state = "loading";
		const currentRun = ++runId;
		loadingTorrent = undefined;
		loadingStartedAt = Date.now();
		lastProgressAt = loadingStartedAt;
		lastDownloaded = 0;
		setButton("loading");
		updateProgress();
		progressTimer = window.setInterval(updateProgress, 500);

		try {
			if (!WebTorrent.WEBRTC_SUPPORT) {
				throw new Error("WebTorrent playback is not supported by this browser.");
			}

			client = new WebTorrent();
			client.on("error", error => {
				if (currentRun !== runId) return;
				stopProgress();
				state = "idle";
				setButton("retry");
				setStatus(error.message || "Unable to start the player.", true);
			});
			await registerServer();
			if (currentRun !== runId) return;
			updateProgress();

			client.add(root.dataset.magnet, { destroyStoreOnDestroy: true }, torrent => {
				if (currentRun !== runId) return;
				loadingTorrent = torrent;
				lastDownloaded = torrent.downloaded;
				lastProgressAt = Date.now();
				const file = torrent.files.filter(supportedFile).sort((a, b) => b.length - a.length)[0];
				if (!file) {
					failLoading("This torrent does not contain media supported by your browser.");
					return;
				}

				const [tagName] = mediaTypes[extension(file)];
				updateProgress();
				const media = document.createElement(tagName);
				media.controls = true;
				media.autoplay = true;
				media.playsInline = true;
				media.setAttribute("aria-label", file.name);
				mediaContainer.replaceChildren(media);
				media.addEventListener("playing", () => {
					if (currentRun !== runId) return;
					stopProgress();
					state = "playing";
					setButton("hidden");
					setStatus(file.name);
				}, { once: true });
				Promise.resolve(file.streamTo(media)).then(() => {
					if (currentRun !== runId) return;
					return media.play().catch(() => {
						stopProgress();
						state = "ready";
						setButton("hidden");
						setStatus(`${file.name} is ready. Press Play in the media controls.`);
					});
				}).catch(error => {
					if (currentRun !== runId) return;
					stopProgress();
					state = "idle";
					setButton("retry");
					setStatus(error.message || "The media could not be played.", true);
				});
			});
		} catch (error) {
			if (currentRun !== runId) return;
			destroyClient();
			setStatus(error.message || "Unable to start the player.", true);
			state = "idle";
			setButton("retry");
		}
	}

	playButton.addEventListener("click", start, { once: false });
	window.addEventListener("pagehide", () => {
		runId += 1;
		destroyClient();
	}, { once: true });
})();
