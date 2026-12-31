---
name: guide/typescript
title: TypeScript
desc: Type inference from schemas, typing helpers, and typing the host.
tags: []
sources: []
created: 2026-11-16T03:15:22Z
updated: 2026-12-31T00:38:56Z
---

# TypeScript

ForgeFrame is written in TypeScript. `create()` takes no type arguments: props, factory input and exports are inferred from the `props` and `exports` schemas, and the props argument is required exactly when a prop schema rejects `undefined`. These are the types you are most likely to import:

```typescript
import {
  create,
  initHost,
  prop,
  type Component,
  type AnyComponent,      // Constrains generics that accept any component
  type ComponentInstance,
  type PropsOf,
  type InputOf,
  type ExportsOf,
  type HostPropsOf,
  type HostOf,
  type PropsDefinition,
  type PropDefinition,
  type InferProps,
  type InferPropsInput,
  type InferHostProps,
  type ComponentOptions,
  type ComponentBaseOptions,
  type ComponentUrlOptions,
  type Host,
  type InitHostOptions,          // For initHost(Component, options)
  type InitHostOptionsWithProps, // For initHost({ props, consumerOrigins })
  ForgeFrameError,
  type RemoteErrorCause,  // The `cause` of an error from the other window
  type ForgeFrameErrorCode, // 'POPUP_BLOCKED' | 'INIT_TIMEOUT' | ... | 'CAPACITY'; keep a default branch
  type OriginMatcher,
  type RemoteValue,
  type StandardSchemaV1,
  type StandardSchemaV1Props,
  type DefaultedSchemaOutput, // What .default() infers; declaration files name it
  type StringSchema,      // Schema classes are types; build schemas with prop.*
  type ObjectSchema,
  type InferObjectShape,  // What prop.object() infers; declaration files name it
  type InferObjectInputShape,
  type ContextType,       // 'iframe' | 'popup'
  type EventType,         // 'render' | 'prerender' | ... | 'restored'
  type ComponentEvents,
  type EventHandler,
  type EventSubscriber,
  type HostEvents,
  type PageRestored,      // Payload of the 'restored' event
  type TemplateContext,
  type Dimensions,
  type PopupFeatures,     // { left?, top? } for a popup
  type AutoResizeOptions, // { height?, width?, element? } for initHost()
  type GetPeerInstancesOptions,
  type PeerInfo,
} from 'forgeframe';

import {
  createReactComponent,
  type ReactComponentOf,     // ReactComponentOf<typeof C>: the wrapper's React type
  type ReactComponentProps,  // The wrapper's own props
  type ReactComponentOptions, // The second argument: { renderError }
  type ReactInstance,        // What instanceRef receives
} from 'forgeframe/react';
```

`ForgeFrameErrorCode`, `EventType` and `ContextType` can gain members in a minor release. Give every `switch` on one of them a `default` branch, and do not build a `Record` that has to list every member. `Host`, `ComponentInstance`, `ReactInstance`, `TemplateContext`, `PeerInfo` and event payloads can gain members too. Do not implement these types; in a test double, use `Pick` with the members you need.

## Typing helpers

Read the pieces of a component back from `typeof Component`:

| Helper | Type |
|---|---|
| `PropsOf<typeof C>` | The normalized props, as the consumer holds them |
| `InputOf<typeof C>` | What the factory and `updateProps()` accept; wider than the props for defaults and coercions |
| `ExportsOf<typeof C>` | The `exports` schema's output, or `unknown` |
| `HostPropsOf<typeof C>` | What `await host.ready` resolves to: the props as the host receives them, without `sendToHost: false` props and with `deliverTo` props optional |
| `HostOf<typeof C>` | The `host` handle `initHost(C, ...)` returns, with `export()` typed by the exports schema |

`Component<Props, Input = Props, Exports = unknown, HostProps = Props>` and `ComponentInstance<Props, Input = Props, Exports = unknown>` annotate factories and instances. `instance.exports` is `RemoteValue<Exports>`, whose methods return promises. Functions inside a call's arguments and result follow the same rule: the window that receives one gets a function that returns a promise, and the window that passes one can use an ordinary or an `async` function.

Prefer `typeof C` to a `Component` annotation, and constrain a generic that accepts any component with `<C extends AnyComponent>`. `HostProps` defaults to `Props`, so a `Component<P, I, X>` annotation or a `<P>(c: Component<P>)` helper rejects a component with `sendToHost: false` or `deliverTo` props.

For a schema's own types, use `StandardSchemaV1.InferOutput<typeof schema>` and `StandardSchemaV1.InferInput<typeof schema>`.

## Typing definitions from an interface

To start from a hand-written interface, check the definitions against it with `satisfies`. `PropsDefinition<P>` needs an entry for every key of `P`, and each schema's output must match: a required key rejects a schema that may produce `undefined`. Give an optional key an optional schema too; a required schema there still type-checks, but the inferred props then make the key required.

A callback that `prop.function({ args, returns })` checks may give its result directly or as a promise, so write both in the interface: `canPay: () => boolean | Promise<boolean>`. Only one of them does not match.

```typescript
import { create, prop, type PropsDefinition } from 'forgeframe';

interface LoginProps {
  email: string;
  rememberMe: boolean;
  onLogin: (user: { id: string }) => void;
}

const loginProps = {
  email: prop.string().email(),
  rememberMe: prop.boolean().default(false),
  onLogin: prop.function({ args: [prop.object({ id: prop.string() })] }),
} satisfies PropsDefinition<LoginProps>; // A missing or mistyped entry is a compile error

export const LoginForm = create({
  tag: 'login-form',
  url: 'https://auth.example.com/login',
  props: loginProps,
});
```

Annotate definitions only when you build them at runtime, such as from configuration:

- **A map** typed as `PropsDefinition<MyProps>` makes `create()` infer `MyProps`, both as the props and as the factory input.
- **A single entry** typed as `PropDefinition<T>` or `StandardSchemaV1<unknown, T>` works the same way: `T` is both its prop type and its input, so the prop stays required unless `T` includes `undefined`.
- **A Zod entry** typed as `z.ZodType<User>` declares its input as `unknown`, so the prop becomes optional and accepts any value. Write `z.ZodType<User, User>` to keep it required and typed.

An annotation also hides `sendToHost` and `deliverTo` from the host type; see [Typing the host](#typing-the-host).

## Typing the host

`initHost(Component, ...)` infers the host props and the `export()` type from the component, so the host needs no `Window` augmentation or separate interface. Annotate helpers that receive the props with `HostPropsOf<typeof Component>`, and helpers that need controls with `HostOf<typeof Component>`. The tag-agnostic `initHost({ props, consumerOrigins })` infers the props from the definitions it is given, as `InferHostProps<D>`.

The host type matches what the host receives:

- A `sendToHost: false` prop is left out, so calling it does not compile.
- A prop with a `deliverTo` option is optional, because whether this host receives it depends on its origin. Check it before use. The same applies to a prop whose `sendToHost` is only known at runtime.

The host type reads these options from the definitions' literal types, which inline definitions and `satisfies` keep. An annotation as `PropDefinition<T>` or `PropsDefinition<P>` widens them to `sendToHost?: boolean` and `deliverTo?`, so every annotated prop is typed as delivered: a `sendToHost: false` prop stays in the host type, although it is `undefined` on the host. For definitions with withheld or `deliverTo` props, use `satisfies PropsDefinition<P>`, or `satisfies PropDefinition<T>` per entry.

```typescript
import { initHost, type HostOf, type HostPropsOf } from 'forgeframe';
import { MyComponent } from './my-component';

async function submit(
  host: HostOf<typeof MyComponent>,
  props: HostPropsOf<typeof MyComponent>,
) {
  await props.onSubmit({ email: 'user@example.com' });
  await host.close();
}

const host = initHost(MyComponent, { consumerOrigins: ['https://app.example.com'] });
if (host) {
  const props = await host.ready; // HostPropsOf<typeof MyComponent>
  props.name;
  await host.resize({ width: 400, height: 300 });
  await submit(host, props);
}
```
