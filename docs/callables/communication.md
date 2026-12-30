---
name: callables/communication
title: Communication callables
desc: Deliberately mixed helpers and boundary tests for communication/.
tags: []
sources: []
created: 2026-10-27T21:30:00Z
updated: 2026-12-30T00:10:46Z
---

# Communication callables

Covers `communication/`. [Messages and remote callbacks](../architecture/messages.md) holds the rules that span files, and rules about a single function are in its TSDoc. The [index](_index.md) defines *mixed* and lists the test groups.

## Deliberately mixed

| Function | Why it is not split |
| --- | --- |
| `FunctionBridge.scheduleLivenessCheck`, both `then` callbacks | Each checks that its watch is still current beside the one call it guards. Without the check, a finished watch would keep the loop going, or reject calls that a newer watch tracks. |
| `FunctionBridge.finishBatch` | Retiring the functions a batch did not send is one membership test inside the loop that removes them. |
| `FunctionBridge.watchRemoteCall` | Creating the watch, scheduling its first check, and counting the call are one transition. |
| `Messenger.dispatchRequest` | The timer and the post belong to one pending entry: the timer must exist first, and a failed post removes both. |
| `ReceivedRequests.admit` | Classifying a request and recording that it runs are one transition. Split, a repeated request could run twice. |
| `Messenger.readTrustedMessage` | The order of its guards keeps untrusted traffic from being parsed. Naming each guard would only move it. |
| `Messenger.handleRequest` | One `try` must cover the missing handler, a throw, and a rejection, so each becomes the error response it posts. |
| `Messenger.settlePendingResponse` | It removes the entry, clears its timer, and settles it. Splitting would wrap one choice between `resolve` and `reject`. |
| `resolveTargetOrigin` | It is a parse and a shared predicate, each with the one throw it guards. |

## Tests

Run the [messaging](_index.md#evidence-messaging) group.
