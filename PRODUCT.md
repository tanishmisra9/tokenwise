# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Tokenwise is a proof of concept (confirmed by the owner, December 2026). Primary: people looking at the idea, such as developers and reviewers, who want to understand how one task is answered and what happens when a model fails, without having to run it. Secondary: anyone, the owner included, who runs it locally with their own API keys.

## Product Purpose

Tokenwise answers a task with one model call. When a call fails, is declined or comes back empty, another provider and then a stronger tier takes over. When an answer is too long for one reply, it is written in sections and joined. Success means a finished answer, a visible reason for every model choice, and an honest account of what it cost.

## Positioning

One call when one is enough, others only when they are needed, and every move on the record: which model, what it cost, how long it took and why.

## Operating Context

- Runs locally: a FastAPI server with SQLite history. The Railway deployment was taken down in November 2026 and is not coming back; the code is kept up to date.
- A run is watched live over a WebSocket. A single call usually takes a few seconds (median about 3 in the eval); one split into sections takes several minutes.
- Tasks are at most 2,000 characters. Answers so far were about 2,600 to 6,000 characters of markdown.

## Capabilities and Constraints

- Tiers 1 to 3, each with an OpenAI and a Claude model. A run starts with Claude at the tier the user picks.
- Terms: run, piece, section, attempt, tier, quality floor, provider switch, budget lock.
- A run has one piece, or that piece plus 2 to 6 sections after a split. Runs saved before 3.1.0 have 3 to 7 pieces.
- A run can complete, fail or be stopped. A section written under a budget lock is marked degraded.
- The daily spend cap and the limit on concurrent runs can refuse a new run.
- Recorded cost covers every call that got a reply. A timed-out call has no known cost. Runs saved before 3.1.0 left out planning, checking and combining, and any figure from them must say so.
- No reply is checked for quality: a complete but wrong answer is accepted.
- Starting a run makes paid API calls.

## Brand Commitments

- Name: Tokenwise.
- Craft bar set by the owner's other sites: Candle, Telogify and tanishmisra.com. They are references for quality, not looks to copy.
- From the approved plan: light and dark themes following the device by default, square edges and thin lines. The old black, neon green and pill shapes go.
- Every button has a tooltip that says what pressing it does.

## Evidence on Hand

- `tokenwise.db`: 23 real runs from April 2026 on older models. Their task text and outputs are private and must not be used as sample content.
- `evals/`: 24 tasks run twice (December 2026). The old splitting design passed 37 of 48 at $0.047 a run; one Sonnet 5.6 call passed 47 of 48 at $0.006. Version 3.1.0 passed 46 of 48 at $0.006. This is a small in-house test, not a benchmark.
- There are no customers or testimonials, and none may be implied.

## Product Principles

1. Show the reason, not just the result: every route and escalation can be explained on screen.
2. Never show a figure the system did not measure. Label what a figure leaves out.
3. The idea must be clear without a run: explain it with a labelled sample, then offer the working tool.
4. A run is a lasting record with its own address, not a moment that disappears.

## Accessibility & Inclusion

WCAG 2.2 AA, full keyboard use, reduced motion respected, and a text equivalent for anything drawn. Colour never carries meaning alone.
