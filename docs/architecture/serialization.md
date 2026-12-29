---
name: architecture/serialization
title: Serialization
desc: Cross-realm values, JSON conversion, caller-data snapshots, and event payload types.
tags: []
sources: []
created: 2026-10-01T01:55:30Z
updated: 2026-12-29T08:10:18Z
---

# Serialization

Props and exports cross as JSON through the function bridge. [Messages and remote callbacks](messages.md#wire-codec) covers the markers that carry functions and `Date`s.

## Cross-realm values

Neutral realm-value helpers recognize genuine `Date`s, by their internal brand, and ordinary object prototypes from any window. Schemas, output comparisons, array admission, and the codec share them. Class instances are not ordinary records.

## JSON conversion

Each object other than an array, a `Date`, or native raw JSON converts once, as native JSON does: a callable `toJSON(key)` with its original receiver, then primitive-wrapper unboxing. Fields and getters are read once, so a `Date` encoder runs once per occurrence.

- **Boxed primitives.** A native JSON probe with an empty property list unboxes them without enumerating ordinary records or running exception-driven brand checks. Custom coercion hooks, foreign wrappers, and `BigInt` rejection behave as in native JSON.
- **Native raw JSON.** It is recognized by its brand, even from another realm, and passes through unchanged. The message's JSON encoding writes its text, and the receiver parses the value it represents.

## Snapshots of caller data

- **Arrays.** Encoding reads each indexed entry once, checks it, and encodes what it read, whatever the array's prototype or overridden methods. A getter cannot introduce an unchecked `undefined` on a second read.
- **Schema arguments.** Object shapes and enum values are shallow-copied at construction, and `prop.tuple()` and `prop.union()` collect their arguments into a new array. Later mutation by the caller cannot change a schema, its diagnostics, or its presence clones.

## Event payloads

Each event's payload type comes from one event map: `ComponentEvents` for instances and `HostEvents` for hosts.
