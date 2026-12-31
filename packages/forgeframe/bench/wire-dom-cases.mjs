// Values that only a browser has: nodes, events and other windows.
import { makeCase, places } from "./wire-cases.mjs";

/** @param {Window} otherSite - A window of another origin */
function domAtoms(otherSite) {
	const frame = document.body.appendChild(document.createElement("iframe"));
	const near = frame.contentWindow;
	const gone = document.body.appendChild(document.createElement("iframe"));
	const goneWindow = gone.contentWindow;
	const goneDate = new goneWindow.Date(5);
	const goneList = goneWindow.Array(1, 2);
	gone.remove();
	const element = (more) => Object.assign(document.createElement("p"), more);
	const data = element();
	data.dataset.userId = "7";
	// WebKit lists these fields in another order after the first read.
	near.location.valueOf();
	Object.entries(near.location);
	return {
		element,
		"element with fields": () => element({ extra: 1 }),
		"element of another window": () => near.document.createElement("p"),
		text: () => document.createTextNode("t"),
		document: () => document,
		event: () => new MouseEvent("click"),
		"dispatched event": () => {
			let seen;
			const target = new EventTarget();
			target.addEventListener("x", (event) => {
				seen = event;
			});
			target.dispatchEvent(new CustomEvent("x", { detail: { a: 1 } }));
			return seen;
		},
		"event of another window": () => new near.MouseEvent("click"),
		"React's event": () =>
			new (class SyntheticEvent {
				nativeEvent = new MouseEvent("click");
				target = element();
			})(),
		"plain object with an event": () => ({ nativeEvent: new Event("x"), a: 1 }),
		"own window": () => window,
		"near window": () => near,
		"window that is gone": () => goneWindow,
		"window of another site": () => otherSite,
		"location of another site": () => otherSite.location,
		location: () => near.location,
		"empty dataset": () => element().dataset,
		dataset: () => data.dataset,
		"class list": () => element({ className: "a b" }).classList,
		"empty class list": () => element().classList,
		style: () => element().style,
		"node list": () => document.querySelectorAll("no-such-element"),
		"found node list": () => document.querySelectorAll("body"),
		rectangle: () => new DOMRect(1, 2, 3, 4),
		Blob: () => new Blob(["a"]),
		File: () => new File(["a"], "a.txt"),
		FormData: () => new FormData(),
		Headers: () => new Headers({ a: "b" }),
		Response: () => new Response("a"),
		ReadableStream: () => new ReadableStream(),
		AbortSignal: () => new AbortController().signal,
		URL: () => new URL("https://x.example/a"),
		"DOMException of another window": () =>
			new near.DOMException("m", "AbortError"),
		"error of another window": () => new near.TypeError("m"),
		"Map of another window": () => new near.Map(),
		"promise of another window": () => near.Promise.resolve(1),
		"rejected promise": () => {
			const promise = near.Promise.reject(new Error("no"));
			promise.catch(() => {});
			return promise;
		},
		"date of a window that is gone": () => goneDate,
		"list of a window that is gone": () => goneList,
		"instance of another window": () => near.eval("new (class A { x = 1 })()"),
		"empty instance of another window": () => near.eval("new (class A {})()"),
		"boxed text of another window": () => new near.String("s"),
		"typed array of another window": () => new near.Uint8Array(1),
		navigator: () => navigator,
	};
}

export function* domCases(otherSite) {
	const made = domAtoms(otherSite);
	for (const [atom, create] of Object.entries(made))
		for (const [place, put] of Object.entries(places))
			yield makeCase(
				`${atom} | ${place}`,
				"none",
				(log) => put(log, create()),
				undefined,
				true,
			);
}
