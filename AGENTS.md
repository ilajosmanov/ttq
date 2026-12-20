# AGENTS.md

## Use `vp`, never the tools underneath

| Do                                                                    | Not                                                 |
| --------------------------------------------------------------------- | --------------------------------------------------- |
| `vp install`, `vp add -E <pkg>@<version>` (`-D` for dev), `vp remove` | `pnpm add`, `npm i`, `^`/`~` ranges                 |
| `vpx <bin>`                                                           | `npx`, `pnpm exec`, `pnpm dlx`                      |
| `vpx file.ts`, `vpx --watch file.ts`                                  | `tsx`, `ts-node`, `node --experimental-strip-types` |
| `vp run <script>`, `vp run @tq/api#<script>`                          | `pnpm run`, `pnpm --filter`                         |
| `vp check` / `vp check --fix`                                         | `tsc`, `oxlint`, `oxfmt` on their own               |
| `vp test run`                                                         | `vitest`                                            |

No global `vp`? After `pnpm install`, run the same commands as `pnpm exec vp …`.

Run `vp run verify` before handing work back. Vite+ docs: `node_modules/vite-plus/docs`.

## Corrections

- After editing `apps/api/src/db/schema.ts`, run `vp run db:generate --name <change>`; never hand-edit a migration.
- Never loosen lint or knip config to get green, and never skip hooks with `VP_GIT_HOOKS=0`. Delete what knip finds.
- `DESIGN.md` is the spec for queue behaviour: change it in the same change as the code.
- A queue state change is one `UPDATE` with its preconditions (`status`, `lease_owner`, `attempts`) in the `WHERE`.
  Never read, decide in TypeScript, then write.
- `ack`/`nack`/`release`/`extend` updating zero rows is `409 LEASE_LOST`, never a silent success.
- Queue tests never mock the database. Break the guarded code once and watch the new test fail before trusting it.
- Never log task payloads or results.
- Never write function return types; TypeScript infers them. Only a type predicate (`task is TaskOf<T>`) stays. If a
  callback needs its parameter types from a contract, type the variable: `const handler: Handler<'llm'> = async (task) => …`.
- `apps/web/src/routeTree.gen.ts` is generated.
