/** One origin string or `RegExp` in an {@link OriginMatcher}. @internal */
type OriginPattern = string | RegExp;

/**
 * Pattern for matching origins in security configurations.
 *
 * @remarks
 * An origin is a scheme, host and port, such as `https://app.example.com`;
 * a bare host such as `example.com` never matches. Can be a single origin
 * string, a RegExp pattern, or an array of string/RegExp patterns. A string
 * is an exact origin or `'*'`, which matches any origin; the only wildcard is
 * a leading `*.` in the host, which stands for one or more labels, as in
 * `'https://*.example.com'`. Use a `RegExp` for anything else, anchored
 * with `^` and `$` so it cannot match a longer origin. Write an
 * exact origin as browsers report it: lowercase host, no default port.
 *
 * @example
 * ```typescript
 * // Single origin
 * const origin: OriginMatcher = 'https://example.com';
 *
 * // RegExp pattern
 * const pattern: OriginMatcher = /^https:\/\/.*\.example\.com$/;
 *
 * // Multiple patterns (can mix strings and RegExp)
 * const origins: OriginMatcher = ['https://*.example.com', /^https:\/\/api\d+\.example\.com$/];
 * ```
 *
 * @public
 */
export type OriginMatcher = OriginPattern | readonly OriginPattern[];

/**
 * Component dimension specification.
 *
 * @remarks
 * Dimensions can be specified as CSS values (strings) or pixel numbers.
 *
 * @public
 */
export interface Dimensions {
	/** Width of the component (e.g., '100%', 400, '500px') */
	width?: string | number;
	/** Height of the component (e.g., '100%', 300, '400px') */
	height?: string | number;
}

/**
 * What `autoResize` in `initHost()` follows.
 *
 * @remarks
 * At least one of `height` and `width` must be `true`.
 *
 * @public
 */
export interface AutoResizeOptions {
	/**
	 * Keeps the iframe as tall as the content.
	 *
	 * @defaultValue false
	 */
	height?: boolean | undefined;
	/**
	 * Keeps the iframe as wide as the content wants to be, which for text is one
	 * line, and never wider than its container on the page.
	 *
	 * @defaultValue false
	 */
	width?: boolean | undefined;
	/**
	 * A CSS selector for the element to follow. It is looked up again after each
	 * change of the document, and the iframe keeps its size while nothing
	 * matches. Without it, the whole page is followed.
	 */
	element?: string | undefined;
}

/**
 * Features of the popup window that ForgeFrame opens.
 *
 * @remarks
 * Only the features that browsers act on are here. Current browsers ignore
 * requests for bars, scrolling, resizing or full screen. The size comes from
 * `dimensions`. `noopener` and `noreferrer` are refused, because the popup and
 * the page could not reach each other.
 *
 * @public
 */
export interface PopupFeatures {
	/**
	 * Distance from the left of the screen in CSS pixels. On a second screen it
	 * can be negative. Omitted, the popup is centered over the page's window.
	 */
	left?: number | undefined;
	/** Distance from the top of the screen in CSS pixels. Omitted, it is centered. */
	top?: number | undefined;
}

/**
 * HTML attributes that can be applied to an iframe element.
 *
 * @remarks
 * These attributes are passed directly to the iframe element when rendering.
 *
 * @public
 */
export interface IframeAttributes {
	/** Title attribute for accessibility */
	title?: string | undefined;
	/** Permissions policy (e.g., 'camera; microphone') */
	allow?: string | undefined;
	/** Allow fullscreen mode */
	allowFullscreen?: boolean | undefined;
	/** Loading strategy */
	loading?: "lazy" | "eager" | undefined;
	/** Referrer policy */
	referrerPolicy?: ReferrerPolicy | undefined;
	/** Not allowed: set the sandbox with the component's `sandbox` option. */
	sandbox?: never;
	/** Additional custom attributes */
	[key: string]: string | boolean | undefined;
}

/**
 * CSS styles that can be applied to the iframe element.
 *
 * @remarks
 * These styles are applied directly to the iframe's style property.
 * Numeric dimensional values use pixels; unitless CSS values keep their numeric meaning.
 * Custom property names preserve case and their values do not receive automatic units.
 * Common use cases include setting borders, border-radius, etc. The default
 * container clips a shadow; see the `style` option.
 *
 * @example
 * ```typescript
 * const styles: IframeStyles = {
 *   border: '1px solid #ccc',
 *   borderRadius: '8px',
 *   boxSizing: 'border-box',
 * };
 * ```
 *
 * @public
 */
export interface IframeStyles {
	/** CSS properties to apply to the iframe */
	[key: string]: string | number | undefined;
}
