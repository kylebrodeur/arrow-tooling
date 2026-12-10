# AGENTS.md - arrow-tooling

This repo is the Arrow.js tooling: the design IR, the adapters, and the
generators.

## What belongs here

| Path | Rule |
|---|---|
| `src/ir/` | The design IR: the node tree, the variables, the semantic channel, the conventions. |
| `src/adapters/` | One source adapter per design format, one target adapter per runtime. |
| `test/` | A test per behaviour a project would otherwise get wrong. |

## What does NOT belong here

- **The scanner.** The guard lives in its own repo.
- **The conventions.** The skills repo teaches the practices; this repo
  writes the code.
- **The copy-ready pieces.** The component contract lives in the
  components repo, and the emitted code imports it.
- **A product's design tokens.** The IR carries token NAMES.

## The rules for changing this repo

1. **The IR is the contract between the adapters.** A source adapter and
   a target adapter never talk to each other, and neither knows what the
   other is.
2. **The conventions live in the IR, not in an adapter.** They are the
   same whatever the source format is, so putting them in an adapter
   would mean every source format carries its own copy.
3. **The emitter applies the conventions itself.** It recomputes a node's
   lane rather than trusting what the adapter recorded, because a caption
   that gets ported is a documentation label in the product.
4. **Tokens are carried by name.** A resolved value loses the token's
   intent.
5. **The emitted code is real code.** It uses the component contract, it
   has a whole attribute value, and it disposes cleanly.

## The checks

```sh
pnpm check
```

That is: the typecheck, the guard over `src/`, and the test suite. All
three must be green before a commit lands.

## The prose rules

No em dashes and no en dashes. No personal identifiers, no product names,
no paths from a specific project.
