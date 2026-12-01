# TypeScript rules

## Strictness

- `strict` is on, along with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`. Fix type errors; do not silence them.
- No `any`. Use `unknown` and narrow it. If a cast is truly needed, put a one-line comment above it saying why it is safe.
- No non-null `!` on values that come from outside the function (network, database, array lookups). Check and handle the missing case.

## Modules

- ES modules only. Named exports; default exports only where Next.js requires them (pages, layouts, route files).
- File names are kebab-case. Tests sit next to the code as `*.test.ts`.
- Each package exposes its public API from one `src/index.ts`. Inside a package, import the file you need directly; internal barrel files hide import cycles.

## Types that carry meaning

- Ids are branded strings (`CreatureId`, `UserId`, `MarketId`) so they cannot be mixed up.
- Events, messages and commands are discriminated unions on a `type` field. Handle them with a `switch` that ends in a `never` check, so adding a variant fails the build until every handler knows about it.
- Catalog ids (`SpeciesId`, `ItemId`, `TerrainId`, `RegionId`, `DirectorEventId`) are string-literal unions generated from the catalog objects in `packages/shared`, which mirror canon. Do not retype these lists elsewhere.

## Validation at the edges

- Anything that crosses a trust boundary is parsed with a Zod schema from `packages/shared` before use: Socket.IO messages, HTTP bodies, environment variables, Claude API output, and database JSON columns.
- Derive the TypeScript type from the schema (`z.infer`). Do not write the type twice.
- Inside a package, trust your own types; do not re-validate on every internal call.

## Numbers

- Seeds are integers. No floating-point currency math anywhere.
- Simulation state follows the stricter number rules in `simulation.md`.

## Errors

- Server code throws `Error` subclasses with a stable `code` field; the socket layer maps codes to client error codes.
- The simulation's tick path does not throw for expected situations (target died, tile blocked). It returns a result and moves on. An exception in a tick is a bug.

## Comments

Write a comment when the reason is not visible in the code: a constraint, a tuning rationale, a link to the canon section. Do not narrate what the next line does.
