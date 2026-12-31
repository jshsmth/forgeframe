/**
 * What happens to a watched page: random but repeatable lists of steps, and how
 * one of them is played in the browser of `browser.mjs`.
 *
 * A scenario is plain data, so a failing one can be printed, cut down and kept.
 */
import { rng } from "../rng.mjs";
import { Browser, FakeElement, Settling } from "./browser.mjs";

const STILL = {
	width: 280,
	height: 120,
	wraps: false,
	followsHeight: 0,
	followsWidth: false,
	margin: 16,
	delay: 0,
	switchAt: 0,
	switchBy: 200,
	sticksOut: 0,
	overflowY: "visible",
	isEmpty: false,
	isHidden: false,
	isInBackground: false,
	isBroken: false,
	cardWidth: 200,
	cardHeight: 40,
	cardIsFixed: false,
	/** The followed element is as tall as the window, and a bit. */
	cardFills: false,
	/** It has an `aspect-ratio`, so without content its natural height is 0. */
	cardIsSquare: false,
	cardStyles: {},
};
const OBEDIENT = {
	answerMs: 2,
	applyMs: 1,
	fails: false,
	isDeaf: false,
	isSilent: false,
	maxWidth: 100_000,
	maxHeight: 100_000,
};

/** Tells the watcher of a change, in the way that a browser would. */
function announce(browser, how) {
	if (how === "text") browser.mutate();
	if (how === "attribute") {
		browser.changes = (browser.changes ?? 0) + 1;
		browser.body.setAttribute("data-count", `${browser.changes}`);
	}
	// A page draws a change that is in view, and may leave out one that is not.
	browser.invalidate(how !== "below" && how !== "unseen");
	if (how === "below") browser.mutate();
}

const ACTIONS = {
	page(browser, patch, how) {
		Object.assign(browser.page, patch);
		announce(browser, how);
	},
	grow(browser, side, by, how) {
		browser.page[side] = Math.max(1, browser.page[side] + by);
		announce(browser, how);
	},
	/** The iframe is hidden after a while, and shown again at another size. */
	blink(browser, delay, time, size) {
		browser.at(delay, () => ACTIONS.page(browser, { isHidden: true }, "seen"));
		browser.at(delay + time, () => {
			ACTIONS.page(browser, { isHidden: false }, "text");
			browser.resizeFrame(size);
		});
	},
	sameAttribute(browser) {
		browser.body.setAttribute("lang", "en");
	},
	consumer(browser, patch) {
		Object.assign(browser.consumer, patch);
	},
	resize(browser, size) {
		browser.resizeFrame(size);
	},
	card(browser, change, patch) {
		if (change !== "keep") {
			if (browser.card) browser.card.parent = null;
			browser.card = null;
		}
		if (change === "add") {
			browser.cards = (browser.cards ?? 0) + 1;
			browser.card = new FakeElement(browser, `card${browser.cards}`);
			browser.card.parent = browser.body;
		}
		Object.assign(browser.page, patch);
		announce(browser, "text");
	},
	/** The element stays where it is, but the selector no longer finds it. */
	renameCard(browser, isRenamed) {
		browser.card.isRenamed = isRenamed;
		announce(browser, "attribute");
	},
	rootClass(browser, name) {
		browser.root.setAttribute("class", name);
	},
	/** The page puts another `html` element in the place of the first one. */
	replaceRoot(browser) {
		browser.root.isDetached = true;
		browser.document.documentElement = new FakeElement(browser, "new html");
		browser.document.documentElement.parent = browser.document;
		announce(browser, "seen");
	},
	fonts(browser, delay, patch, hasEvent) {
		const ready = new Settling(browser);
		browser.fonts.ready = ready;
		if (hasEvent) browser.fonts.dispatch({ type: "loading" });
		browser.at(delay, () => {
			Object.assign(browser.page, patch);
			browser.invalidate(false);
			ready.settle(false);
		});
	},
	event(browser, type, patch) {
		Object.assign(browser.page, patch);
		browser.invalidate(false);
		browser.body.dispatch({ type, elapsedTime: 0.3, animationName: "runs" });
	},
	repeat(browser, times, every, ...action) {
		perform(browser, action);
		if (times > 1)
			browser.at(every, () =>
				ACTIONS.repeat(browser, times - 1, every, ...action),
			);
	},
	/** A long task: the clock goes on, and everything that was due comes late. */
	stall(browser, time) {
		browser.now += time;
	},
	/**
	 * A followed custom element hears of the styles that a measurement writes, and
	 * stops the watcher from there.
	 */
	stopInMeasurement(browser) {
		browser.onMeasure = () => ACTIONS.stop(browser);
	},
	stop(browser) {
		browser.stop?.();
		browser.logLeftovers();
	},
};
function perform(browser, [name, ...args]) {
	ACTIONS[name](browser, ...args);
}

/**
 * Plays a scenario.
 *
 * @param install - Puts these globals in place and returns `watchContentSize`
 * @returns The trace, how often the size of the window was read, and what the
 * watcher left behind at the end
 */
export function play(scenario, install) {
	const browser = new Browser({
		...scenario.settings,
		frame: scenario.frame,
		page: { ...STILL, ...scenario.page },
		consumer: { ...OBEDIENT, ...scenario.consumer },
	});
	if (scenario.hasCard) ACTIONS.card(browser, "add", {});
	if (scenario.lateFonts) ACTIONS.fonts(browser, ...scenario.lateFonts, false);
	browser.onReport = (count) => {
		const action = scenario.onReport?.[count];
		if (action) perform(browser, action);
	};
	browser.runMicrotasks();
	const watchContentSize = install(browser.globals());
	browser.call(() => {
		browser.stop = watchContentSize(scenario.options, (size) =>
			browser.report(size),
		);
	});
	let at = browser.now;
	for (const [gap, ...action] of scenario.steps) {
		at += gap;
		browser.run(at);
		browser.call(() => perform(browser, action));
	}
	// Whatever still arrives after the end must not wake the watcher up again.
	browser.run(Math.max(at, browser.now) + 1500);
	browser.logLeftovers();
	return {
		trace: browser.trace,
		reads: browser.reads,
		leftovers: browser.leftovers(),
	};
}

const FOLLOWED = [
	{ height: true },
	{ width: true },
	{ height: true, width: true },
];
const ANNOUNCED = ["text", "text", "attribute", "below", "seen", "unseen"];

/** Pages that behave in one way, so that a random list of steps gets somewhere. */
const PAGES = {
	still: () => ({}),
	loop: (r) => ({
		followsHeight: r.pick([1, 1, 1, 0.5]),
		margin: r.pick([1, 16, 16, 40.5]),
		delay: r.pick([0, 0, 0, 5, 40, 120]),
	}),
	wideLoop: (r) => ({
		followsWidth: true,
		margin: r.pick([1, 16]),
		wraps: r.chance(0.5),
	}),
	switching: (r) => ({
		switchAt: r.pick([300, 450]),
		width: r.pick([200, 300]),
		switchBy: r.pick([200, 260]),
		wraps: r.chance(0.3),
	}),
	tall: (r) => ({
		height: r.pick([700, 1200]),
		wraps: r.chance(0.5),
		width: r.pick([280, 500]),
	}),
};

function randomGap(r) {
	return r.pick([
		() => r.int(6),
		() => r.int(40),
		() => 60 + r.int(90),
		() => 180 + r.int(120),
		() => 400 + r.int(220),
		() => 900 + r.int(300),
	])();
}

function randomSize(r) {
	const size = {};
	if (r.chance(0.7)) size.height = r.pick([0, 60, 90.4, 120, 200, 700]);
	if (r.chance(0.5)) size.width = r.pick([0, 200, 280, 280.4, 300, 460, 900]);
	return size;
}

function randomConsumer(r) {
	return {
		answerMs: r.pick([0, 2, 2, 20, 120, 300, 700]),
		applyMs: r.pick([0, 1, 1, 10, 30, 150, 400, 900]),
		fails: r.chance(0.12),
		isDeaf: r.chance(0.1),
		isSilent: r.chance(0.08),
		...(r.chance(0.3) && { maxWidth: r.pick([250, 400, 460]) }),
		...(r.chance(0.3) && { maxHeight: r.pick([100, 150, 500]) }),
		// Answers that overtake each other, and fail now and then.
		...(r.chance(0.2) && {
			answers: Array.from({ length: 5 }, () => ({
				answerMs: r.int(1300),
				fails: r.chance(0.2),
			})),
		}),
	};
}

const STEPS = {
	size: (r) => ["page", randomSize(r), r.pick(ANNOUNCED)],
	grow: (r) => [
		"grow",
		r.pick(["height", "height", "width"]),
		r.pick([1, 5, 40, -30, 0.4]),
		r.pick(ANNOUNCED),
	],
	growOn: (r) => [
		"repeat",
		5 + r.int(50),
		r.pick([7, 16, 16, 50, 90]),
		"grow",
		r.pick(["height", "height", "width"]),
		r.pick([1, 3, 5, -2]),
		r.pick(ANNOUNCED),
	],
	// Keeps the watcher busy without a new size, which slows it down.
	busy: (r) => [
		"repeat",
		20 + r.int(120),
		r.pick([5, 16, 16, 16, 40]),
		"page",
		{},
		"text",
	],
	sameAttribute: (r) => ["repeat", 1 + r.int(40), 16, "sameAttribute"],
	hide: () => ["page", { isHidden: true }, "seen"],
	show: () => ["page", { isHidden: false }, "seen"],
	empty: () => ["page", { isEmpty: true }, "text"],
	fill: () => ["page", { isEmpty: false }, "text"],
	background: () => ["page", { isInBackground: true }, "unseen"],
	foreground: () => ["page", { isInBackground: false }, "seen"],
	consumer: (r) => ["consumer", randomConsumer(r)],
	obey: () => ["consumer", OBEDIENT],
	resize: (r) => [
		"resize",
		{
			...(r.chance(0.7) && { width: r.pick([200, 300, 400, 460, 800]) }),
			...(r.chance(0.7) && { height: r.pick([50, 100, 120, 300, 800]) }),
		},
	],
	addCard: (r) => ["card", "add", cardSize(r)],
	removeCard: () => ["card", "remove", {}],
	changeCard: (r) => ["card", "keep", cardSize(r)],
	rootClass: (r) => ["rootClass", r.pick(["on", "off"])],
	fonts: (r) => ["fonts", r.int(400), randomSize(r), r.chance(0.8)],
	event: (r) => [
		"event",
		r.pick(["load", "transitionend", "animationend"]),
		randomSize(r),
	],
	kind: (r) => ["page", { ...STILL, ...pickPage(r) }, "text"],
	bars: (r) => [
		"page",
		{
			sticksOut: r.pick([0, 0, 3, 40]),
			overflowY: r.pick(["visible", "visible", "scroll"]),
		},
		"text",
	],
	stall: (r) => ["stall", r.pick([20, 90, 260, 600])],
	// Gone when a doubted size is due, and back in another iframe soon after.
	hideInTest: (r) => [
		"blink",
		120 + r.int(260),
		30 + r.int(200),
		randomFrame(r),
	],
	replaceRoot: () => ["replaceRoot"],
	broken: () => ["page", { isBroken: true }, "text"],
	mended: () => ["page", { isBroken: false }, "text"],
};
const randomFrame = (r) => ({
	height: r.pick([50, 90, 300, 640]),
	...(r.chance(0.4) && { width: r.pick([200, 300, 460]) }),
});
const cardSize = (r) => ({
	...(r.chance(0.7) && { cardHeight: r.pick([0, 40, 40.5, 90]) }),
	...(r.chance(0.7) && { cardWidth: r.pick([0, 100.2, 200, 350]) }),
	cardIsFixed: r.chance(0.3),
	cardFills: r.chance(0.15),
	cardIsSquare: r.chance(0.15),
});
const pickPage = (r) => PAGES[r.pick(Object.keys(PAGES))](r);

/** What tends to happen together. The last step undoes what would end the test. */
const STORIES = [
	["size", "grow", "size", "resize", "bars", "event", "fonts", "stall"],
	["growOn", "growOn", "size", "consumer", "obey"],
	["busy", "busy", "grow", "size", "sameAttribute", "event", "fonts"],
	["hide", "show", "show", "growOn", "size", "stall", "consumer"],
	["empty", "fill", "fill", "growOn", "size", "resize"],
	["background", "foreground", "foreground", "grow", "size", "hide", "show"],
	["consumer", "obey", "size", "grow", "resize"],
	["addCard", "removeCard", "changeCard", "rootClass", "busy", "consumer"],
	["kind", "kind", "size", "grow", "bars", "consumer", "obey"],
	["broken", "mended", "mended", "size", "grow"],
	["rootClass", "rootClass", "grow", "size", "resize"],
	["replaceRoot", "grow", "size", "resize", "event", "busy"],
	["hideInTest", "hideInTest", "addCard", "consumer", "size", "background"],
];

const between = (r, from, to) => from + r.int(to - from);

/** Stories in which the time between the steps decides what they meet. */
const TIMED = {
	// The tab draws nothing, but its timers run, so a report can follow another.
	background: (r) => {
		const hide = () => ["page", { isHidden: true }, "unseen"];
		return {
			options: { height: true, width: true },
			page: PAGES[r.pick(["loop", "wideLoop"])](r),
			consumer: { answerMs: r.pick([100, 150, 200]) },
			steps: [
				[between(r, 60, 180), "page", { isInBackground: true }, "unseen"],
				[r.int(300), ...hide()],
				[r.int(200), "page", { isHidden: false }, "unseen"],
				[between(r, 100, 1900), ...hide()],
				[between(r, 100, 500), ...STEPS.show()],
				[r.int(300), ...STEPS.foreground()],
			],
		};
	},
	// Something happens while a doubted size waits, or in one of its tests.
	doubt: (r) => ({
		page: PAGES[r.pick(["loop", "loop", "wideLoop", "switching"])](r),
		steps: Array.from({ length: 1 + r.int(4) }, () => [
			between(r, 40, 300),
			...STEPS[
				r.pick([
					"hideInTest",
					"hideInTest",
					"empty",
					"fill",
					"addCard",
					"consumer",
					"obey",
					"size",
					"kind",
					"resize",
					"background",
					"foreground",
				])
			](r),
		]),
	}),
	// Changes come faster than frames, with a new size among them.
	busy: (r) => ({
		options: { ...r.pick(FOLLOWED), width: true },
		frameMs: r.pick([7, 7, 16]),
		steps: Array.from({ length: 3 + r.int(6) }, () => [
			r.int(400),
			...(r.chance(0.6)
				? ["repeat", 30 + r.int(90), r.pick([3, 5, 7]), "page", {}, "text"]
				: STEPS.grow(r)),
		]),
	}),
	// The consumer resizes the iframe around the end of a test.
	slow: (r) => ({
		page: PAGES[r.pick(["loop", "wideLoop"])](r),
		frameMs: r.pick([7, 7, 16]),
		steps: [
			[between(r, 30, 200), "consumer", { applyMs: between(r, 380, 1100) }],
			[r.int(3000), ...STEPS[r.pick(["obey", "size", "hide", "addCard"])](r)],
		],
	}),
	// The followed element is the page itself, for as long as it has a class.
	page: (r) => ({
		options: { ...r.pick(FOLLOWED), element: "html.on" },
		steps: Array.from({ length: 4 + r.int(5) }, () => [
			r.int(300),
			...STEPS[r.pick(["rootClass", "grow", "size", "resize"])](r),
		]),
	}),
};

export function createScenario(seed) {
	const r = rng(seed);
	const scenario = createMixture(seed, r);
	if (r.chance(0.1)) {
		const step = r.pick(["hide", "empty", "addCard", "removeCard", "consumer"]);
		scenario.onReport = { [1 + r.int(8)]: STEPS[step](r) };
	}
	if (!r.chance(0.3)) return scenario;
	const { frameMs, ...story } = TIMED[r.pick(Object.keys(TIMED))](r);
	return {
		...scenario,
		...story,
		settings: { ...scenario.settings, ...(frameMs && { frameMs }) },
		steps: [...story.steps, [between(r, 0, 2500), "stop"]],
	};
}

function createMixture(seed, r) {
	const element = r.pick([
		undefined,
		undefined,
		"#card",
		"#card",
		"html",
		"html.on",
	]);
	const scenario = {
		seed,
		options: {
			...r.pick(FOLLOWED),
			...(element !== undefined && { element }),
		},
		settings: {
			startedAt: r.pick([0, 130, 2000, 5000]),
			frameMs: r.pick([16, 16, 16, 7, 33]),
			framesFirst: r.chance(0.5),
			isLazy: r.chance(0.3),
			overlayBars: r.chance(0.3),
			hasFonts: r.chance(0.9),
			pixelRatio: r.pick([1, 1, 2, 1.25]),
			compatMode: r.chance(0.95) ? "CSS1Compat" : "BackCompat",
		},
		frame: {
			width: r.pick([300, 400, 460]),
			height: r.pick([0, 50, 150, 150]),
		},
		page: { ...pickPage(r), isHidden: r.chance(0.15), isEmpty: r.chance(0.08) },
		consumer: r.chance(0.5) ? {} : randomConsumer(r),
		hasCard: r.chance(0.6),
		...(r.chance(0.2) && { lateFonts: [r.int(300), randomSize(r)] }),
		steps: [],
	};
	const names = [...r.pick(STORIES), ...(r.chance(0.6) ? r.pick(STORIES) : [])];
	const count = 2 + r.int(14);
	for (let step = 0; step < count; step++)
		scenario.steps.push([randomGap(r), ...STEPS[r.pick(names)](r)]);
	// Sometimes long enough for the warning about an element that never comes.
	if (r.chance(0.08))
		scenario.steps.push([10_100, "grow", "height", 7, "text"]);
	scenario.steps.push([randomGap(r), "stop"]);
	return scenario;
}
