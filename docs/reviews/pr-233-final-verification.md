# PR #233 Final Verification

## Executive summary

**Review status: implementation findings addressed; merge still awaits independent reviewer confirmation.**

The requested behavior fixes are implemented in PR #233. Explicit
configuration now fails closed, wrapper reporting preserves static-wrapper
risk policy, estimate output no longer advertises a zero-hour floor, and
manual-only migration files are filtered before binding checks. The broader
`detectedVia` provenance model is deferred to #228; Jacob's acceptance of that
scope decision is still pending.

The implementation evidence below was gathered against
`11d029159cd2457045ea275dfb8fdfe5b3aefa0e`. This report was then updated in
documentation-only commit `cba91f7bd4985d98ddf4f705f12dbb746a1d5107`, pushed to
`fix/232-real-world-cli-consistency`. This is an implementation review record,
not an independent approval; the PR remains open and GitHub reports a
conversation-resolution blocker.

## Branch and working state

| Check | Result | Evidence |
|---|---|---|
| Branch | PASS | `fix/232-real-world-cli-consistency` |
| Base | PASS | `origin/main` at `b85599fec7aab9d9af79e018b3e2df3013fc0dd6` |
| PR head | PASS | `11d029159cd2457045ea275dfb8fdfe5b3aefa0e` |
| Push | PASS | Head is present on `origin/fix/232-real-world-cli-consistency` |
| Merge/release | NOT RUN | PR remains open; no merge or release performed |
| Lint | NOT APPLICABLE | Repository has no lint script |

## Reviewer findings

| Finding | Result | Resolution |
|---|---|---|
| Missing explicit config silently uses defaults | PASS | Explicit ENOENT is exit 2; implicit discovery still uses defaults |
| Filesystem failures collapsed into not-found | PASS | ENOENT, EACCES, malformed JSON, schema errors, unsupported providers, and other read errors are distinguished |
| Static wrappers unexpectedly become high risk | PASS | Only dynamic wrapper calls add the existing high-risk wrapper reason; all wrapper occurrences still count in the summary |
| Configuration coverage incomplete | PASS | 16 error combinations across scan/audit/validate/migrate plus four valid-config cases and unreadable config |
| `isWrapper?: true` provenance shape | DEFERRED | Retained as the smallest additive correction; no existing JSON field/call type/fingerprint changed. Jacob's acceptance of deferring an always-present cross-pipeline enum to #228 is pending |
| HTML shows minimum estimate 0h | PASS | Row is emitted only when `minimumHours > 0` |
| CHANGELOG/ADR 010/Go parity | PASS | Unreleased notes added; exact Go parity obligations recorded without editing the accepted ADR or the Go repository |

## Implementation and files

The complete PR changes:

- `src/config.ts`, config tests, and CLI integration tests;
- scanner/types provenance, auditor scoring/reporting/tests;
- estimate calculation/reporting/tests;
- migration early automatable filtering and regression coverage;
- `CHANGELOG.md` and this verification report.

The PR #231 merge-order simulation exposed one type-graph compatibility issue:
the Codemod sandbox excludes Node ambient types, while `src/types.ts` reaches
`src/config.ts`. The filesystem error code cast now uses the equivalent local
structural type `{ code?: unknown }` instead of `NodeJS.ErrnoException`. Runtime
behavior is unchanged; the combined Codemod typecheck now passes without
weakening its sandbox type boundary.

`FlagUsage.isWrapper?: true` remains additive and only appears for configured
wrappers. Static wrapper risk semantics remain unchanged. Fingerprints remain
the ADR 007 schema and `callType` remains `variation` for wrappers per ADR 009.

## Test evidence

| Command/scenario | Result | Evidence |
|---|---|---|
| `npm ci --ignore-scripts` | PASS | 183 packages installed |
| Plain `npm ci` in linked worktree | BLOCKED | Existing hook installer assumes `.git` is a directory; linked worktrees use a file |
| `npm run typecheck` | PASS | Exit 0 |
| `npm run build` | PASS | CLI and declarations built |
| Node 20 `npm run test:run` | PASS | 25 files, 567 tests |
| Node 22 `npm run test:run` | PASS | 25 files, 567 tests |
| `npm run test:coverage` | PASS | 25 files, 567 tests |
| `npm_config_ignore_scripts=true npm run test:package` | PASS | Packed, installed, six CLI/exit checks passed |
| Config error/valid matrix | PASS | 21 cases including EACCES on POSIX |
| Wrapper risk matrix | PASS | direct/wrapper, static/dynamic, mixed, duplicate key, alias |
| Estimate matrix | PASS | empty, safe, manual, mixed, positive/zero/invalid floor, large fixture |
| `git diff --check` | PASS | No whitespace errors |
| Combined PR #231 Codemod type graph | PASS | Structural errno typing avoids a Node ambient-type dependency |

Coverage:

| Metric | Result |
|---|---:|
| Statements | PASS — 93.39% |
| Branches | PASS — 81.14% |
| Functions | PASS — 93.15% |
| Lines | PASS — 95.13% |

## Real repositories

| Repository and pinned commit | Result | Evidence |
|---|---|---|
| `launchdarkly/hello-node-server@dbb3801` | PASS | 2 dynamic calls, wrapper count 0, policy exit 1, estimate 3.9–7.8h, source clean |
| `launchdarkly/hello-bootstrap@5a5d1fa` | PASS | 1 bulk call, wrapper count 0, policy exit 1, estimate 2–3.9h, source clean |
| `launchdarkly/hello-openfeature-node-server@a1bfc19` | PASS | 0 LD findings, scan/audit/validate/migrate exit 0, estimate N/A, source clean |

## Security and compatibility

- Configuration errors expose only the supplied path and parser/schema detail;
  no source or credential content is included. **PASS**
- Configuration failure writes no machine-readable stdout and does not mutate
  the target source. **PASS**
- Public JSON changes are additive. **PASS**
- Risk scoring policy is preserved. **PASS**
- `npm audit` still reports the repository's pre-existing 12 advisories
  (6 high, 5 moderate, 1 low, 0 critical). **FAIL** as a repository-wide
  supply-chain gate; none is introduced by these source-only corrections.

## Separate P0 governance finding

**FAIL:** ADR 007's documented same-file fingerprint collision prevents
`validate --baseline ... --fail-on-new` from detecting a second call with the
same key and method in the same file. Reproduction:

1. Baseline one `boolVariation("same-key", ...)` call.
2. Add a second identical-key/method call on another line in the same file.
3. Both findings emit `launchdarkly:boolVariation:same-key:flags.ts`.
4. `validate --fail-on-new` exits 0.

This predates and is independent of PR #233. Per review scope it was not fixed
here. A separate P0 governance issue should supersede the accepted ADR 007
schema with a backward-compatible baseline evolution plan.

## Known limitations and dependencies

| Item | Result | Notes |
|---|---|---|
| flaglint-go parity implementation | NOT RUN | Separate repository; required follow-up under ADR 010 |
| Windows unreadable-config permission test | NOT RUN | POSIX permission semantics used; other matrix cases are platform-neutral |
| Full provenance enum | DEFERRED | Planned for #228 shared scanner/ESLint design; reviewer acceptance of this deferral is pending |

## Reviewer response status

### Static wrapper risk

> Reproduced. The provenance correction unintentionally promoted every static
> wrapper finding to high risk. The auditor now adds `wrapper usage` as a high
> reason only for dynamic wrapper calls, preserving the prior policy while the
> summary still counts every proven wrapper occurrence. The new matrix covers
> direct/wrapper, static/dynamic, mixed, duplicate-key, and aliased cases. CI
> is green on the current head; reviewer confirmation remains pending.

### Provenance model

> `isWrapper?: true` is retained as the smallest backward-compatible correction
> for #232. It is additive, does not alter fingerprints or call types, and is
> now tested for legacy and aliased import-verified wrappers. An always-present
> `detectedVia` field across usage and migration inventory belongs with #228's
> shared detection extraction; expanding the public JSON model in this bug-fix
> PR would add unnecessary compatibility surface. This is a proposed scoped
> deferral; Jacob's confirmation is still pending.

### Missing config and exit code

> Reproduced. `access()` failures were all treated as implicit discovery misses.
> Explicit ENOENT now fails closed with exit 2, while implicit discovery retains
> defaults. EACCES and other read failures receive distinct diagnostics. Tests
> cover all four commands and assert exit 2, empty stdout, actionable stderr,
> and unchanged source. CI is green on the current head.

### Configuration matrix

> Added the requested malformed/schema/provider cases across scan, audit,
> validate, and migrate, plus missing, valid, and unreadable explicit configs.
> Machine-readable modes emit empty stdout on failure. CI is green on the
> current head.

### Estimate HTML and release notes

> The default floor remains zero, but HTML now omits the minimum row unless a
> positive floor is configured. Tests cover one safe call, one manual call,
> mixed/larger inputs, positive/zero/invalid floors, JSON consistency, and
> low<=high. CHANGELOG records the exit-code, provenance, unchanged risk policy,
> estimate, additive JSON, and flaglint-go parity effects.

## Current merge status

The code review found no remaining blocking implementation defect in the
implementation evaluated at `11d0291`.
The provenance model concern is a documented deferral, not a completed fix;
the independent reviewer must confirm whether that scope is acceptable. The PR
description and review thread should be updated/resolved only after that
confirmation. GitHub currently reports all required checks passing, but the PR
is not merge-ready while a conversation remains unresolved and reviewer
confirmation is pending. The documentation-only head `cba91f7` has a fresh CI
run in progress; the passing results above are from implementation head
`11d0291`.

The separate baseline fingerprint collision described above predates this PR
and is outside its change scope; it should be tracked independently.
