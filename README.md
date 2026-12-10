# arrow-tooling

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

The Arrow.js tooling: a source-neutral design IR, the adapters that read
and write it, and the generators that turn it into code.

## The shape of a port

```
a design file  ->  SOURCE ADAPTER  ->  the IR  ->  TARGET ADAPTER  ->  code
```

**The IR is the contract.** Adding a source format does not touch the
Arrow side, and adding a target does not touch the source side. The hard
parts of a port are the same whatever the source is: preserving the
design's tokens instead of their resolved values, reading the layout
geometry, and finding the semantic intent of each node. Solving them once,
in the IR, is what stops every target inheriting every source's quirks.

## What is in it

| Path | What it is |
|---|---|
| `src/ir/schema.ts` | The IR: the node tree, the variables, the semantic channel, the conventions. |
| `src/adapters/arrow.ts` | The Arrow target adapter. It writes an Arrow component that mounts, updates and disposes. |
| `src/adapters/index.ts` | The adapter registry. |

## The conventions

The IR carries the rules that decide what a node IS, and they are the same
whatever the source format is, which is why they live in the IR rather
than in an adapter:

| Prefix | Meaning |
|---|---|
| `A/ <Name>` | An atom: a primitive with no app semantics. |
| `C/ <Name>` | A composite: made of atoms, owns behaviour. |
| `cap <Name>` | A caption: documentation, never ported. |
| `<Name> · <State>` | One component in one state. |

**An unprefixed name is inspected, not guessed.** A node with children is
a composite; a node without is an atom. The semantic channel can override
it.

## The semantic channel

Every node carries a free-text annotation, read as key-prefixed lines:

```
target: MetricCard
role:   button
lane:   atom
state:  scanning
flow:   S2A -> S2B
```

It is the channel for everything that is NOT identity, because identity
lives in the name.

## What the Arrow adapter emits

A real component, not a sketch. It uses the family's component contract,
so it mounts once, updates through a handle, and disposes cleanly, and it
is the shape the family documents.

**A caption is never ported**, whatever the adapter recorded. The
conventions are the contract, and the emitter is where they apply.

**Tokens are carried by name, never resolved.** A token that resolves to a
hex value loses its intent, and the intent is what maps to a CSS custom
property.

**An attribute is a whole value, never part of one.** A partial attribute
value throws at render.

## The checks

```sh
pnpm check
```

That is: the typecheck, the guard over `src/`, and the test suite.

## Licence

MIT.
