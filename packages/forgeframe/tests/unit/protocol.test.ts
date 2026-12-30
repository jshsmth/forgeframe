/**
 * Unit tests for `@/communication/protocol` message helpers.
 *
 * Covers protocol prefixing, serialization/deserialization validation, message factory helpers, and round-trip integrity.
 */
import { describe, expect, it } from "vitest";
import {
	createRequestMessage,
	createResponseMessage,
	deserializeMessage,
	PROTOCOL_PREFIX,
	serializeMessage,
} from "@/communication/protocol";
import { toWireError } from "@/communication/wire-error";
import { MESSAGE_TYPE } from "@/constants";
import { forgeFrameError } from "../forgeframe-error";

describe("serializeMessage", () => {
	it("wraps an unencodable value as VALIDATION and passes a toJSON error through", () => {
		const request = (data: unknown) =>
			createRequestMessage("id-1", "props", data, {
				uid: "uid",
				domain: "https://consumer.example.com",
			});
		let caught: unknown;
		try {
			serializeMessage(request({ big: 1n }));
		} catch (error) {
			caught = error;
		}
		expect(caught).toEqual(forgeFrameError("VALIDATION"));
		expect((caught as Error).cause).toBeInstanceOf(TypeError);
		const own = new RangeError("from toJSON");
		expect(() =>
			serializeMessage(
				request({
					value: {
						toJSON() {
							throw own;
						},
					},
				}),
			),
		).toThrow(own);
	});
	it("should JSON stringify message", () => {
		const message = createRequestMessage(
			"id-1",
			"test",
			{ key: "value" },
			{
				uid: "uid",
				domain: "https://example.com",
			},
		);

		const serialized = serializeMessage(message);
		const json = serialized.slice(PROTOCOL_PREFIX.length);

		expect(JSON.parse(json)).toEqual(message);
	});
});

describe("deserializeMessage", () => {
	it.each([
		{ id: 1 },
		{ id: "" },
		{ name: [] },
		{ name: undefined },
		{ type: "unsupported" },
		{ source: "invalid" },
		{ source: { uid: "uid", domain: 1 } },
		{ source: { uid: [], domain: "https://example.com" } },
		{ error: { message: [] } },
		{ error: null },
	])("rejects malformed envelope fields: %j", (patch) => {
		const valid = createRequestMessage(
			"id",
			"test",
			{},
			{ uid: "uid", domain: "https://example.com" },
		);
		expect(
			deserializeMessage(
				`${PROTOCOL_PREFIX}${JSON.stringify({ ...valid, ...patch })}`,
			),
		).toBeNull();
	});
	it("should return null for non-string data", () => {
		expect(deserializeMessage(123)).toBeNull();
		expect(deserializeMessage(null)).toBeNull();
		expect(deserializeMessage(undefined)).toBeNull();
		expect(deserializeMessage({})).toBeNull();
	});

	it("should return null for non-prefixed string", () => {
		expect(deserializeMessage("not a forgeframe message")).toBeNull();
		expect(deserializeMessage('{"type": "request"}')).toBeNull();
	});

	it("should return null for invalid JSON", () => {
		expect(deserializeMessage(`${PROTOCOL_PREFIX}not valid json`)).toBeNull();
	});
});

describe("createRequestMessage", () => {
	it("should create request message with correct type", () => {
		const message = createRequestMessage(
			"msg-123",
			"testAction",
			{ foo: "bar" },
			{
				uid: "component-uid",
				domain: "https://origin.com",
			},
		);

		expect(message.id).toBe("msg-123");
		expect(message.type).toBe(MESSAGE_TYPE.REQUEST);
		expect(message.name).toBe("testAction");
		expect(message.data).toEqual({ foo: "bar" });
		expect(message.source.uid).toBe("component-uid");
		expect(message.source.domain).toBe("https://origin.com");
	});

	it("should handle undefined data", () => {
		const message = createRequestMessage("msg-123", "noData", undefined, {
			uid: "uid",
			domain: "https://example.com",
		});

		expect(message.data).toBeUndefined();
	});
});

describe("createResponseMessage", () => {
	it("should create response message with correct type", () => {
		const message = createResponseMessage(
			"req-456",
			{ result: "success" },
			{
				uid: "responder-uid",
				domain: "https://responder.com",
			},
		);

		expect(message.id).toBe("req-456");
		expect(message.type).toBe(MESSAGE_TYPE.RESPONSE);
		expect(message.name).toBe("response");
		expect(message.data).toEqual({ result: "success" });
		expect(message.source.uid).toBe("responder-uid");
		expect(message.source.domain).toBe("https://responder.com");
		expect(message.error).toBeUndefined();
	});

	it("should include error when provided", () => {
		const error = new TypeError("Something went wrong");
		error.stack = "TypeError: Something went wrong\n    at test";

		const message = createResponseMessage(
			"req-456",
			null,
			{
				uid: "responder-uid",
				domain: "https://responder.com",
			},
			toWireError(error),
		);

		expect(message.error).toEqual({
			message: "Something went wrong",
			cause: { name: "TypeError" },
		});
	});
});

describe("round-trip serialization", () => {
	it("should preserve request message through serialization", () => {
		const original = createRequestMessage(
			"id-1",
			"complexAction",
			{
				nested: { deep: { value: 42 } },
				array: [1, 2, 3],
				special: "unicode: \u00e9\u00e8\u00ea",
			},
			{
				uid: "test-uid",
				domain: "https://test.com",
			},
		);

		const serialized = serializeMessage(original);
		const deserialized = deserializeMessage(serialized);

		expect(deserialized).toEqual(original);
	});
});
