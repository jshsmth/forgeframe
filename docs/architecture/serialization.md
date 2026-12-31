---
name: architecture/serialization
title: Serialization
desc: Cross-realm values, JSON conversion, caller-data snapshots, and event payload types.
tags: []
sources: []
created: 2026-10-01T01:55:30Z
updated: 2026-12-30T10:32:36Z
---

# Serialization

Props, exports, and call arguments and results cross as JSON through one codec. [Messages and remote callbacks](messages.md#wire-codec) covers the markers that carry functions, promises, `Date`s, errors and regular expressions.

## Cross-realm values

Neutral realm-value helpers recognize genuine `Date`s, by their internal brand, errors, regular expressions and promises, by their tag, and ordinary object prototypes from any window. Schemas, output comparisons, array admission, and the codec share them. Class instances are not ordinary records.

## JSON conversion

Each object other than an array, a `Date`, an error, a regular expression, a promise, or native raw JSON converts once, as native JSON does: a callable `toJSON(key)` with its original receiver, then primitive-wrapper unboxing. Fields and getters are read once. A `Date` is written by its brand, without its `toJSON()`, because some sites replace `Date.prototype.toJSON` to write local time.

- **Errors.** One is encoded before its `toJSON()` could run, with the fields of a thrown error only. A library's `toJSON()` can hold a request with its headers.
- **Regular expressions.** The receiver builds one from its source and flags while it decodes, so syntax it does not know rejects with the value's path.
- **Boxed primitives.** A native JSON probe with an empty property list unboxes them without enumerating ordinary records or running exception-driven brand checks. Custom coercion hooks and foreign wrappers behave as in native JSON. A boxed `BigInt` stays as it is, so that it rejects with its path like a plain one.
- **Native raw JSON.** It is recognized by its brand, even from another realm, and passes through unchanged. The message's JSON encoding writes its text, and the receiver parses the value it represents.

## Rejected values

`assertSendable` rejects built-in objects that JSON turns into `{}`, such as a `Map` or a `Blob`, and symbols, `NaN`, and infinities, which it drops or turns into `null`. The rule exists so that adding support for one of these types in a 3.x release changes only calls that fail today.

- **Recognition.** The `Object.prototype.toString` tag and `ArrayBuffer.isView` identify values from any window. A list of tags covers common built-ins, even with extra fields. Any other object that is not an ordinary record rejects when it has a tag of its own and no enumerable fields, such as an `AbortSignal`, an iterator, or a type the platform adds later. A short list exempts browser objects whose entries are fields, such as `dataset` and `classList`: one crosses filled, so an empty one crosses as `{}`. An instance with a `then` method, such as a query builder, rejects too: its fields would arrive without the value it stands for. An ordinary record is never rejected, even when it carries a `Symbol.toStringTag`.
- **Class instances.** One without enumerable fields and without a `toJSON()` rejects, because its data can be in private fields and it would arrive as `{}`. Nothing tells it from an empty instance, so that rejects too. A plain object does not, from any window or with a `null` prototype, nor does a dictionary whose prototype is an empty object without a prototype, as some query parsers return. `prop.object(shape)` copies the fields of its input; when it finds none in an object that cannot cross, it returns the object itself, so that the codec rejects it instead of sending the empty copy. A prop with `sendToHost: false` keeps it.
- **Another site's window.** Each value is asked whether it has a `toJSON` before anything else reads it. Another site's window or `location` refuses that with a `SecurityError`, open or closed, in every engine. The question reads none of the app's own fields.
- **Events.** A DOM event, or React's wrapper around one, has its own message, because `onClick={props.onCancel}` passes one by accident.
- **Order.** The codec checks after `toJSON()`, so a class can choose what it sends. Delivered props are also checked before a frame opens or an update commits, without running `toJSON()`; an encoder's result is checked when it is sent.
- **Still accepted.** `undefined` object fields are omitted, an invalid `Date` stays invalid, `-0` arrives as `0`, symbol keys are ignored, and other class instances cross by their own enumerable fields. ForgeFrame cannot see private fields, so an instance with public and private ones arrives without the private ones, and no error says so.

## Snapshots of caller data

- **Arrays.** Encoding reads each indexed entry once, checks it, and encodes what it read, whatever the array's prototype or overridden methods. A getter cannot introduce an unchecked `undefined` on a second read.
- **Schema arguments.** Object shapes and enum values are shallow-copied at construction, and `prop.tuple()` and `prop.union()` collect their arguments into a new array. Later mutation by the caller cannot change a schema, its diagnostics, or its presence clones.

## Event payloads

Each event's payload type comes from one event map: `ComponentEvents` for instances and `HostEvents` for hosts.
