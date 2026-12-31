/** Runs inside the browser: loads a workload, then times one version at a time. */
globalThis.startTiming = async (versions, workload) => {
	document.body.replaceChildren();
	const iframe = document.createElement("iframe");
	iframe.style.cssText = "border:0;width:700px;height:600px";
	document.body.append(iframe);
	const win = iframe.contentWindow;
	const doc = win.document;
	doc.open();
	doc.write(workload.html);
	doc.close();
	win.eval(workload.setup);
	const target =
		workload.target === "root"
			? doc.documentElement
			: doc.querySelector("#card");
	const note = doc.querySelector("#note");
	const runners = {};
	for (const [name, code] of Object.entries(versions)) {
		const version = win.eval(code);
		runners[name] = {
			version,
			page: version.createPageKeeper(new win.AbortController().signal),
		};
	}
	const { version, page } = runners.base;
	const natural = version.measureNaturalSize(target, page);
	iframe.style.width = `${Math.ceil(natural.width)}px`;
	let changes = 0;
	/** One text changes, one measurement, and the page is laid out as it was. */
	globalThis.measureOnce = (name) => {
		const { version, page } = runners[name];
		note.textContent = `x${++changes % 10}`;
		const start = win.performance.now();
		version.measureNaturalSize(target, page);
		target.getBoundingClientRect();
		return win.performance.now() - start;
	};
	// The least that any version has to do to a page that is not fixed: lay it
	// out at the natural width, and back.
	globalThis.measureFloor = () => {
		note.textContent = `x${++changes % 10}`;
		const start = win.performance.now();
		target.style.setProperty("width", "max-content", "important");
		target.getBoundingClientRect();
		target.style.removeProperty("width");
		target.getBoundingClientRect();
		return win.performance.now() - start;
	};
	await new Promise((resolve) => win.requestAnimationFrame(resolve));
	await new Promise((resolve) => setTimeout(resolve, 50));
};

/** Medians in milliseconds, with the versions taking turns. */
globalThis.timeAll = async (names, budget) => {
	const times = Object.fromEntries(names.map((name) => [name, []]));
	const end = performance.now() + budget;
	for (let round = -2; round < 9 || performance.now() < end; round++) {
		await new Promise((resolve) => requestAnimationFrame(resolve));
		// A fast version repeats within a round, because clocks are coarse.
		for (let turn = 0; turn < names.length; turn++) {
			const name = names[(turn + round + 2) % names.length];
			const run = () => (name === "floor" ? measureFloor() : measureOnce(name));
			let total = 0;
			let runs = 0;
			do {
				total += run();
				runs++;
			} while (total < 1 && runs < 20);
			if (round >= 0) times[name].push(total / runs);
		}
	}
	return Object.fromEntries(
		Object.entries(times).map(([name, values]) => [
			name,
			values.sort((a, b) => a - b)[values.length >> 1],
		]),
	);
};
