/**
 * Bugs that somebody could write into `auto-resize.ts`. Each one is an edit of
 * the source: the text that is there, and what stands there with the bug.
 */
export const BUGS = [
	[
		"forgets a frame's own cancel function",
		"isFrame ? cancelAnimationFrame(id) : clearTimeout(id)",
		"clearTimeout(id)",
	],
	[
		"waits after it has stopped",
		"signal.aborted || waiting.has(task)",
		"waiting.has(task)",
	],
	[
		"requests a frame for every change",
		"signal.aborted || waiting.has(task)",
		"signal.aborted",
	],
	[
		"leaves timers and frames behind",
		"		for (const cancel of waiting.values()) cancel();\n",
		"",
	],
	["does not forget a task that ran", "			waiting.delete(task);\n", ""],
	["keeps listening for changes", "		changes.disconnect();\n", ""],
	["keeps its event listeners", "		listening.abort();\n", ""],
	[
		"follows an html element that came later",
		"? root",
		'? document.querySelector<MeasuredElement>(":root")',
	],
	["takes a height of 0 for no size", "a !== NO_SIZE && ", ""],
	[
		"leaves out a height of 0",
		"...(followsHeight && { height })",
		"...(height && { height })",
	],
	[
		"stops watching the page with a lost element",
		"if (target && target !== root)",
		"if (target)",
	],
	[
		"watches the page twice",
		"if (found !== root) observer.observe(found);",
		"observer.observe(found);",
	],
	[
		"warns about an element that was found late",
		"		waiting.get(warnOfMissing)?.();\n",
		"",
	],
	[
		"measures a page without a width",
		"!target || window.innerWidth === 0",
		"!target",
	],
	[
		"reports a page without content",
		"		if (height === 0) return NO_SIZE;\n",
		"",
	],
	["sees its own style changes", "		changes.takeRecords();\n", ""],
	[
		"rounds down",
		"Math.ceil(sticksOut ? natural.height : height)",
		"Math.floor(sticksOut ? natural.height : height)",
	],
	[
		"reports the padding of a zoomed page as a width",
		"natural.width && width +",
		"width +",
	],
	[
		"counts a scroll bar too early",
		"			capped.height ||\n",
		"			true ||\n",
	],
	[
		"mixes up the capped sides",
		"capped.width ? bars.height : 0",
		"capped.height ? bars.height : 0",
	],
	[
		"takes any scroll bar for one that stays",
		"window.innerHeight >= natural.height",
		"true",
	],
	["checks the limits of an old report", " || applied !== size", ""],
	[
		"checks the limits at once",
		"wait(checkLimits, APPLY_MS)",
		"wait(checkLimits, 0)",
	],
	[
		"does not look again after the limits",
		"				height: window.innerHeight < height,\n			};\n			observe();",
		"				height: window.innerHeight < height,\n			};",
	],
	[
		"slows down one measurement late",
		"idleRounds < MAX_IDLE_ROUNDS",
		"idleRounds <= MAX_IDLE_ROUNDS",
	],
	[
		"never leaves the slowdown",
		"idleRounds = isIdle ? idleRounds + 1 : 0;",
		"idleRounds += isIdle ? 1 : 0;",
	],
	[
		"slows down although the page was quiet",
		" && now - lastRoundAt < 2 * IDLE_ROUND_MS",
		"",
	],
	[
		"drops the delay that an earlier slowdown left",
		"wait(() => lookSoon(), IDLE_ROUND_MS)",
		"wait(lookSoon, IDLE_ROUND_MS)",
	],
	["puts the delay off with every change", "if (!hasDelay) wait(", "wait("],
	["ignores a font that is loading already", "		observeWithFonts();\n", ""],
	[
		"waits for the event that WebKit never sends",
		'addEventListener("loading"',
		'addEventListener("loadingdone"',
	],
	[
		"measures for an attribute that did not change",
		"getAttribute(attributeName) !== oldValue",
		"getAttribute(attributeName) !== undefined",
	],
	[
		"lets a shrinking height count as a loop",
		"next.height > last.height",
		"next.height !== last.height",
	],
	[
		"takes only a growing width for a loop",
		"next.width !== last.width",
		"next.width > last.width",
	],
	[
		"doubts one change too early",
		"closeChanges <= MAX_CLOSE_CHANGES",
		"closeChanges < MAX_CLOSE_CHANGES",
	],
	[
		"waits as long before every test",
		"LOOP_TEST_DELAY_MS / (loopsFound + 1)",
		"LOOP_TEST_DELAY_MS",
	],
	[
		"doubts changes without a resize",
		"!isSameSize(windowSize, windowNow) &&",
		"true &&",
	],
	["forgets which window it compared", "		windowSize = windowNow;\n", ""],
	[
		"never sends a failed size again",
		"if (reported === size) reported = NO_SIZE;",
		"",
	],
	[
		"sends every failed size again",
		"if (reported === size) reported = NO_SIZE;",
		"reported = NO_SIZE;",
	],
	[
		"keeps the loops found when the content settles",
		"else closeChanges = loopsFound = 0;\n		if (closeChanges",
		"else closeChanges = 0;\n		if (closeChanges",
	],
	[
		"tests a size that is no longer doubted",
		"doubted === size && testDoubted()",
		"testDoubted()",
	],
	["measures during a test", "		if (doubted === TESTING) return;\n", ""],
	[
		"forgets the loops of a page that was hidden",
		"			closeChanges = 0;\n",
		"			closeChanges = loopsFound = 0;\n",
	],
	[
		"keeps doubting a page that was hidden",
		"			doubted = NO_SIZE;\n			closeChanges = 0;\n",
		"			doubted = NO_SIZE;\n",
	],
	[
		"does not look for a hidden page again",
		"			wait(() => observe());\n",
		"",
	],
	[
		"looks for a hidden page only once",
		"wait(() => observe());",
		"wait(observe);",
	],
	[
		"waits a frame too long for the window",
		"framesLeft > 0",
		"framesLeft >= 0",
	],
	[
		"stops after two loops",
		"loopsFound < LOOP_TESTS",
		"loopsFound < LOOP_TESTS - 1",
	],
	[
		"takes a page that vanished in the test for a loop",
		"after !== NO_SIZE && mayFollowWindow(after, before)",
		"mayFollowWindow(after, before)",
	],
	[
		"takes a slow consumer for a loop",
		"isResized ? measure() : NO_SIZE",
		"measure()",
	],
	[
		"does not look again after a test",
		"if (loopsFound < LOOP_TESTS) return observe();",
		"if (loopsFound < LOOP_TESTS) return;",
	],
	[
		"stays in the test",
		"		doubted = NO_SIZE;\n		if (loopsFound <",
		"		if (loopsFound <",
	],
	[
		"warns but does not stop",
		"		stop();\n		console.warn(",
		"		console.warn(",
	],
	[
		"compares with the window after the report",
		"		const windowNow = readWindow();\n		send(size);\n		doubted = TESTING;\n		wait(() => checkTest(size, windowNow,",
		"		send(size);\n		doubted = TESTING;\n		wait(() => checkTest(size, readWindow(),",
	],
];
