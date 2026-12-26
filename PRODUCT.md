# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Tokenwise is a proof of concept (confirmed by the owner, December 2026). Primary: people looking at the idea, such as developers and reviewers, who want to understand how one task is split and routed without having to run it. Secondary: anyone, the owner included, who runs it locally with their own API keys.

## Product Purpose

Tokenwise takes one complex task, splits it into subtasks, sends each to the cheapest model tier expected to handle it, checks the result, moves up a tier when it falls short, and composes one final answer. Success means a finished answer, a visible reason for every model choice, and an honest account of what it cost.

## Positioning

Every piece of a task starts as low as it can and climbs only when it has to, and the climb is on the record: which model, what it cost, how long it took and why it moved.

## Operating Context

- Runs locally: a FastAPI server with SQLite history. The Railway deployment was taken down in November 2026 and is not coming back; the code is kept up to date.
- A run is watched live over a WebSocket. Past runs took between 5 seconds and nearly 6 minutes, with a median of about 75 seconds.
- Tasks are at most 2,000 characters. Answers so far were about 2,600 to 6,000 characters of markdown.

## Capabilities and Constraints

- Tiers 1 to 3, each with an OpenAI and a Claude model. Work goes to a provider by its type.
- Terms: run, subtask, attempt, tier, quality floor, escalation, provider switch, budget lock, validator, composer.
- Past plans had 4 to 7 subtasks and up to 7 attempts on one subtask. The backend allows 3 to 7 subtasks.
- A run can complete, fail or be stopped. A subtask finished under a budget lock is marked degraded.
- The daily spend cap and the limit on concurrent runs can refuse a new run.
- Recorded cost covers worker calls only. Planner, validator and composer calls are not counted, so spend is understated and savings are overstated. Any figure shown must say so.
- Starting a run makes paid API calls.

## Brand Commitments

- Name: Tokenwise.
- Craft bar set by the owner's other sites: Candle, Telogify and tanishmisra.com. They are references for quality, not looks to copy.
- From the approved plan: light and dark themes following the device by default, square edges and thin lines. The old black, neon green and pill shapes go.
- Every button has a tooltip that says what pressing it does.

## Evidence on Hand

- `tokenwise.db`: 23 real runs from April 2026 on older models. Their task text and outputs are private and must not be used as sample content.
- There are no customers, testimonials, benchmarks or quality measurements, and none may be implied.

## Product Principles

1. Show the reason, not just the result: every route and escalation can be explained on screen.
2. Never show a figure the system did not measure. Label what a figure leaves out.
3. The idea must be clear without a run: explain it with a labelled sample, then offer the working tool.
4. A run is a lasting record with its own address, not a moment that disappears.

## Accessibility & Inclusion

WCAG 2.2 AA, full keyboard use, reduced motion respected, and a text equivalent for anything drawn. Colour never carries meaning alone.
