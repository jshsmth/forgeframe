/** The time that a page gets after each step, for its events. */
const SHORT_ANIMATION_MS = 90;

/**
 * Runs inside the browser. Loads one page into an iframe, measures it with one
 * version, and records what came out and everything the page could notice.
 *
 * Every version sees the same page and the same steps. The `none` version never
 * measures, so its record shows the page as nobody had touched it.
 */
globalThis.runCase = async (code, page) => {
	const iframe = document.createElement("iframe");
	iframe.style.cssText = `position:absolute;left:0;top:0;border:0;width:${page.width}px;height:${page.height}px`;
	document.body.append(iframe);
	const win = iframe.contentWindow;
	const frame = () =>
		new Promise((resolve) => win.requestAnimationFrame(resolve));
	const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	const record = {};
	/** Waits for the animations that are meant to end, also on a slow machine. */
	const settle = async () => {
		await wait(SHORT_ANIMATION_MS);
		const isShort = ({ playState, effect }) =>
			playState === "running" && effect.getComputedTiming().endTime < 1000;
		for (let i = 0; i < 60 && win.document.getAnimations().some(isShort); i++)
			await frame();
		await frame();
		await frame();
	};
	try {
		win.document.open();
		win.document.write(page.html);
		win.document.close();
		const doc = win.document;
		win.eval(helpers);
		// The page can replace the value, but not this.
		const clock = win.Performance.prototype;
		win.eval(page.setup ?? "");
		if (doc.readyState !== "complete")
			await new Promise((resolve) => win.addEventListener("load", resolve));
		// Short animations are over before anything is measured, so that a slow
		// machine finds the page in the same state as a fast one.
		await settle();
		// The page's clock counts frames for the same reason.
		let frames = 0;
		const native = win.requestAnimationFrame.bind(win);
		const tick = () => {
			frames++;
			if (iframe.isConnected) native(tick);
		};
		native(tick);
		clock.now = () => frames * 16;

		// What the version itself leaves behind: listeners, observers, timers.
		const left = { listeners: 0, observers: 0, timers: 0 };
		let inside = false;
		const waiting = new Map();
		const life = new win.AbortController();
		const add = win.EventTarget.prototype.addEventListener;
		const addTracked = function (type, listener, options) {
			if (inside && options?.signal !== life.signal) left.listeners++;
			return add.call(this, type, listener, options);
		};
		win.EventTarget.prototype.addEventListener = addTracked;
		for (const name of [
			"MutationObserver",
			"ResizeObserver",
			"IntersectionObserver",
		]) {
			const Native = win[name];
			win[name] = class extends Native {
				constructor(...args) {
					super(...args);
					this.isOurs = inside;
					if (inside) left.observers++;
				}
				disconnect() {
					if (this.isOurs) left.observers--;
					this.isOurs = false;
					super.disconnect();
				}
			};
		}
		for (const name of [
			"setTimeout",
			"setInterval",
			"requestAnimationFrame",
			"queueMicrotask",
			"requestIdleCallback",
		]) {
			const native = win[name];
			if (!native) continue;
			win[name] = (callback, ...args) => {
				if (!inside) return native.call(win, callback, ...args);
				left.timers++;
				// Only one that still waits at the end stays behind. What the callback asks
				// for is the version's as well, so a loop is never done.
				let isDone = name === "setInterval";
				const done = () => {
					if (!isDone) left.timers--;
					isDone = true;
				};
				const id = native.call(
					win,
					(...values) => {
						done();
						return track(() => callback(...values));
					},
					...args,
				);
				waiting.set(`${name} ${id}`, done);
				return id;
			};
		}
		for (const [name, starter] of [
			["clearTimeout", "setTimeout"],
			["cancelAnimationFrame", "requestAnimationFrame"],
		]) {
			const native = win[name].bind(win);
			win[name] = (id) => {
				waiting.get(`${starter} ${id}`)?.();
				native(id);
			};
		}
		const version = win.eval(code);
		const track = (run) => {
			inside = true;
			try {
				return run();
			} finally {
				inside = false;
			}
		};

		// What the page hears, on the window, the document and in inner trees.
		const heard = {};
		let round = "0";
		const EVENTS =
			"scroll scrollend animationend transitionend animationstart animationcancel animationiteration transitionrun transitionstart transitioncancel focusin focusout resize contentvisibilityautostatechange load slotchange".split(
				" ",
			);
		const label = (node) => win.labelOf(node);
		const listen = (target, where) => {
			for (const type of EVENTS)
				add.call(
					target,
					type,
					(event) => {
						// An event from an inner tree reaches its outer tree as well.
						const from = event.composedPath()[0] ?? event.target;
						const key = `event ${round} ${type} ${label(from)} @${where} ${event.animationName ?? event.propertyName ?? ""}`;
						heard[key] = (heard[key] ?? 0) + 1;
					},
					true,
				);
		};
		// A script of the page that was there before ForgeFrame.
		listen(win, "early");
		const page_ = track(() => version.createPageKeeper(life.signal));
		listen(win, "window");
		win.everyTree((tree) => {
			if (tree !== doc) listen(tree, label(tree));
			if (tree.nodeType !== 9) return;
			for (const type of ["loading", "loadingdone", "loadingerror"])
				add.call(tree.fonts, type, () => {
					heard[`event ${round} fonts ${type} ${label(tree)}`] = 1;
				});
		});
		const changes = new win.MutationObserver((records) => {
			for (const { type, attributeName, target } of records) {
				const key = `mutation ${type} ${attributeName} ${label(target)}`;
				heard[key] = 1;
			}
		});
		win.__noteResize = 0;
		const sizes = new win.ResizeObserver((entries) => {
			for (const { target } of entries) {
				// How often depends on the frames that a short transition gets.
				heard[`resized ${round} ${label(target)}`] = 1;
			}
		});
		for (const element of win.everyElement()) sizes.observe(element);
		await frame();
		await frame();

		for (const [index, step] of (page.steps ?? [{}]).entries()) {
			round = String(index);
			if (step.resize) {
				iframe.style.width = `${step.resize}px`;
				await frame();
			}
			if (step.before) win.eval(step.before);
			if (step.settle) {
				await wait(step.settle);
				await frame();
			}
			if (step.change) win.eval(step.change);
			const target = page.target
				? page.target
						.split(" >>> ")
						.reduce(
							(tree, name) => (tree.shadowRoot ?? tree).querySelector(name),
							doc,
						)
				: doc.documentElement;
			win.seekAnimations(index);
			// The caller reads the height first, and skips an element without one.
			const height = target?.getBoundingClientRect().height ?? 0;
			const animations = new Set(doc.getAnimations());
			changes.observe(doc, {
				attributes: true,
				childList: true,
				characterData: true,
				subtree: true,
			});
			let measured = target ? "skipped" : "missing";
			if (height > 0)
				try {
					const size = track(() => version.measureNaturalSize(target, page_));
					measured = `${size.width} x ${size.height}`;
				} catch (error) {
					measured = `threw ${error}`;
				}
			for (const { type, attributeName, target } of changes.takeRecords())
				heard[`mutation ${type} ${attributeName} ${label(target)}`] = 1;
			changes.disconnect();
			record[`size ${index}`] = measured;
			win.snapshot(record, index, animations);
			await frame();
			await frame();
			// How an event is held back depends on what the page heard before.
			if (step.after) {
				win.eval(step.after);
				await frame();
				await frame();
			}
			await settle();
		}
		win.snapshot(record, "end", new Set(), true);
		record.fonts = [...doc.fonts]
			.map(({ family, status }) => `${family} ${status}`)
			.join();

		life.abort();
		round = "aborted";
		await win.scrollEverything();
		await frame();
		await frame();
		for (const [name, count] of Object.entries(left)) record[name] = count;
		Object.assign(record, heard);
	} catch (error) {
		record.crash = String(error?.stack ?? error);
	} finally {
		iframe.remove();
	}
	return record;
};

/** Evaluated in the iframe, so that it uses the same realm as the page. */
const helpers = `
function* trees(root) {
	yield root;
	for (const element of root.querySelectorAll("*")) {
		const inner = element.shadowRoot ?? element.contentDocument;
		if (inner) yield* trees(inner);
	}
}
const labels = new WeakMap();
let labelled = 0;
var labelOf = (node) => {
	if (node === window) return "window";
	if (node.nodeType === 9) return node === document ? "document" : "document in " + labelOf(node.defaultView.frameElement);
	if (node.nodeType === 11 && node.host) return "shadow of " + labelOf(node.host);
	if (!labels.has(node)) labels.set(node, (node.localName ?? node.nodeName) + (node.id ? "#" + node.id : "") + (node.id ? "" : "." + labelled++));
	return labels.get(node);
};
var everyTree = (visit) => { for (const tree of trees(document)) visit(tree); };
function* everyElement() { for (const tree of trees(document)) yield* tree.querySelectorAll("*"); }
// Labels follow the document order of the loaded page, so they agree.
for (const element of everyElement()) labelOf(element);

/** Puts every animation at a time that does not depend on the machine. */
var seekAnimations = (step) => {
	for (const animation of document.getAnimations()) {
		const { effect, playState } = animation;
		const { duration } = effect.getComputedTiming();
		// One that was paused on its way stopped wherever the clock was.
		const isMidway = playState === "running" || (playState === "paused" && animation.currentTime > 0);
		if (!isMidway || typeof duration !== "number" || duration < 1000) continue;
		const name = labelOf(effect.target) + (effect.pseudoElement ?? "") + (animation.animationName ?? animation.transitionProperty);
		const share = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt()) % 1000, 7);
		animation.currentTime = 1000 + 500 * step + share;
	}
};
var snapshot = (record, index, before, isEnd) => {
	// Where a moving element is follows from its animation, which is compared too.
	const moving = new Set(document.getAnimations().filter(({ playState }) => playState === "running").map(({ effect }) => effect.target));
	for (const element of everyElement()) {
		const name = labelOf(element);
		const { scrollLeft, scrollTop } = element;
		if (scrollLeft || scrollTop) record["scroll " + index + " " + name] = scrollLeft + "," + scrollTop;
		if (element.hasAttribute("style")) record["style " + index + " " + name] = element.getAttribute("style");
		const { x, y, width, height } = element.getBoundingClientRect();
		if (!isEnd) record["box " + index + " " + name] = [...(moving.has(element) ? ["moves", "moves"] : [x, y]), width, height].join();
	}
	record["focus " + index] = labelOf(document.activeElement ?? document);
	const selection = getSelection();
	record["selection " + index] = selection.anchorNode ? labelOf(selection.anchorNode) + selection.anchorOffset + "-" + selection.focusOffset : "";
	if (isEnd) return;
	for (const tree of trees(document)) {
		if (tree.nodeType !== 9) continue;
		for (const animation of tree.getAnimations()) {
			const { effect, currentTime, playState } = animation;
			const kind = animation.animationName ?? animation.transitionProperty ?? "script";
			const key = "animation " + index + " " + labelOf(effect.target) + (effect.pseudoElement ?? "") + " " + kind;
			const isMoving = playState === "running" && animation.playbackRate !== 0;
			// The clock of one that was put at its end goes on, also with the baseline.
			const isPast = playState === "finished" && currentTime > effect.getComputedTiming().endTime + 0.01;
			record[key] = isPast ? "finished, past its end" : (isMoving ? "moving " : playState + " ") + (currentTime === null ? null : Math.round(currentTime * 1000) / 1000);
			if (before.size && tree === document) record[key + " kept"] = before.has(animation) ? 1 : 0;
			// A short one is not put at a time of ours, so its look depends on the frame.
			// In hidden content WebKit even keeps the look of the last frame once it is over.
			const { duration, fill } = effect.getComputedTiming();
			const isOver = playState === "finished" && !/^(forwards|both)$/.test(fill);
			if ((isMoving || isOver) && duration < 1000) continue;
			const { opacity, translate } = getComputedStyle(effect.target, effect.pseudoElement);
			record[key + (isMoving ? " moving look" : " look")] = opacity + " " + translate;
		}
	}
};
/** Whether a listener that stayed behind still holds events back. */
var scrollEverything = async () => {
	const moved = [];
	for (const element of everyElement()) {
		if (!element.scrollTop && !element.scrollLeft) continue;
		moved.push(element);
		element.dispatchEvent(new Event("scroll"));
	}
	for (const type of ["animationend", "transitionend"]) document.body.dispatchEvent(new Event(type));
};
`;

/** How far numbers can be apart because the clock went on while a page was read. */
const toleranceOf = (key, value) =>
	key.startsWith("box") || key.endsWith("moving look")
		? 0.1
		: key.startsWith("animation") && String(value).startsWith("moving")
			? 45
			: 0;
/**
 * Firefox computes a size from two edges, so where the box is changes the last
 * digits. The whole pixels that are reported have to be the same.
 */
const isSameSize = (a, b) => {
	const [left, right] = [a, b].map((size) => size.split(" x ").map(Number));
	return left.every(
		(side, index) =>
			Math.abs(side - right[index]) < 0.001 &&
			Math.ceil(side) === Math.ceil(right[index]),
	);
};
const isSame = (key, a, b) => {
	if (a === b) return true;
	// A version that failed early has no size at all.
	if (key.startsWith("size") && a !== undefined && b !== undefined)
		return isSameSize(a, b);
	const tolerance = toleranceOf(key, a);
	if (!tolerance || a === undefined || b === undefined) return false;
	const [left, right] = [a, b].map((value) => value.split(/[ ,]|px/));
	return left.every(
		(part, index) =>
			part === right[index] ||
			Math.abs(Number(part) - Number(right[index])) <= tolerance,
	);
};

/**
 * Compares a version with the baseline, which ran twice: `base` and `control`.
 * A value that differs from both is still fine when it is the one of the
 * untouched page: then the version disturbs the page less. The measured size has
 * no such excuse.
 */
const compare = (version, { base, control, none }) => {
	const different = [];
	const calmer = [];
	const keys = new Set([base, control, version].flatMap(Object.keys));
	for (const key of keys) {
		const isCount = /^(event|mutation|resized) /.test(key);
		const read = (record) => record[key] ?? (isCount ? 0 : undefined);
		const [mine, first, second, untouched] = [version, base, control, none].map(
			read,
		);
		if (isSame(key, mine, first) || isSame(key, mine, second)) continue;
		const isCalmer =
			!key.startsWith("size") &&
			(isCount
				? Math.min(first, second, untouched) <= mine &&
					mine <= Math.max(first, second, untouched)
				: isSame(key, mine, untouched));
		(isCalmer ? calmer : different).push(
			`${key}: ${first} -> ${mine} (untouched: ${untouched})`,
		);
	}
	return { different, calmer };
};

/** Runs every page with every version, a few pages at a time. */
globalThis.runPages = async (versions, pages, width) => {
	const results = [];
	const work = async (queue, run) => {
		for (let page = queue.shift(); page; page = queue.shift()) {
			const names = Object.keys(versions);
			const records = await run(names.map((name) => [versions[name], page]));
			const byName = Object.fromEntries(
				names.map((name, index) => [name, records[index]]),
			);
			const { base, control, none, ...others } = byName;
			const references = { base, control, none };
			const result = { page, crash: base.crash, versions: {} };
			for (const [name, record] of Object.entries(others))
				result.versions[name] = compare(record, references);
			results.push(result);
		}
	};
	const together = (runs) => Promise.all(runs.map((run) => runCase(...run)));
	const inTurn = async (runs) => {
		const records = [];
		for (const run of runs) records.push(await runCase(...run));
		return records;
	};
	const crowd = pages.filter(({ setup }) => !setup?.includes("focus("));
	await Promise.all(Array.from({ length: width }, () => work(crowd, together)));
	// Only one frame of a tab has the focus, so these take turns.
	const alone = pages.filter(({ setup }) => setup?.includes("focus("));
	await work(alone, inTurn);
	return results;
};
