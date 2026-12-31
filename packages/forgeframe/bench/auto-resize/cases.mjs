import { createScenario } from "./scenarios.mjs";

const SETTINGS = {
	startedAt: 2000,
	frameMs: 16,
	framesFirst: false,
	isLazy: false,
	overlayBars: true,
	hasFonts: false,
	pixelRatio: 1,
	compatMode: "CSS1Compat",
};
const BOTH = { height: true, width: true };
const LOOP = { followsHeight: 1, margin: 16 };
const WIDE_LOOP = { followsWidth: true, margin: 1, wraps: true };

const named = (name, { settings, ...rest }) => ({
	name,
	options: { height: true },
	frame: { width: 300, height: 100 },
	page: {},
	consumer: {},
	...rest,
	settings: { ...SETTINGS, ...settings },
});

const show = (patch, how = "seen") => ["page", patch, how];
const busy = (times, every) => ["repeat", times, every, "page", {}, "text"];

/**
 * Situations that a random list of steps seldom reaches. Most were cut down from
 * the one random scenario that caught a planted bug.
 */
export const NAMED = [
	named("a page that is hidden during two tests in a tab that draws nothing", {
		options: BOTH,
		page: LOOP,
		consumer: { answerMs: 100 },
		steps: [
			[78, ...show({ isInBackground: true }, "unseen")],
			[187, ...show({ isHidden: true }, "unseen")],
			[60, ...show({ isHidden: false }, "unseen")],
			[1233, ...show({ isHidden: true }, "unseen")],
			[351, ...show({ isHidden: false, isInBackground: false })],
			[300, "stop"],
		],
	}),
	named("a watcher that stops while two looks at a hidden page wait", {
		options: BOTH,
		page: LOOP,
		consumer: { answerMs: 100 },
		steps: [
			[78, ...show({ isInBackground: true }, "unseen")],
			[187, ...show({ isHidden: true }, "unseen")],
			[60, ...show({ isHidden: false }, "unseen")],
			[1233, ...show({ isHidden: true }, "unseen")],
			[340, "stop"],
			[11, ...show({ isHidden: false, isInBackground: false })],
		],
	}),
	named("a page that stops being the followed element, and changes meanwhile", {
		options: { width: true, element: "html.on" },
		steps: [
			[900, "rootClass", "on"],
			[40, "rootClass", "off"],
			[900, "grow", "height", 40, "text"],
			[14, "rootClass", "on"],
			[100, "stop"],
		],
	}),
	named("a report that is answered after a later one", {
		options: { width: true },
		settings: { overlayBars: false },
		frame: { width: 300, height: 0 },
		consumer: { answerMs: 700 },
		steps: [
			[92, "consumer", { answerMs: 300, applyMs: 400, maxWidth: 400 }],
			[239, "resize", { width: 400, height: 300 }],
			[2300, "stop"],
		],
	}),
	named("two slowdowns within half a second", {
		options: { width: true },
		settings: { startedAt: 130, frameMs: 7, hasFonts: true },
		frame: { width: 300, height: 50 },
		steps: [
			[229, "fonts", 321, { width: 900 }, true],
			[4, ...busy(70, 16)],
			[3, "grow", "width", 1, "text"],
			[15, "page", { width: 280, followsHeight: 1, margin: 40.5 }, "text"],
			[1331, "event", "load", { width: 280 }],
			[6, ...busy(40, 5)],
			[680, "stop"],
		],
	}),
	named("a watcher that stops right after it left a slowdown", {
		options: { width: true },
		steps: [
			[10, ...busy(85, 16)],
			[1000, "grow", "width", 5, "text"],
			[200, ...busy(3, 5)],
			[30, "stop"],
			[50, "grow", "width", 30, "unseen"],
		],
	}),
	named("a page that is hidden during the second test", {
		options: BOTH,
		frame: { width: 300, height: 0 },
		page: WIDE_LOOP,
		steps: [
			[212, "blink", 169, 130, { height: 90 }],
			[5435, "stop"],
		],
	}),
	named("a consumer that applies a tested size too late", {
		options: BOTH,
		settings: { frameMs: 7 },
		frame: { width: 400, height: 150 },
		page: { ...WIDE_LOOP, margin: 16 },
		steps: [
			[46, "consumer", { applyMs: 900, maxHeight: 500 }],
			[3900, "stop"],
		],
	}),
	named("content that vanishes in the frame of a test", {
		options: BOTH,
		settings: { startedAt: 130, frameMs: 7 },
		frame: { width: 460, height: 50 },
		page: WIDE_LOOP,
		steps: [
			[268, ...show({ height: 0 }, "unseen")],
			[2, "grow", "height", 1, "text"],
			[2000, "stop"],
		],
	}),
	named("a page younger than half a second in an iframe without a height", {
		settings: { startedAt: 0 },
		frame: { width: 300, height: 0 },
		page: LOOP,
		steps: [[3000, "stop"]],
	}),
	...[0, 40, 260, 275, 300].map((wait) =>
		named(`a loop that stops ${wait} ms after it was first doubted`, {
			page: LOOP,
			steps: [
				[85 + wait, "stop"],
				[20, "grow", "height", 30, "text"],
			],
		}),
	),
	...[{ height: true }, { width: true }, { width: true, element: "html" }].map(
		(options) =>
			named(`another html element, following ${JSON.stringify(options)}`, {
				options,
				steps: [
					[300, "replaceRoot"],
					[300, "grow", "height", 30, "text"],
					[300, "resize", { width: 500, height: 400 }],
					[300, "stop"],
				],
			}),
	),
	...[{ height: true }, { width: true }, BOTH].map((options) =>
		named(`an empty square under a scroll bar, ${JSON.stringify(options)}`, {
			options: { ...options, element: "#card" },
			settings: { overlayBars: false },
			hasCard: true,
			page: { cardIsSquare: true, cardWidth: 0, overflowY: "scroll" },
			steps: [
				[400, "resize", { width: 400, height: 300 }],
				[400, "card", "keep", { cardWidth: 90 }],
				[400, "stop"],
			],
		}),
	),
	named("a late answer to an older report, while the page caps the iframe", {
		options: { ...BOTH, element: "#card" },
		settings: { overlayBars: false },
		hasCard: true,
		page: { cardHeight: 300 },
		consumer: {
			maxWidth: 150,
			maxHeight: 150,
			answers: [{ answerMs: 50 }, { answerMs: 700 }],
		},
		steps: [
			[300, "card", "keep", { cardHeight: 500 }],
			[900, ...show({}, "attribute")],
			[400, "card", "keep", { cardHeight: 90 }],
			[600, "stop"],
		],
	}),
	named("the report of a test that fails", {
		page: LOOP,
		onReport: {
			5: ["consumer", { fails: true }],
			6: ["consumer", { fails: false }],
		},
		steps: [[4000, "stop"]],
	}),
	named("an iframe that is hidden by the report of a test", {
		options: BOTH,
		page: LOOP,
		onReport: { 5: ["blink", 0, 400, {}] },
		steps: [[4000, "stop"]],
	}),
	...[4, 5, 8].map((count) =>
		named(`a measurement after report ${count} that stops the watcher`, {
			stopsInside: true,
			options: { ...BOTH, element: "#card" },
			hasCard: true,
			page: { cardFills: true, margin: 16 },
			onReport: { [count]: ["stopInMeasurement"] },
			steps: [[3000, "grow", "height", 5, "text"]],
		}),
	),
	named("attributes that change faster than frames, and then the width", {
		options: { width: true },
		steps: [
			[10, "repeat", 600, 4, "page", {}, "attribute"],
			[3900, "grow", "width", 40, "text"],
			[600, "stop"],
		],
	}),
	named("an element that loses its name, changes, and gets it back", {
		options: { height: true, element: "#card" },
		steps: [
			[300, "card", "add", { cardHeight: 40 }],
			[300, "card", "keep", { cardHeight: 70 }],
			[300, "renameCard", true],
			[200, "card", "keep", { cardHeight: 90 }],
			[200, "renameCard", false],
			[400, "stop"],
		],
	}),
	named("a watcher that stops before its report fails", {
		consumer: { answerMs: 300, fails: true },
		steps: [
			[100, "stop"],
			[300, "grow", "height", 30, "text"],
		],
	}),
	named("an element that is replaced while a report is on its way", {
		options: { ...BOTH, element: "#card" },
		hasCard: true,
		consumer: { answerMs: 120, applyMs: 100 },
		steps: [
			[40, "card", "add", { cardHeight: 90 }],
			[60, "card", "remove", {}],
			[400, "card", "add", { cardWidth: 350 }],
			[1000, "stop"],
		],
	}),
	named("an element that is replaced during a test for a loop", {
		options: { ...BOTH, element: "#card" },
		hasCard: true,
		page: { cardFills: true },
		consumer: { applyMs: 60 },
		steps: [
			[560, "card", "add", { cardHeight: 90 }],
			[30, "card", "add", { cardHeight: 40 }],
			[2000, "stop"],
		],
	}),
];

/** The named cases, and then one for each seed. */
export function* cases(seeds, from = 0) {
	if (from === 0) yield* NAMED;
	for (let seed = from; seed < seeds; seed++) yield createScenario(seed);
}
