/**
 * A small browser with a clock that only this module moves. It has the parts of
 * one that `auto-resize.ts` and `content-size.ts` use: timers, animation frames,
 * microtasks, `ResizeObserver`, `MutationObserver`, events, fonts, and a page
 * whose layout is a formula. Everything that the watcher does is written down.
 *
 * The timers have odd ids and the frames even ones, so that cancelling one as if
 * it were the other is noticed.
 */

const SCROLL_BAR = 15;
const VISIBLE_STYLES = { display: "block", maxWidth: "none", minWidth: "0px" };

/** A promise whose callbacks run in the browser's own microtask queue. */
class Settling {
	#callbacks = [];
	#settled;
	#browser;
	constructor(browser) {
		this.#browser = browser;
	}
	settle(failed, value) {
		if (this.#settled) return;
		this.#settled = { failed, value };
		if (failed && this.#callbacks.length === 0)
			this.#browser.log("unhandled rejection");
		for (const callback of this.#callbacks) this.#queue(callback);
	}
	#queue({ onValue, onError, next }) {
		const { failed, value } = this.#settled;
		this.#browser.microtasks.push(() => {
			const handle = failed ? onError : onValue;
			if (!handle) return next.settle(failed, value);
			let result;
			try {
				result = handle(value);
			} catch (error) {
				return next.settle(true, error);
			}
			next.settle(false, result);
		});
	}
	// biome-ignore lint/suspicious/noThenProperty: it stands in for a promise.
	then(onValue, onError) {
		const next = new Settling(this.#browser);
		const callback = { onValue, onError, next };
		this.#callbacks.push(callback);
		if (this.#settled) this.#queue(callback);
		return next;
	}
	catch(onError) {
		return this.then(undefined, onError);
	}
	finally(run) {
		return this.then(run, run);
	}
}

class Target {
	listeners = [];
	parent = null;
	constructor(browser) {
		this.browser = browser;
	}
	addEventListener(type, listener, options = {}) {
		const { capture = false, signal } =
			typeof options === "boolean" ? { capture: options } : options;
		if (signal?.aborted) return;
		const entry = { type, listener, capture };
		this.listeners.push(entry);
		signal?.addEventListener("abort", () => this.#remove(entry));
	}
	removeEventListener(type, listener, options = {}) {
		const capture = typeof options === "boolean" ? options : options.capture;
		this.#remove(
			this.listeners.find(
				(entry) =>
					entry.type === type &&
					entry.listener === listener &&
					entry.capture === Boolean(capture),
			),
		);
	}
	#remove(entry) {
		this.listeners = this.listeners.filter((other) => other !== entry);
	}
	/** Runs the capturing listeners from the outside in. None here bubbles. */
	dispatch(event) {
		const path = [];
		for (let node = this; node; node = node.parent) path.unshift(node);
		let stopped = false;
		const full = {
			target: this,
			stopImmediatePropagation: () => {
				stopped = true;
			},
			...event,
		};
		for (const node of path)
			for (const entry of [...node.listeners]) {
				if (stopped) return;
				if (entry.type !== event.type) continue;
				if (!entry.capture && node !== this) continue;
				this.browser.call(() => entry.listener(full));
			}
	}
}

/** Inline styles as an attribute, which is what a `MutationObserver` sees. */
class Style {
	#element;
	constructor(element) {
		this.#element = element;
	}
	#read() {
		const text = this.#element.attributes.get("style") ?? "";
		return new Map(
			text
				.split(";")
				.filter((part) => part.trim())
				.map((part) => part.split(/:(.*)/s).map((side) => side.trim())),
		);
	}
	get cssText() {
		return [...this.#read()].map(([k, v]) => `${k}: ${v};`).join(" ");
	}
	set cssText(text) {
		this.#element.setAttribute("style", text);
	}
	setProperty(name, value, priority) {
		const styles = this.#read();
		styles.set(name, priority ? `${value} !${priority}` : value);
		this.#element.setAttribute(
			"style",
			[...styles].map(([k, v]) => `${k}: ${v};`).join(" "),
		);
	}
	get(name) {
		return this.#read().get(name)?.replace(" !important", "");
	}
}

class FakeElement extends Target {
	attributes = new Map();
	shadowRoot = null;
	scrollLeft = 0;
	scrollTop = 0;
	style = new Style(this);
	constructor(browser, name) {
		super(browser);
		this.name = name;
	}
	getAttribute(name) {
		return this.attributes.get(name) ?? null;
	}
	hasAttribute(name) {
		return this.attributes.has(name);
	}
	setAttribute(name, value) {
		const oldValue = this.getAttribute(name);
		this.attributes.set(name, value);
		this.browser.record({ target: this, attributeName: name, oldValue });
	}
	removeAttribute(name) {
		const oldValue = this.getAttribute(name);
		if (this.attributes.delete(name))
			this.browser.record({ target: this, attributeName: name, oldValue });
	}
	scrollTo({ left, top }) {
		this.scrollLeft = left;
		this.scrollTop = top;
	}
	getBoundingClientRect() {
		const { browser } = this;
		const box = browser.boxOf(this);
		browser.log(`measure ${this.name} ${box.width}x${box.height}`);
		if (browser.page.isBroken) throw new Error("cannot measure");
		return box;
	}
	get clientWidth() {
		this.browser.log("measure bars");
		return this.browser.clientSize().width;
	}
	get clientHeight() {
		return this.browser.clientSize().height;
	}
}

export class Browser {
	now = 0;
	trace = [];
	microtasks = [];
	reads = 0;
	#jobs = [];
	#order = 0;
	#timerId = -1;
	#frameId = 0;
	#timerIds = new Set();
	#frames = new Map();
	#resizeObservers = [];
	#mutationObservers = [];
	#hasRecords = false;
	#needsFrame = true;
	#stopping = false;

	/**
	 * @param settings - `startedAt`, how old the page is; `frameMs`; `framesFirst`,
	 * whether a frame runs before a timer that is due at the same time; `isLazy`,
	 * whether a frame is drawn only when something asks for one
	 */
	constructor({ frame, page, consumer, ...settings }) {
		this.settings = settings;
		this.now = settings.startedAt;
		this.frame = { ...frame };
		this.page = { ...page };
		this.consumer = { ...consumer };
		this.seenHeight = frame.height;
		const browser = this;
		this.window = new (class extends Target {
			get innerWidth() {
				browser.reads++;
				return browser.windowSize().width;
			}
			get innerHeight() {
				browser.reads++;
				return browser.windowSize().height;
			}
			get devicePixelRatio() {
				return settings.pixelRatio;
			}
		})(this);
		this.root = new FakeElement(this, "html");
		this.body = new FakeElement(this, "body");
		this.body.parent = this.root;
		this.card = null;
		this.fonts = new Target(this);
		this.fonts.ready = new Settling(this);
		this.fonts.ready.settle(false);
		this.document = new (class extends Target {
			documentElement = browser.root;
			scrollingElement = browser.root;
			compatMode = settings.compatMode;
			fonts = settings.hasFonts ? browser.fonts : undefined;
			querySelectorAll() {
				return [browser.body, ...(browser.card ? [browser.card] : [])];
			}
			querySelector(selector) {
				const root = this.documentElement;
				if (selector === "html" || selector === ":root") return root;
				if (selector === "html.on")
					return root.getAttribute("class") === "on" ? root : null;
				return browser.card?.isRenamed ? null : browser.card;
			}
		})(this);
		this.document.parent = this.window;
		this.root.parent = this.document;
	}

	log(text) {
		this.trace.push(`${this.now} ${text}`);
	}

	// ---- Layout ----

	windowSize() {
		const { isHidden } = this.page;
		return isHidden ? { width: 0, height: 0 } : this.frame;
	}
	/** The width that the content wants when nothing limits it. */
	#naturalWidth() {
		const { page } = this;
		if (page.isEmpty) return 0;
		if (page.switchAt)
			return this.windowSize().width >= page.switchAt
				? page.width
				: page.width + page.switchBy;
		return page.followsWidth
			? this.windowSize().width + page.margin
			: page.width;
	}
	/** Text that gets more lines when it has less room, or a share of the window. */
	#heightAt(width) {
		const { page } = this;
		if (page.isEmpty) return 0;
		const lines = Math.max(1, Math.ceil(this.#naturalWidth() / (width || 1)));
		const height = page.height * (page.wraps ? Math.min(lines, 50) : 1);
		if (!page.followsHeight) return height;
		const seen = page.delay ? this.seenHeight : this.windowSize().height;
		return Math.max(height, seen * page.followsHeight) + page.margin;
	}
	clientSize() {
		const { width, height } = this.windowSize();
		if (this.settings.overlayBars) return { width, height };
		const wanted =
			this.#heightAt(width) + (this.page.isEmpty ? 0 : this.page.sticksOut);
		const vertical = wanted > height || this.page.overflowY === "scroll";
		const room = Math.max(0, width - (vertical ? SCROLL_BAR : 0));
		const horizontal = !this.page.wraps && this.#naturalWidth() > room;
		return {
			width: room,
			height: Math.max(0, height - (horizontal ? SCROLL_BAR : 0)),
		};
	}
	boxOf(element) {
		if (this.page.isHidden || element.isDetached)
			return { width: 0, height: 0 };
		const root = this.document.documentElement;
		const rootWidth = this.#widthIn(
			root,
			this.clientSize().width,
			this.#naturalWidth(),
		);
		if (element === root)
			return { width: rootWidth, height: this.#heightAt(rootWidth) };
		if (element !== this.card) return { width: 0, height: 0 };
		const { page } = this;
		const width = this.#widthIn(
			element,
			page.cardIsFixed ? page.cardWidth : rootWidth,
			page.cardWidth,
		);
		const lines = page.wraps
			? Math.min(50, Math.max(1, Math.ceil(page.cardWidth / (width || 1))))
			: 1;
		if (page.cardFills)
			return { width, height: this.windowSize().height + page.margin };
		if (page.cardIsSquare) return { width, height: width };
		return { width, height: page.cardHeight * lines };
	}
	#widthIn(element, room, natural) {
		const style = element.style.get("width");
		if (style === "max-content") return natural;
		return style?.endsWith("px") ? Number.parseFloat(style) : room;
	}

	// ---- What the page and the consumer do ----

	record(record) {
		for (const observer of this.#mutationObservers)
			if (observer.isWatching) observer.records.push(record);
		this.#hasRecords = true;
	}
	mutate() {
		this.record({ target: this.body, attributeName: null, oldValue: null });
	}
	/** The page's layout changed, so a browser would draw it. */
	invalidate(isVisible = true) {
		this.#isLaidOut = false;
		if (isVisible) this.#needsFrame = true;
	}
	#isLaidOut = false;
	resizeFrame(size) {
		const { maxWidth, maxHeight } = this.consumer;
		const next = {
			width: Math.min(maxWidth, size.width ?? this.frame.width),
			height: Math.min(maxHeight, size.height ?? this.frame.height),
		};
		if (next.width === this.frame.width && next.height === this.frame.height)
			return;
		this.frame = next;
		this.invalidate();
		if (this.page.delay)
			this.at(this.page.delay, () => {
				this.seenHeight = this.frame.height;
				this.mutate();
				this.invalidate();
			});
	}
	/** The consumer: it answers after a while, and resizes the iframe or not. */
	report(size) {
		this.log(`report ${JSON.stringify(size)}`);
		this.#reports++;
		this.onReport?.(this.#reports);
		const { applyMs, answers, isDeaf, isSilent } = this.consumer;
		const { answerMs, fails } =
			answers?.[this.#reports % answers.length] ?? this.consumer;
		const answer = new Settling(this);
		if (!fails && !isDeaf) this.at(applyMs, () => this.resizeFrame(size));
		if (!isSilent)
			this.at(answerMs, () => answer.settle(fails, new Error("lost")));
		return answer;
	}

	#reports = 0;

	// ---- The clock ----

	at(delay, run, id) {
		this.#jobs.push({ due: this.now + delay, order: this.#order++, run, id });
	}
	/** Runs one callback as a task of its own, with the microtasks it leads to. */
	call(run) {
		try {
			run();
		} catch (error) {
			this.log(`error ${error.message}`);
		}
		this.runMicrotasks();
	}
	runMicrotasks() {
		for (;;) {
			const microtask = this.microtasks.shift();
			if (microtask) {
				try {
					microtask();
				} catch (error) {
					this.log(`error ${error.message}`);
				}
				continue;
			}
			if (!this.#hasRecords) break;
			this.#hasRecords = false;
			for (const observer of this.#mutationObservers) {
				const records = observer.records.splice(0);
				if (records.length > 0)
					try {
						observer.callback(records, observer);
					} catch (error) {
						this.log(`error ${error.message}`);
					}
			}
		}
		if (this.#stopping) {
			this.#stopping = false;
			this.logLeftovers();
		}
	}
	#canDraw() {
		return !this.page.isHidden && !this.page.isInBackground;
	}
	#draw() {
		if (!this.#canDraw()) return;
		if (this.settings.isLazy && !this.#needsFrame && this.#frames.size === 0)
			return;
		this.#needsFrame = false;
		const callbacks = [...this.#frames.keys()];
		for (const id of callbacks) {
			const callback = this.#frames.get(id);
			this.#frames.delete(id);
			if (callback) this.call(() => callback(this.now));
		}
		if (!this.#isLaidOut) this.#deliverSizes();
	}
	/** Like the browser, it goes on with deeper elements when a callback resizes one. */
	#deliverSizes() {
		this.#isLaidOut = true;
		let depth = -1;
		for (;;) {
			let shallowest = Number.POSITIVE_INFINITY;
			for (const observer of this.#resizeObservers) {
				const changed = [...observer.sizes].filter(([element, last]) => {
					const level = element === this.root ? 0 : 1;
					if (level <= depth) return false;
					const { width, height } = this.boxOf(element);
					if (width === last.width && height === last.height) return false;
					observer.sizes.set(element, { width, height });
					shallowest = Math.min(shallowest, level);
					return true;
				});
				if (changed.length > 0)
					this.call(() => observer.callback(changed, observer));
			}
			if (shallowest === Number.POSITIVE_INFINITY) return;
			depth = shallowest;
		}
	}
	run(until) {
		const { frameMs, framesFirst } = this.settings;
		for (;;) {
			let next;
			for (const job of this.#jobs)
				if (
					!next ||
					job.due < next.due ||
					(job.due === next.due && job.order < next.order)
				)
					next = job;
			const frameAt = (Math.floor(this.#drawnAt / frameMs) + 1) * frameMs;
			const isFrame =
				!next || frameAt < next.due || (frameAt === next.due && framesFirst);
			const due = isFrame ? frameAt : next.due;
			if (due > until) break;
			this.now = Math.max(this.now, due);
			if (isFrame) {
				this.#drawnAt = this.now;
				this.#draw();
			} else {
				this.#jobs.splice(this.#jobs.indexOf(next), 1);
				this.call(next.run);
			}
		}
		this.now = Math.max(this.now, until);
	}
	#drawnAt = 0;

	// ---- What the watcher sees, and what it leaves ----

	/** The timers, frames, listeners and observers that are still there. */
	leftovers() {
		const listeners = [
			this.window,
			this.document,
			this.root,
			this.body,
			this.fonts,
		].flatMap((target) => target.listeners.map(({ type }) => type));
		const sizes = this.#resizeObservers.flatMap((o) => [...o.sizes.keys()]);
		return {
			timers: this.#jobs.filter(({ id }) => id !== undefined).length,
			frames: this.#frames.size,
			listeners: listeners.length,
			observers:
				sizes.length +
				this.#mutationObservers.filter((o) => o.isWatching).length,
		};
	}
	logLeftovers() {
		this.log(`left ${JSON.stringify(this.leftovers())}`);
	}
	globals() {
		const browser = this;
		const { window, document } = this;
		return {
			window,
			document,
			Element: FakeElement,
			performance: { now: () => this.now },
			console: {
				warn: (text) => {
					this.log(`warn ${text}`);
					if (text.includes("stopped")) this.#stopping = true;
				},
			},
			getComputedStyle: (element) => {
				this.log(`style ${element.name}`);
				const { onMeasure } = this;
				this.onMeasure = undefined;
				onMeasure?.();
				if (element.isDetached) return { ...VISIBLE_STYLES, overflowY: "" };
				return element === this.document.documentElement
					? { ...VISIBLE_STYLES, overflowY: this.page.overflowY }
					: { ...VISIBLE_STYLES, ...this.page.cardStyles };
			},
			setTimeout: (run, delay = 0) => {
				this.#timerId += 2;
				const id = this.#timerId;
				this.#timerIds.add(id);
				this.at(delay, run, id);
				return id;
			},
			clearTimeout: (id) => {
				if (id === undefined) return;
				if (!this.#timerIds.has(id)) this.log("clears a timer of the page");
				this.#jobs = this.#jobs.filter((job) => job.id !== id);
			},
			requestAnimationFrame: (run) => {
				this.#frameId += 2;
				this.#frames.set(this.#frameId, run);
				return this.#frameId;
			},
			cancelAnimationFrame: (id) => {
				if (!id) return;
				if (id % 2 || id > this.#frameId)
					this.log("cancels a frame of the page");
				this.#frames.delete(id);
			},
			ResizeObserver: class {
				sizes = new Map();
				constructor(callback) {
					this.callback = callback;
					browser.#resizeObservers.push(this);
				}
				observe(element) {
					// Observing it again starts from no size, which reports it again.
					this.sizes.set(element, { width: 0, height: 0 });
					browser.invalidate(false);
				}
				unobserve(element) {
					if (!(element instanceof FakeElement))
						throw new TypeError("not an element");
					this.sizes.delete(element);
				}
				disconnect() {
					this.sizes.clear();
				}
			},
			MutationObserver: class {
				records = [];
				isWatching = false;
				constructor(callback) {
					this.callback = callback;
					browser.#mutationObservers.push(this);
				}
				observe(target, options) {
					const { attributes = options.attributeOldValue } = options;
					const isWhole =
						target === browser.root &&
						attributes &&
						options.attributeOldValue &&
						options.characterData &&
						options.childList &&
						options.subtree;
					if (!isWhole) browser.log("does not see every change");
					this.isWatching = true;
				}
				disconnect() {
					this.isWatching = false;
					this.records = [];
				}
				takeRecords() {
					return this.records.splice(0);
				}
			},
		};
	}
}
/** The names of what a watcher finds in its global scope. */
export const GLOBALS = [
	"window",
	"document",
	"Element",
	"performance",
	"console",
	"getComputedStyle",
	"setTimeout",
	"clearTimeout",
	"requestAnimationFrame",
	"cancelAnimationFrame",
	"ResizeObserver",
	"MutationObserver",
];
export { FakeElement, Settling };
