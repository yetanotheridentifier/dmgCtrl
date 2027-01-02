# Sealed: AI Benchmark

A headless harness that plays many full games between two AI opponents and reports how they did. It
is the measuring stick for the whole AI effort: without it, "is this new AI any good?" can only be
answered by playing a few games by hand, which tells you almost nothing. It ships on its own and
changes nothing about the app.

## Why it can be trusted

The AI is a **pure function of the game state** (see the determinism notes in
[architecture.md](architecture.md)). Feed the same starting position and seed, and the same game
comes out every time, move for move. That is what makes a benchmark meaningful: if AI B beats AI A
55% of the time, the difference is the AI, not luck, because every source of randomness (the shuffle,
the opening dice roll, every in-game decision) is fixed by the run's seed. Re-run with the same seed
and you get identical numbers.

The built-in sanity check is **any AI against itself**. Both sides play the same deck, so it is a
mirror match and should be a coin flip. If the reported win rate sits on 50% (within its confidence
interval), the harness itself is unbiased and you can trust it to measure real differences. If it
drifted off 50%, something in the engine or the runner would be skewing results, and no later AI
number could be believed.

**Run this check at the precision you intend to measure at.** It is only meaningful against the
effects you care about: 840 games gives +/-3.4%, which cannot see a bias a third of that size. The
seat defect below was invisible at that width and obvious at 8400 games.

### Seats and first player both alternate

`bench/seating.ts` cycles **seat** and **first player** on independent axes, so neither advantage
settles on one side. Independence is the point: flipping both together is balanced but useless,
because only two of the four combinations occur and seat stays confounded with turn order.

This matters because it was wrong. Every harness used to pin `aiA` to the `player` seat, and an AI
measured against itself read a mean of **49.67%** across six seeds at 8400 games each, five of the
six below 50. It now reads **49.99%**.

The spread is the sharper evidence. A binomial at 8400 games has an expected standard deviation of
0.55 points; the corrected readings measure 0.59, while the old ones measured **0.30, tighter than
chance allows**. The seat was deciding more of the outcome than the games were.

**Every game run is seated by one runner** (`bench/gameRun.ts`), so a change to seating, or to how a
result is read from side A, reaches every mode at once. While each harness seated its own games, one
of them could keep a defect the rest had lost: a head-to-head still pinning `aiA` to the `player` seat
read 50.0%, 48.8% and 46.3% for self-play controls on three seed sets, pooling to **48.3%** where an
unbiased harness gives 50.

### The instrumented corpora balance the opening, not the seat

`--decisions`, `--terms`, `--lethal` and `--cost` sample differently from every mode above. They play a
mirror with **one** AI driving both sides, and record whatever the active player faces, so the unit is
a decision rather than a game and both seats are sampled by construction. `--sweep` plays the same
single-agent mirror, counting cards rather than decisions, and the same rule applies to it.

**`seating` therefore does not apply to them, and using it would be wrong.** It balances seat against
first player because two different agents are being compared and one of them would otherwise keep a
seat. Here there is no second agent: a seat asymmetry cannot accrue to anybody, because every
decision from both seats is counted.

**The first player is the one variable, and it is balanced across the whole corpus** by
`firstPlayerFor(index)`, indexed by the corpus-wide game number. Indexing within a deck balances
nothing at one game per deck, which is the default for `--terms` and `--lethal`, because the
alternation never reaches its second branch and every game opens the same way; it is also uneven at
any odd count, which `--decisions` (three) and `--sweep` (five) both are. Indexed across the corpus it
holds at any games-per-deck. Each mode prints how many of its games each side opened, so the balance
is visible rather than assumed.

Whether a decision is taken with the initiative or without it is a real property of a position, so a
corpus that only ever opens one way is a sample of half the game. Balancing it was measured across
three seeds on four `--decisions` figures under `greedy`: three moved by less than the seed-to-seed
spread, and how
often a side is fully walled fell about a point on every seed. **A single seed's decision rates are
therefore not evidence of a change on their own**, since the spread between seeds is the same size as
the effect: quote several.

### Every harness reports its win rate split by who moved first

Because seat and first player vary independently, every result already knows whether aiA moved first,
and each harness reports the rate **on the play**, the rate **on the draw**, and the **gap** between
them. `--matrix` reports it per deck as well, which is where it says something about the game rather
than about the bot.

Two properties hold everywhere it is reported:

- **The halves add back to the overall rate.** Only the on-play half is stored; the on-draw half is
  the remainder of the games and the wins, so the sub-rates cannot drift from the number beside them.
- **A half is half the sample, and a gap carries both halves' noise.** Every gap is quoted with a band
  (Newcombe's square-and-add of the two Wilson half-widths). This is where a gap read at a small size
  and believed would cost the most, because it looks like a property of the deck rather than an
  estimate.

`movedFirstForA` in `bench/seating.ts` is the single rule. `firstPlayer` names a **seat**, and aiA's
seat changes every other game: reading one without the other gives a split that is exactly inverted on
half the games, and inverted looks no different from correct.

Two consequences worth knowing when reading older numbers:

- **Differences are unaffected.** Anything measured as candidate-minus-control cancels the bias, so
  the tuning result (+0.62%) stands as recorded, and so does any A/B run against a matched control at
  the same seeds.
- **Absolute win rates against a reference are understated by roughly a third of a point.** For
  head-to-head numbers that predate the `runBench` fix, treat them as directional rather than exactly
  reproducible: the ordering stands, the decimals do not.

### Always run the matched control, and quote the paired difference

**Over the coverage decks, `beam-reply` against itself does not read 50%.** Two independent seed
blocks through the fixed `runBench`:

| seeds | games | win rate (A) |
| --- | --- | --- |
| 7717-7726 | 800 | 48.6% |
| 9001-9012 | 2,040 | 48.7% |

Pooled, 1,383 of 2,840 = 48.70%, which is 1.4 SE below 50 and **not individually significant**. Two
blocks agreeing within 0.1 points is suggestive, not conclusive, so treat the residual as open rather
than as an established bias. Draws do not explain it (one draw in 2,040 games) and no evaluation
weight can, because a control is the same bot on both sides and any weight change cancels.

**The baseline belongs to the schedule and the sample, not to a constant.** The generalisation harness
that `tune` runs through reads **50.4% ± 6.1%** over 252 self-play games on the same decks, where
`runBench` reads 48.70%. That interval contains the other reading, so at the precision measured the two
do not disagree. Both play through the one game runner (`gameRun.ts`), which seats, plays and reads a
game identically for every mode; what differs is the schedule. The generalisation harness plays every
deck the same number of times from one seed chain, and `runBench` plays a seed-offset run of decks, a
whole seating cycle each. A number carried from one schedule to another is still a different sample,
so it is no safer than a theoretical 50: measure the control on the schedule and seeds the arm is
measured on, which is what `--control` does.

**Read an arm against its own control, never against a theoretical 50%.** The size of this matters
more than it looks, because it inverts live results. The search tie-break over 2,040 games:

| read against | difference | verdict |
| --- | --- | --- |
| theoretical 50% | +1.1 | not significant |
| its matched control | **+2.35** | t = 4.94, df 11, **p < 0.001** |

Same games, opposite conclusion.

The paired form is also **immune to whatever causes the residual**, since it compares arm and control
on matched seeds, and therefore matched decks and shuffles. It removes deck variance, which dominates
on the coverage pool: across twelve shards the paired differences had a standard deviation of 1.65
points where the raw per-shard win rates spanned 44.7% to 54.7%.

**Keep games-per-shard a multiple of four.** `SEATING_CYCLE` is 4, so 170 games per shard leaves two
games covering only two of the four seat and first-player combinations. Arm and control carry it
identically, so a paired figure stays safe, but it is the same class of defect as the seat bias above.

`margin` is seat-relative (`baseDamage.opponent - baseDamage.player`), so it is negated when the
seats swap. `resultForA` owns that, because a wrongly-signed margin is silent: it still looks like a
plausible number.

### The deck population decides what can be measured at all

`--decks` chooses what a run plays over: `mirror` (the head-to-head's default), `coverage`, `lockout`,
`matchup` (the one-base-per-leader set `--matchups` plays, fixed whatever the seed), or the pair
`pool-built` and `pool-random` (below). All but `lockout` and `pool-built` deal both seats the same
list, so they stay mirror matches and deck strength cancels.

It is a parameter of every run that plays a population: the head-to-head (with `--shard` and
`--control`), `--generalise`, `--decisions`, `--terms` and `--lethal`. The last four default to
`coverage`, and each report names the population it read; `--terms` stores it with the run, so term
runs over different populations never pool. `--matchups`, `--matrix`, `--sweep`, `--cost` and
`--budget` build their own decks or replay a fixed corpus, and refuse the flag.

**`mirror` is one fixed deck of the first 30 aspect-matching units, and a term whose cards are not
among them cannot fire.** It then reports neutral, which is indistinguishable from a genuine null
result. Measured on that deck against the coverage decks:

| | mirror | coverage |
| --- | --- | --- |
| an Advantage token in play | **0.0%** | 20.7% |
| a shielded Sentinel in play | **0.0%** | ~2% |
| a Shield token in play | 18.1% | ~17% |

Shields are common there and Sentinels exist, but the two never coincide. Two terms were swept for
hours against a population that could not express them, and both returned the harness's own
identical-bot baseline rather than a measurement.

So: **before sweeping a weight, confirm its quantity actually varies in the population you are about
to run**. `--decisions` and `--terms` walk the coverage decks unless told otherwise, so their
prevalence numbers do not transfer to a `mirror` A/B; run them with the A/B's `--decks` to read the
population the A/B will play. Deck and seat are decoupled by playing each deck for a whole four-game
seating cycle: cycling decks per game would pin each deck to one seat whenever the counts share a
factor, and 44 decks against a 4-game cycle does.

The deck source is part of the shard run key when it is not the default, so a coverage run can never
pool with mirror results.

#### `lockout`: the one asymmetric source

A population in which the shielded-Sentinel lockout actually occurs. The `player` seat is dealt an
ordinary coverage deck, so the wall faces every deck in the coverage set, and the `opponent` seat is
dealt one fixed wall deck built the way a player builds it: Moff Gideon on a Vigilance base, Imperial
Sentinels from the first turn, self-shielding Sentinels in the middle of the curve (`Shielded` grants
the token on arrival, so the lane shuts with no combination and no intent), and Durasteel Plating,
Perserverance and Trexler Armored Marauder to put a Shield back after one is stripped.

**It is a list, not a generated deck.** A generated wall takes its filler from the generator, so it
moves whenever the card data or the generator does: correcting one printed cost took a Sentinel out of
three generated walls and halved the lockout rate they produced. A list does not drift. It still passes
the generator's legality, curve and rarity rules, so it is a deck someone would play.

It exists because the lockout is a **human strategy** and self-play never builds it. `--decisions --games 2
--seed 1`, 48 games a side over the same coverage decks:

**Measured with `blockedReach` at 0**, which is what the bot was before that term shipped. Read it as
what the population contains, not as what the current bot does: the whole point of the set is that it
holds the position, and a bot that can escape shows a milder version of it.

| `beam-reply`, `blockedReach: 0` | coverage | lockout |
| --- | --- | --- |
| a lane shut | 1.7% | **5.6%** |
| **rounds locked** | 0.6% | **11.9%** |
| longest lockout in one game | **1 round** | **3 rounds** |
| a strip was available | 41.1% | 44.6% |
| the bot took it | 7.8% | 10.8% |
| passed with an attack available | 64.5% | 75.8% |
| `blockedReach` live | 2.3% | 12.2% |
| ...of those, on a shut lane | 51 | **213** |

The shipped bot carries the term at 3 and reads the lockout column differently: strips taken **20.5%**,
a lane shut **5.2%**, rounds locked **5.8%**, longest lockout **2 rounds**, passed with an attack
available **63.0%**. It roughly halves the rounds spent locked and takes nearly twice the strips, but it
is still a partial escape rather than a solved position, which is expected.

Both columns are calibration, not just size. The coverage column reproduces the historical record (a
lane shut on about 2% of decisions, never lasting a full round), and the lockout column holds a lane
shut for several consecutive rounds: 3 here, and 3 to 5 across seeds when walked with `greedy`. The
filed play-tester game ran four.

**The sharpest line is rounds locked**, twenty times the coverage rate. The raw pass rate does not move
between the two populations (0.65 a game against 0.69), and the qualified figure, passing **with an
attack available**, separates them only modestly (64.5% against 75.8%), so neither pass line is the one
to read the lockout from.

That gap has already cost a real result. `blockedReach` was recorded as "invisible over ~2,500 games"
on the coverage decks, where the position it prices barely occurs; on eighteen locked boards from a
filed play-tester game the same term at an in-scale weight strips on 10 where the shipped bot strips
on 1. Note the term's **precision does not improve** here (42.2% of firings on a shut lane against
coverage's 54.8%); what this set buys is about five times the volume.

**Three properties of this source that are not optional to understand:**

- **An absolute win rate over it is meaningless.** The pairing has a favourite before either bot
  moves. Only a paired difference against a matched control on the same seeds can be read here.
- **It measures the benefit; `coverage` remains the non-inferiority gate.** A fix must show up on the
  wall decks and must not lose on ordinary ones.
- **Board-wide rates are roughly halved**, because the wall-holding seat contributes none of them. The
  duration figures (`rounds locked`, `longest lockout`) sample the `player` seat alone and so are
  read directly.

#### `pool-built`: measuring the deck builder

The one source that measures **decks rather than an AI**. Each run seed opens 64 sealed pools of one
set (ASH, or the one `--set` names, which joins the run key), and
from each pool side A is dealt the deck built as a player would (`buildDeckFromPool`, choosing its own
leader and base) and side B the pool's deck as it was built before the builder chose: a leader the pool
opened at random, the plain fill, no deliberate splash (`randomLeaderDeck`). The lists are **sided**: they
stay with their sides as the seats swap, so seat and first player are still balanced, and with the same
AI on both sides side A's rate is the built deck's.

Its `--control` changes the decks, not the AI: `pool-random` deals the random-leader deck to both sides
of the same pools (`CONTROL_DECKS` in `bench/decks.ts`), so the paired difference is what building added
on matched pools and shuffles.

```bash
npm run bench --prefix sealed -- --shard 10 --games 40 --seed 2125 --decks pool-built --control greedy greedy
npm run bench --prefix sealed -- --shard 10 --games 40 --seed 8125 --set LAW --decks pool-built --control greedy greedy
```

Ten shards of 40 games with `greedy`, arm and control, take about two minutes.

## Running it

```bash
npm run bench --prefix sealed -- [--games N] [--seed N] [aiA] [aiB]
```

Everything is optional:

- `--games N` how many games to play (default 100).
- `--seed N` the run's seed (default 1). The same seed reproduces the run exactly.
- `--record` keep every completed game as a replayable record. Off by default. See "Recording games"
  below.
- `aiA aiB` the two AIs by name (default `random random`). `aiA` plays the "player" seat, `aiB` the
  "opponent" seat. Registered AIs:
  - `random` rung 0, uniform.
  - `greedy` rung 1, one-ply with quiescent scoring. The reference most results are quoted against.
  - `greedy-baseline` a frozen early greedy, kept only as a fixed reference for tuning. Frozen in what
    it reads too: it scores on the whole state, so a move that draws is scored with the real card.
  - `greedy-flat` the live model minus quiescent scoring. Unlike the baseline it tracks every other
    evaluation change, which is what makes it a control for that one feature rather than a snapshot.
  - `beam` rung 2, own-turn lookahead at width 4, depth 3, assuming the opponent does nothing. Same
    weights and same chain handling as `greedy`, so `beam` against `greedy` isolates the search.
  - `beam-reply` rung 3, the same beam with the opponent's minimising reply at every level.
    **The deployed model**, and it beats `beam` 67.4% over three seeds.
  - `beam-reply-shared` the deployed model with the per-chain allowance removed, so one shared pool
    serves both chain resolution and the beam. The control for that change and nothing else, in the
    same spirit as `greedy-flat`, and it tracks every other change rather than being a snapshot.
  - `beam:WIDTHxDEPTH` or `beam:WIDTHxDEPTH:NODES` any other cell, so a sweep addresses the space
    without a registry entry per cell. The node form exists for one control: the budget is a safety
    rail, and a rail that fires has quietly become the real width and depth.
  - `reply:pessimistic` / `reply:selfish` two-ply: our move, the opponent's best answer, then score.
    The bare form is depth 1, which is this policy on its own; `reply:POLICY:WIDTHxDEPTH` combines it
    with the own-turn beam, and `reply:POLICY:WIDTHxDEPTH:NODES` sets the budget as well. A reply
    expands every legal answer at every level, so it drains the budget faster than a `beam:` cell of
    the same shape and the node form matters more here, not less.
  - `beam-lethal` / `beam-lethal:WIDTHxBEAMDEPTH:SOLVERDEPTH[:NODES]` the beam with a lethal override
    in front of it. Measured at **+0.8 points** and **not shipped**; kept registered so it can be
    re-measured. Outside the gate it returns exactly what `beam` returns, which is what makes an A/B
    between them one feature rather than two configurations.

    The two names carry **different node budgets**, and the difference is large enough to decide what
    a result means. The bare `beam-lethal` runs the flat shipped 4,000; the spec form scales as
    `max(4000, solverDepth * 4000)` unless the cell names a budget, so the same solver depth of 4 runs
    at 16,000 through the spec. Neither is enough for the solver to finish (see the rail below), so
    a cell that means to measure depth has to name its own `NODES`.
  - `beam-reply-unredacted` the deployed model still reading the two cards it deals itself at regroup.
    The control for the redaction, and the only way to ask whether that fix cost anything, since
    redaction is otherwise unconditional and self-play would measure nothing. Reading the real cards
    means searching the whole state, so it reads everything `beam-reply-omniscient` does, and that is
    the arm it differs from in the redaction alone.
  - `beam-reply-omniscient` the deployed model searching the whole state instead of its seat's view
    of it: the opponent's real hand, their face-down resources and both decks in draw order. **A
    control, for A/B only, and never an opponent to play against**: it is the only way to ask what
    playing fair costs, since the deployed model is otherwise always fair and self-play would compare
    it with itself. See "The search sees what its seat sees" in [ai-model.md](ai-model.md).
  - `beam-horizon` the deployed model allowed to play on past the round boundary, with the opponent's
    forfeited round modelled. Measured at **-3.72 points** over 2016 games at **1.84x** the cost, and
    **not shipped**; kept registered because the mechanism works even though the bot does not win with
    it, so the question is worth re-asking with the tail removed.
  - `beam-reply-upgrade-blind` the deployed model without the hostile-upgrade tie policy. The control
    for that fix, and the only way to name the pre-fix bot: the policy is a boolean on the limits with
    no suffix grammar, so an A/B without this entry compares the arm with itself and reports `sd 0.00`.
  - `beam-reply-stops-unpassed` the deployed model scoring a line that stops while the opponent has
    claimed on the mid-round board, instead of past the pass that ends the phase. The control for that
    change, for A/B only. See "Once they have claimed, every line ends in our pass" in
    [ai-model.md](ai-model.md).
  - `beam-claim-ties` / `beam-hold-ties` the deployed model always taking a tied initiative, and never
    taking one. A pair, because one arm alone cannot tell "claiming is underpriced" from "the tie is
    genuinely balanced"; the gap between them sizes what turn order is worth at the margin. Both only
    act on candidates still level after the second opinion, so neither can overrule the search.

  More join the list as they are built.

  Four suffixes compose with any of the above, so an A/B cell is a name rather than a registry entry:

  - `+WEIGHT=VALUE` rebuilds the bot with one evaluation weight changed, e.g.
    `beam-reply+blockedReach=0`. A new weight ships at zero and is swept upward, which needs two AIs
    differing in that weight and nothing else. **Zero is as useful as any other value**, and is how a
    shipped term's own control is named: `blockedReach` ships at 3, so `beam-reply+blockedReach=0` is
    the bot without it. An unknown weight is rejected rather than dropped.
  - `/tie=FIELD:VALUE[,FIELD:VALUE]` names the **second opinion** consulted when candidates tie for
    the lead, e.g. `beam-reply/tie=reply:null` or `beam-reply/tie=reply:null,depth:2`. Fields are
    `reply`, `width`, `depth` and `nodes`; only the tied candidates are re-searched, so this can never
    overrule a candidate that won outright. It fires on 32.0% of decisions and costs **+2.1%** per
    decision with a null reply, because a second opinion prices each root lower than the search that
    found the tie. Note that `depth:1` inherits the reply policy, so a genuinely one-ply second
    opinion is `tie=depth:1,reply:null`.

  - `/pass=N` charges N evaluation points against `pass` at the root, e.g. `beam-reply/pass=12`.
    Fractional and negative values are accepted. The shipped bot charges **8**, so `beam-reply/pass=0`
    is the pre-fix control and needs no registry entry.

  - `/horizon=cross:N[,tail:M]` sets how far past the round boundary a line may run, e.g.
    `beam-reply/horizon=cross:1,tail:0`. Zero is legal for both and has to be, since `cross:0` is the
    control arm for every question the suffix asks. `beam-horizon` fuses the two halves at
    `cross:1,tail:3`, where the 3 is a guess; the tail is most of that arm's 1.84x cost while the
    opponent's free run changes nothing measurable in 79% of claims.

    **A crossing-only arm is a diagnostic, not a shipping candidate.** For the claim decision the two
    halves are one change: crossing prices what a claim buys and the tail prices what it costs, so
    either alone is a worse model than neither. Use it to attribute the cost and to read the pass rate
    at `cross:0` against `cross:1`, not to ship.

  All four reject a typo loudly. A suffix that parsed to nothing would run the shipped bot under the
  candidate's name and report "no difference", which is the most expensive way a sweep can fail.

`OPPONENT_AI` in `src/config.ts` decides what the app ships, independently of any of this. The bench
takes its AIs by name on the command line and never reads it.

Examples:

```bash
npm run bench --prefix sealed                                  # 100 games, random vs random
npm run bench --prefix sealed -- --games 1000 --seed 42        # a big, reproducible run
npm run bench --prefix sealed -- --games 1000 greedy random    # measure the greedy AI
npm run bench --prefix sealed -- --decisions                   # where the evaluation has no opinion
npm run bench --prefix sealed -- --terms --games 3             # which weights can matter at all
npm run bench --prefix sealed -- --lethal --games 2 --depth 5  # what a lethal solver would add
```

`--lethal` sizes a lethal solver against the shipped beam. Its headline is **`beam missed`**, not
`lethal found`: a win the bot already plays is not headroom, and attacks-only lethal is closed form
rather than search. It also runs an exhaustive **oracle** against the pruned search on real
positions, since a pruned line makes the answer wrong rather than imprecise, and does so silently.

It scores **every gate in `GATE_VARIANTS` side by side on one corpus**. The solver runs ungated, so
an extra gate costs a predicate evaluation rather than another search: the whole table in one run
costs what a single variant costs, where six runs would each pay for the whole corpus. Read `COST A WIN`, which counts
positions a gate declines where a line existed *and the beam misses it too*. A variant is usable only
at zero, and the report says so on any row that is not.

**A short corpus cannot falsify a gate.** With few decks `beam missed` is zero, so `COST A WIN` is
structurally zero however reckless the variant. Size a gate on the full set.

**Read `time left`, not `skipped`.** Every other column counts decisions, and a gate that declines
many cheap positions looks dramatic while saving nothing: the shipped gate skips 40.8% of decisions
and 2.8% of the solver's work.

The solver has **two** limits, and a result is only about the one that bound last:

- `--depth N` how many actions deep it searches.
- `--solver-nodes N` how many positions it may visit before giving up. Absent the flag this scales
  as `max(4000, depth * 4000)`, which is the value every result recorded before the flag existed
  ran on.

**The scaled default is far too low to size a solver with.** At depth 4 against depth 2, both 4,000
and 40,000 nodes report the *deeper* search finding **less** lethal, which is impossible on depth
alone: the budget ran out first. Only around 200,000 does the curve go monotone. So any run left on
the default is measuring the node rail wearing a depth's name, and `--solver-nodes` is what lifts
it:

```bash
npm run bench --prefix sealed -- --lethal --depth 4 --solver-nodes 200000
```

The report's `solver depth / nodes` row prints the pair the run actually used, and it is worth
reading before any depth figure taken from that run. Both flags reject anything that is not a
positive integer, at parse time rather than part way through a run.

The same rail exists on the AI spec, which is addressed by name rather than by flag, so
`--solver-nodes` does not reach it. `beam-lethal:WIDTHxBEAMDEPTH:SOLVERDEPTH:NODES` names it there,
which is what lets a `--cost` sweep across solver depths compare depths rather than truncations:

```bash
npm run bench --prefix sealed -- --cost beam beam-lethal:8x3:2:200000 beam-lethal:8x3:4:200000
```

`--deck-count N` plays only the first N coverage decks. Absent the flag `--lethal` plays the whole
set, which is what every recorded run used, with the solver called ungated on every decision. Sizing
a rail takes a run per candidate budget per depth, and the full set is too large a unit for that.

**A small corpus under-reads the solver's cost by three to four times**, the same distortion `--cost`
carries, so size a budget on a short run and take the cost from a full one.

`--terms` re-scores every decision once per weight per perturbation, so it costs roughly 30 times a
plain pass: 3 games a deck is ~20 minutes and is plenty for rates of this size.

Recorded baselines (mirror deck, so purely AI skill): `random` vs `random` sits at 50% (the harness
self-check), and `greedy` vs `random` is ~100% over 1000 games, the one-ply scorer demolishing
uniform-random play. `greedy` against **itself** reads 50.4% ± 3.4% over 840 games, which is the
control every comparison against `greedy` rests on. `beam` against `greedy` is 60.0% over three seeds.

**A search config costs what it costs**, and `--cost` is how to find out:

```bash
npm run bench --prefix sealed -- --cost --games 200          # every registered AI
npm run bench --prefix sealed -- --cost greedy beam beam-reply reply:pessimistic:4x4:200000
```

Name as many AIs as the sweep has cells: they are timed in one process over one corpus, which is the
whole point. Splitting a sweep across invocations re-measures the baseline each time and gives up the
shared warm-up.

It times every AI over one **identical** corpus of real decision states, collected once with a fixed
driver before any timing starts. **Ratios travel between machines; absolute milliseconds do not**,
since they depend on the box and on which positions the corpus holds, so the report divides by
`greedy` rather than leaving the reader to.

**Use at least ~200 states, and distrust a small run entirely.** The corpus is filled game by game, so
a small one is nothing but openings, where few units are in play and every search is cheap. At 30
states a depth-3 minimax measured **5.8 ms/decision**; at 200 states the same configuration measured
**142.6 ms**. That is not noise, it is a different question being answered, and note it distorts the
**ratios** as well as the absolutes, because a shallow and a deep search converge when there is
nothing to search. Filling from a wider spread of decks rather than consecutively would reduce this
and is worth doing before the next large sweep.

**200 states is only three games.** A game contributes every decision in it, so the corpus is far
coarser in games than its state count suggests, and the readout prints both alongside how many of
those games each side opened. That coarseness is the reason the openings alternate by deck rather than
by game: with three games there is no finer grain available.

Do **not** take a per-decision cost from a bench wall clock. A game's clock includes the opponent's
cheap decisions and the engine's own work, which diluted the same ratio to 12x when it was really 34x,
and made a 200 ms search look like 42 ms. Both errors cost real time before this mode existed.

To estimate how long a run will take, scale a **comparable measured run** by the cost ratio rather
than multiplying a per-decision figure by a guessed decision count. Be sure the anchor really is
comparable: mistaking a `beam` vs `greedy` run for `beam` vs `beam` halves its average cost per
decision and throws the estimate out by two.

Measured over 200 states: `greedy` 1.9 ms, `beam` 61 ms (33x), `beam-reply` 130 ms (70x),
`reply:pessimistic:4x4:200000` **1495 ms (802x)**.

### Long runs: `--shard`

```bash
npm run bench --prefix sealed -- --shard 12 --games 800 --seed 4880 beam-reply beam-reply-shared
```

The bench is single-threaded, so a run that would take 58 or 416 core-hours takes a fraction of that
in wall clock. This is why the AI work needs no cloud compute: the experiments were never large, only
serial.

**Size a run from a measured run, not from core-hours.** `nproc` reports 16 but the machine is 8
physical cores with hyperthreading, so twelve shards each run at roughly two thirds speed and the
effective parallelism is about **7.3x**, not 12. Core-hour arithmetic put one run at 5.4 hours and it
took 8.8. The usable anchor is **9600 games of a 0.252 s-per-decision matchup in 8.8 wall hours at 12
shards**; scale by the combined per-decision cost of the pair being compared.

**Check memory before a long run at a new configuration.** A `beam-reply` shard holds about **365 MB**
resident, against ~53 MB for a `greedy` one, so twelve shards is ~4.4 GB of 7.8 GB: stable, but with
roughly 600 MB free and lightly into swap. Cores used to bind and memory did not; both do now. Run a
short job first, read per-worker RSS, and reduce the shard count above ~500 MB a worker. A deeper
search holds a larger frontier per root and should be expected to want more.

**`--games` is per shard, and the wall clock is set by that rather than by the total.** `--shard 10
--games 80` plays 800 games, and takes as long as one shard needs for 80. Reading it as the total
turned a 30-minute estimate into 4.3 hours.

**`--control` doubles a shard's wall clock.** It runs two full passes, the arm and then the control on
the same seeds, so a shard sized from the anchor below takes twice as long as the number suggests. A
run at 168 games a shard, chosen because the anchor says results land inside two hours, took four hours
and lost 71% of its games to an interruption that a correctly sized run would have banked through.
Halve `--games` for a `--control` run.

**The memory ceiling caps the wave width, not just the shard count.** At ~365 MB a `beam-reply` worker,
24 concurrent want ~8.8 GB against 7.8 GB. More games therefore means more waves at 12 shards rather
than more workers: run `--shard 12`, then the same command at `--shard 24`, which banks the first
twelve and plays only the new seeds. Concurrency stays at 12 and the paired test gains degrees of
freedom, which tightens the interval slightly for the same total games.

**Shard size also decides what an interruption costs.** Every shard starts at once and writes its
result only when it finishes, so `--games` is the only banking granularity there is. A run says how far
along it is from its first minute, but that is visibility rather than safety: nothing is **recoverable**
until shards begin landing. At 168 games a shard the first results land inside two hours; at 2,000 they
land at the end of a 20-hour run, and anything that kills the run before then loses all of it. A
24,000-game A/B was lost exactly that way at 7h50m. **Size the shard to land within an hour or two, and
buy more games by adding shards rather than by lengthening each one** (see waves, below).

**Keep `--games` a multiple of four.** Seat and first player cycle on independent axes with a period of
`SEATING_CYCLE = 4`, so a remainder leaves a tail of games covering only some of the four
combinations. A pre-flight check warns and names the two nearest safe values. It biases an arm and its
control identically, so a paired figure survives it, but it is the same class of defect as the seat
bias that made self-play read 48.3%.

Shards split by **seed**, not by dividing one seed's games. Every shard is therefore a valid
standalone run, exactly like the existing three-seed results, and the per-shard column is worth
reading: a finding that holds across independent seeds is far stronger than one long run, and a shard
disagreeing with the rest is a signal rather than something to average away.

### Sharding the matchup matrix

```bash
npm run bench --prefix sealed -- --matrix --shard 10 --games 10 --seed 42 beam-reply
```

`--matrix` alone still runs serially. With `--shard N` the parent spawns N children, each told only
`--shard-index K --shard-count N`, and each **deals itself every Nth pair**. The parent never hands
over a pair list: 1,378 pairs do not fit on a command line, and self-dealing keeps every child
independently re-runnable.

**Dealt round-robin, never sliced.** The enumeration is `for i, for j >= i`, so a contiguous split by
`i` would give the first shard 52 pairs and the last one a single pair, and that shard alone would set
the wall clock.

**A sharded matrix is identical to a serial one, cell for cell.** Each pair's games are seeded from the
pair (`pairSeed(base, i, j)`) rather than from a single seed advanced as the loop goes, so a pair plays
the same games wherever it runs. Verified at full size: 72 decks, 5,184 cells, zero differing. Without
per-pair seeds a child playing every Nth pair would play different games and no sharded result could
ever be checked against a serial one.

**The same decks, too.** Each child builds its own deck set, so the parent and every child build it
from `--seed` in one place, and each payload carries a `deckSuite` fingerprint of the decks it played.
A payload whose fingerprint differs from the parent's is refused, like one from different code. Labels
cannot catch this, because every suite has the same leader and base pairings: a four-suite run whose
children built the default seed merged cleanly as one suite played four times.

A child writes its cells and saves nothing; only the merged run reaches the database. **If any shard
fails, nothing is saved at all**, because a partial matrix is indistinguishable from a whole one with
quiet gaps, and every row and leader average read off it would be wrong without saying so.

**Each shard is banked as it lands, and re-running the identical command plays only what is missing.**
Banking a shard's payload and saving a merged matrix are separate decisions, so resumption costs the
guarantee above nothing: a re-run after a crash at hour 20 of 23 replays the outstanding shards rather
than all of them, and still saves nothing until the matrix is whole. The merge also checks itself,
refusing a set of parts that is short of `N*N` cells or carries the same cell twice.

**The shard count is fixed for the life of a matrix run**, which is the one place the matrix and the
head-to-head differ. A head-to-head shard is a seed, so re-running at a larger `--shard` extends the run
and the count is deliberately excluded from its key. A matrix child deals itself every Nth pair, so the
count decides which pairs it plays: `matrix-0.out` from a ten-shard run holds a different set of pairs
than shard 0 of an eight-shard run, and merging the two would give duplicated cells and silent gaps.
Re-running at a different count is **refused**, naming the count the run was started at.

A matrix run appears in `--status` like any other, labelled `matrix <model>`, with the same heartbeats
and the same banked-versus-in-flight split.

### The matched control: `--control`

```bash
npm run bench --prefix sealed -- --shard 12 --games 168 --seed 9001 --decks coverage \
  'beam-reply/tie=reply:null' beam-reply --control
```

Runs the arm, then runs **`aiB` against itself** on the same seeds, the same games per shard and the
same decks, and reports the **paired difference with its `t`** as the headline. The control gets its
own run directory, so it banks and resumes independently. A deck comparison (`--decks pool-built`)
plays its control on its own control decks (`pool-random`) instead, since there the decks differ and
the AI does not.

**Use it for every A/B.** Reading an arm against a fixed 50% inverts results:

| the same 2,040 games, read against | difference | verdict |
| --- | --- | --- |
| a theoretical 50% | +1.1 | not significant, abandon |
| its own matched control | **+2.35** | t = 4.94, 11 df, **p < 0.001** |

Pairing by seed is what makes it sharp rather than merely correct. A seed fixes the decks and the
shuffles, and deck variance dominates the coverage pool: raw per-shard rates spanned 44.7% to 54.7%
while the paired differences had a standard deviation of 1.65 points. It is also immune to whatever
causes the sub-50 baseline, because both sides carry it equally.

Significance is judged against a **tabulated** two-sided 5% critical value rather than a computed
p-value. Shard counts are small (ten and twelve are typical), which is exactly where the t
distribution departs most from the normal, and an approximation that is slightly generous there would
flatter every marginal result this exists to judge.

### The evidence store

`--control` writes the comparison to `bench-results/bench.db` as **one `experiments` row** plus its
per-shard pairs, and `--history <substring>` reads them back:

```bash
npm run bench --prefix sealed -- --history 'tie=reply'
```

**The comparison is the unit of evidence, not the run.** The store previously held runs only, which
meant that of a completed tie-break experiment the pooled rate was in no row (each shard is its own
`runs` row and the pool was computed and printed), the control was twelve rows nothing marked as a
control, and the paired difference that settled it was nowhere at all. A store that logged runs more
diligently would have kept the misleading number and lost the decisive one.

The per-shard pairs are kept because **conclusions get revised on the same games**, so a stored
experiment that cannot be re-analysed is a screenshot.

`runs` also carries `decks` now. Its absence was a correctness hole rather than a missing field: a term
whose cards are not in the mirror deck reports neutral there while firing on coverage, so two
populations must never read as comparable. Existing databases are migrated by an idempotent `ALTER`,
since `CREATE TABLE IF NOT EXISTS` cannot add a column.

### Watching a run: `--status`

```bash
npm run bench --prefix sealed -- --status
```

Read-only, and safe at any time: it starts nothing. Per run it reports shards done of total, games
banked of total, games still in flight, **measured** seconds per game, and a projected finish, all from
files already on disk.

**Banked and in-flight are separate figures and are never added together.** Banked games are the ones
that survive a crash, which is the question that matters at hour 20 of a 23-hour run; in-flight games
say the run is moving and how fast. The 24,000-game run that was lost had played roughly half its games
and banked none of them.

The rate comes from a landed shard where there is one, since that measures a whole shard rather than a
prefix of one, and from the running shards otherwise. A reading taken from a running shard is marked
`(in flight)`, because a prefix and a whole shard are not the same claim.

Every run also rewrites `bench-results/STATUS.md` as each shard lands, so a long run can be watched
from an open editor tab rather than by asking.

**An incomplete run is labelled `PARTIAL` and shows no pooled rate.** A subset of shards looks exactly
like a finished run, and both of us have drawn a conclusion from one. The completeness of a run cannot
be inferred from its result files either, because `shardRunKey` deliberately excludes the shard count
so a run can resume at a different one, so each run writes a `run.json` manifest at launch and that is
what makes "9 of 12" knowable at all.

A shard counts as done only if it is this run's: within the seed range, stamped with this build, exited
cleanly, and having played something. Those are the same four conditions `pendingSeeds` uses to decide
what to re-run, and they must agree, or progress would show a run as further along than a resume would
find it.

**Pooling sums the games; it never averages the rates.** An unweighted mean is correct only when every
shard completed the same number of games, and shards drop games, so the mean would silently
over-weight whichever shard lost the most. Summing is also the only way to get one interval over the
whole run instead of a mean of twelve wide ones.

### Watching a run, and resuming a broken one

Each run gets a directory named after what defines it, holding a log, a heartbeat and a result per
shard:

```
bench-results/shards/<aiA>__vs__<aiB>__g<games>__s<seed>/
  run.json           the manifest, written before the first child starts
  seed-4910.log      written as the shard runs
  seed-4910.progress how many games it has played, rewritten about once a minute
  seed-4910.json     written the moment it finishes
```

**A running shard reports its progress in a heartbeat file.** Its log still stays empty until its games
are done, because it prints its report and nothing before, so the log is not the channel. The heartbeat
carries counted games and two timestamps, which is what gives `--status` a measured rate at any shard
size within one game of a run starting.

**The heartbeat carries no win rate, deliberately.** A partial run showing a rate is the mistake the
word `PARTIAL` exists to block, and the cheapest way to keep that guarantee is for the in-flight
channel to have no rate in it to show.

It is written on a clock rather than every N games, because a `beam-reply` game takes about 35 seconds
and a `greedy` mirror game takes milliseconds, so a count would be either silent for an hour or
thousands of writes a second depending on the mode. The real cadence is **`max(a minute, one game)`**,
since it is only ever written on a game boundary: at 35 seconds a game it lands every other game, and
on a fast mode it lands once a minute.

**A minute is chosen for resolution rather than for cost.** The interval bounds one thing only, how
stale a `--status` reading can be, since the first write is never throttled and the rate is a
cumulative average that a late write delays rather than biases. The runs being watched are 30 minutes a
shard at the short end and 20 hours at the long one, and a minute resolves both finely.

It is deleted the moment its shard lands: a heartbeat's existence is the whole of "this shard is still
running", so one left behind would report banked games as still outstanding.

**A heartbeat that has stopped moving reads as `STALLED`**, which is what separates hung from slow. The
threshold scales with the shard's own measured game time rather than being a constant, since a
heartbeat is only written on a game boundary and a search deep enough to take ten minutes a game would
trip any fixed timeout. Its five-minute floor is also **what bounds the write interval**: an interval
anywhere near the floor would report healthy shards as hung, silently, so the 5x margin between them is
pinned by a test rather than left as a coincidence.

**Re-running the identical command resumes.** Completed shards are skipped, failed ones repeat, and
the run announces `RESUMING: N shard(s) already complete`. A shard counts as done only if it exited
cleanly **and played games**, because a process killed for memory can exit zero having completed
nothing, and treating that as finished would quietly shrink the pooled total.

The shard **count** is deliberately not part of the run's identity, so an interrupted run can be
resumed with fewer shards (memory pressure being the obvious reason) without orphaning its results.

**A resumed run pools every shard, banked and fresh alike.** This is worth stating because getting it
wrong is silent: the first implementation dropped the banked results, so a resumed run reported a win
rate over only the shards it had just re-run, with a plausibly wider interval and no indication that
anything was missing. `mergeShardResults` is a separate tested function for that reason.

**Take a long measurement in waves.** Because the shard count is not part of the run's identity,
re-running with a **larger** `--shard` banks what is already done and plays only the new seeds,
extending the run rather than restarting it:

```bash
npm run bench --prefix sealed -- --shard 12 --games 168 --seed 9101 beam-reply beam-reply   # wave 1
npm run bench --prefix sealed -- --shard 24 --games 168 --seed 9101 beam-reply beam-reply   # wave 2
```

Wave 2 announces `RESUMING: 12 shard(s) already complete, 12 to run` and pools all 24, the
first-player split included. Each wave costs the same wall clock as the first, and a crash costs one
wave rather than the run.

**`--games` and `--seed` must stay identical between waves.** Both are part of the run key, so
changing either starts a separate run and silently leaves the earlier work unpooled, which looks like
a fresh run rather than like a mistake. Only `--shard` changes.

### Mechanics that broke the first time

- **Children run `tsx src/bench/main.ts` directly, not `npm run bench`.** The npm script regenerates
  `src/buildIdentity.ts` first, and a dozen processes rewriting one module while others import it is
  a race that eventually reads a half-written file.
- **The database had to be made safe for concurrent writers.** With the defaults, twelve concurrent
  three-game runs lost **six of them** to `SQLITE_BUSY` at the final save, after the games had been
  played. See "Where results go" below.

Shards run under `nice`, so interactive work keeps priority. Expect the test suite to be slow while a
run is going, and treat a timeout-only failure then as contention rather than a regression.

### Is the node rail firing? `--budget`

```bash
npm run bench --prefix sealed -- --budget --games 200 beam beam-reply beam:4x3:200000
```

A cell whose budget runs out is measuring the rail rather than the width and depth in its name, and
that has cost a real result before: a depth screen reported depth 4 as **worse** than depth 3 purely
because the rail truncated it, and lifting the rail reversed the finding. So any sweep over depth or
width carries a raised-budget control cell, and this mode says whether it was needed.

**A wall clock answers this question wrongly.** Raising `nodes` from 10,000 to 200,000 costs ten times
as much per decision at depth 3, and also at depth 1 where the beam expands nothing, which reads as a
search being cut short everywhere. Measured, the rail fires on **4.0%** of decisions for `beam` and
**8.5%** for `beam-reply`. The tenfold cost is a heavy tail: a few positions with an enormous choice
fan-out expand to fill whatever budget is offered.

The **chain / beam split** is the part worth acting on. Both draw on one pool and the chain takes 80%
to 98% of it, so raising the rail buys cost and no lookahead: across a twentyfold rise the beam's own
spend goes 128, 130, 135 while the chain's goes 510, 2108, 6885. Where the rail does fire it is
starving the search at exactly the complicated positions, and the candidates left over are scored
half-resolved.

Use at least ~200 states here too. The corpus is filled game by game, so a small one is all openings,
where the budget is never troubled and every cell reports 0%.

Note the `--` after the script name: it tells npm to pass the flags through to the bench rather than
eat them itself.

## Running a long sweep unattended

Validation runs are hours long, so they outlive a terminal, a session and sometimes the machine.
Three conventions, each of which exists because its absence cost a run.

**Detach properly.** `setsid npm run bench ... > log 2>&1 &` per job, from a script. A job tied to a
terminal dies with it.

**Make it resumable, and know the granularity.** A driver script skips any log already ending in a
`wall clock` line, so a restart costs one job rather than the set. It is **per job, not per game**: an
interrupted 3-hour run restarts from game 0. That is the wrong granularity for the longest runs and
worth improving if they get longer.

**Never write a waiter that matches itself.** This is the one that bites:

```bash
while pgrep -f "tsx src/bench/main" > /dev/null; do sleep 60; done   # WRONG: never exits
while pgrep -f "[t]sx src/bench/main" > /dev/null; do sleep 60; done # correct
```

`pgrep -f` searches full command lines, and the waiter's own command line **contains the pattern**, so
it matches itself and waits forever. The bracket makes the pattern not match its own text while still
matching the target. A whole night's queued work was lost to this: the jobs it was waiting for had
finished, and it never noticed.

**Sleep does not stop a run, but it does corrupt the clock.** A suspended process resumes exactly
where it was, so nothing is lost or repeated. But a bench `wall clock` comes from `Date.now()` and so
includes the suspended time: runs have reported 6.9 and 15.4 hours for 2.3 hours of compute. Win rates
are unaffected, because the harness has no wall-clock timeout by design (see the seat and determinism
notes above). **Treat a wall clock spanning an overnight gap as unusable and the win rate as fine.**

## Reading the output

```
dmgCtrl AI bench  (engine b355)
random vs random   1000 games   seed 42

  win rate (random/A)   : 48.5%  ± 3.1%   (45.4% – 51.6%)
  draw rate             : 1.9%
  base-damage margin    : +0.3   (A's view)
  game length           : 11.4 rounds avg
  throughput            : 21,283 moves/s   (135,162 moves)
  completed / dropped   : 1000 / 0
  wall clock            : 6.4s

  ✓ clean run
```

- **engine** the commit the run was measured under, git-derived and unique. Every result is only
  comparable to others from the same engine, so it is stamped on every run and stored in the
  database. A **`-dirty`** suffix means the tree had uncommitted changes, so the run belongs to no
  commit and is not reproducible from one. See the build identity section in
  [operations.md](operations.md).
- **win rate (± confidence)** how often seat A won, over completed games. The `±` is the margin of
  error (a 95% Wilson confidence interval): the true win rate is very likely within that band. **More
  games shrink the band.** At 1000 games it is about ±3%; at 20 games it is ±20%, which is too wide to
  conclude anything. This is the number to watch when deciding whether one AI really beats another:
  they differ for real only when their bands do not overlap.
- **base-damage margin** the average difference in damage dealt to the two bases, from seat A's view.
  Near zero in a mirror, as expected.
- **game length** average rounds per game. A sharper AI that trades well tends to end games sooner.
- **throughput** moves resolved per second, and the total. This is the early-warning gauge for when
  in-browser AI will need a background worker: a lookahead AI does far more work per move than
  `random`, so watch this fall as the AIs get smarter.
- **completed / dropped** how many games finished versus were abandoned (see below).
- **clean vs PROVISIONAL** a run with any dropped game is flagged provisional, prints the failing
  seeds, and the command exits non-zero, so a dirty result can never be quoted as clean.

## When a game is dropped

The harness must survive engine defects without wedging or silently corrupting a run. A game is
**dropped**, not counted, for one of four reasons:

- `stuck` an AI had no legal move while the game was still live (usually an engine hang).
- `threw` choosing or resolving a move threw an error.
- `nonterminating` the game exceeded the move ceiling (a cycle that never ends).

There is deliberately **no wall-clock reason**: a drop decision that consults the clock makes a result
depend on machine load. See the note above `stepCeiling` in `bench/selfPlay.ts` for what that cost.

Each dropped game is written to `bench-results/failures/` as a **replayable fixture**: the starting
position plus every move, in the exact `{ initialState, moves }` shape the bug-replay harness
(`src/test/helpers/replayReport.ts`) already reads. Drop that file into `src/test/fixtures/reports/`,
replay it, and step through to the exact move where things went wrong, then file it as a bug. This is
how the bench found and pinned two real hangs during its own construction.

The sweep, the generalisation diagnostic, the head-to-head and the **matrix** all write them, with the
one writer in `bench/reports.ts`. A matrix drop is written by the child process that played it, and the
payload it hands its parent names the file rather than carrying the game, so the merged run records
each drop's cell, seed, reason, the error message for a `threw`, and its fixture's path. The readout
groups the drops by reason and message, most frequent first. A fixture from a set other than ASH
replays with that set's cards passed as `extra`, under the ids its games played reprints as
(`replay(fixture, sweepPool(poolFor(['HMW'])))`); `REPORT_CARDS` holds them for a kept report.

**Load it with that harness, never by parsing the JSON.** `cards` is stripped when a fixture is
written and the harness rebuilds it from the ASH snapshot on load; a hand-rolled loader throws on the
first move, inside `defeated`, for reasons that have nothing to do with the bug being chased. Code
outside the tests that replays a game uses what the harness is built on, `withCardDb` and
`replayStates` in `src/engine/replay.ts`, and brings its own card data.

**A fixed engine can make an older report unreplayable**, because its moves answer the position the
defect produced. `replayUpTo` stops before that point. `replayWith` and `replaySteps` take inserts,
actions applied just before a given move, to play past it: `pickTrigger` answers an ordering question
the reporter was never asked, and `missingTurn` fills in a pass where a turn-order defect once gave
one player two actions in a row. Each move carries `by`, so the first move whose `by` differs
from `activePlayer` is where a replay has drifted.

**So can a card registered after the report was recorded.** A card that did nothing when the game was
played may now raise a choice the recorded moves never answer, long before the moment the report is
about. Where that card's new behaviour is beside the point, `withInertCard` replays the report with an
inert copy in its place: the same printed card under a new id nothing has registered.

**So can a prompt the reporter was never shown.** A report recorded while only a card played from
hand asked what else pays has no answer for the paying step a player holding a Credit token or a
paying unit meets in front of every other cost. `withPayingStepsAnswered` rewrites the report with
Done added wherever a step is waiting and the next recorded move does not answer it, which is what
that player in fact did (those costs were paid with resources). Move indices after the first added
move shift by the number added before them.

**A `threw` is not necessarily in `resolve`.** A move is appended to the record *before* it is
resolved, so a throw inside `resolve` leaves the offending move last. If every recorded move replays
cleanly, the throw is in the AI **choosing the next move**: replay to the end, then call the AI on the
result.

## Coverage sweep: whole-pool fuzzing

The default bench plays one fixed deck, so it only exercises the ~30 cards in that deck. The
**coverage sweep** plays across a generated set of legal, realistic decks whose union touches **every
card in the pool**, turning the bench into a fuzzer over the whole pool:

```bash
npm run bench --prefix sealed -- --sweep [--set SET[,SET ...]|all] [--games N] [--seed N[,N ...]] [ai]
npm run bench --prefix sealed -- --sweep --format premier|eternal|chaos [--games N] [--seed N[,N ...]] [ai]
```

`--format` names a format whose decks mix sets (see "Formats that mix sets" below). `--set` names the sets the pool is drawn from: ASH when absent, `all` for every sealed set (see
below). `--games` is games *per deck* (default 5); `ai` defaults to `random`, which is fast and pokes card
interactions broadly (the best bug-finder). It reports the coverage numbers below and any dropped
game, writing each as a replayable fixture. A drop here is a **finding**, a hang or throw in some
card, not a failure of the sweep.

### Decked, drawn, played: three different claims

A card being in a deck is availability, not evidence. It can sit in every deck of the sweep, never be
drawn, and prove nothing about itself. The sweep therefore reports three numbers, and card
implementation work rests on the third:

- **cards decked**: deck-able cards the deck set includes. ASH's 264 cards are 18 leaders, 8 bases
  and 238 deck-able, and the generated set includes all 238.
- **cards drawn**: of those, how many reached a hand.
- **cards played**: how many were actually played. Cards decked but never played are **listed by id**
  rather than summarised, so a stubborn one can be chased.

Leaders and bases are counted apart, because both are in play from the first turn. Folding them in
would credit two free cards per deck. A leader is reported as deployed only when it actually
deploys, which is the only way its deployed side runs, and a leader that never deploys is listed by
id, as an unplayed card is. A leader that flips instead of deploying (TWI_017 Chancellor Palpatine)
is always on that list; its faces are evidenced by unit tests and by whole games that substitute it
in (`oneOffCards3.test.ts`), as a base is.

**The base count is availability and nothing more, and it is thin.** One base is chosen per deck, so
the eight-set sweep plays 32 distinct bases out of the 85 the sets print, and it reports no figure
for a base ability being used. A base ability is therefore evidenced by its unit tests, and by a run
that substitutes the base into coverage decks, rather than by the sweep.

An uncovered card is **not** a failure and does not affect the exit code. It is a fact about what the
run reached. Dropped games are the failure signal.

### Several seeds beat a longer run

`--seed` takes a list. Every deck plays `--games` games under each seed, and coverage is the
**union** across them:

```bash
npm run bench --prefix sealed -- --sweep --games 5 --seed 42,43,44
```

This is the shape to use, because tail coverage is **seed-luck rather than run length**. One game a
deck plays 207 of 238 cards (87%); five plays 237 (99.6%); and raising it to 40 still leaves one card
on seed 42 while covering everything on seed 99. Five games across three seeds reaches **238 of 238
in 630 games and about five seconds**, which is the sweep worth standardising on.

Each seed is an independent chain, so adding one extends the evidence instead of reshuffling what the
earlier seeds did, and the seed list is printed and reported so any result can be reproduced exactly.
The deck set itself is generated once from the first seed: regenerating it per seed would change
which cards are decked at all, and the union would no longer measure one pool.

If a card still resists, chase that card rather than raising the counts. `uncovered` names it, sorted
by set and then by collector number as a number, so `TS26_3` sorts before `TS26_10` rather than after
it as a plain string sort would have it.

### Several sets: one set per deck

A pool can span several sets, because card tickets are cut by mechanic and a mechanic's cards are
spread across every set. **Each deck still draws on one set.** A sealed pool is opened from one set,
so `buildCoverageDecks` covers a multi-set pool set by set and no deck mixes them. Decks that do mix
sets are built under a format of their own, below.

**A reprint plays as the card it is.** A card reprinted in another set keeps its own id in the
fixture, and the engine implements it under one id (`data/reprints.ts`). The sweep plays each deck
through `engineDeck`, which collapses the other printing onto that id as the app does when it
hydrates a deck, and files the printing's row in the card database under it (`sweepCardDb`; when the
pool also holds the implemented card's own row, that row wins). Coverage is still **reported under
the printed id**, so a printing is decked, drawn and played in its own right. A dropped game's
fixture holds the engine's ids, so replaying one needs the implemented card's set in `extra`.

Sets are resolved into one canonical order (the setup panel's), so a run depends on which sets were
named rather than on how they were typed: the order decides which decks play first, and so which
games open on which seat.

**Sets under 150 cards are not swept.** The generator cannot fill a 30-card deck from one: IBH's 51
cards built a coverage deck of 3 cards, and its games ended almost at once. `all` leaves them out and
naming one is refused with its card count. The rule is a count rather than a list, so a small product
released later is left out without anyone adding it, and a large product not designed for sealed is
swept anyway: IC27, at 194 cards, is a sealed set. `coverageDecks.test.ts` asserts every sealed set
builds only rule-satisfying decks, with one named exception: on a base sharing the leader's own aspect,
IC27's pool is too thin to keep three decks inside the 40-50% alignment split.

Over the nine sealed sets, `--set all --games 5 --seed 42,43,44` is **214 decks and 3,210 games with
none dropped, playing 2,094 of the 2,098 decked cards** (161 of 162 leaders deployed) in about 25
seconds. Which few go unplayed moves with every card that lands, because a new ability changes the
course of the random games; the count of them, not their names, is what stays small. HMW alone is 25 decks and 375 games, playing 238 of its 238 units, upgrades and events.

### Formats that mix sets

`--format` builds the sweep's decks for a named format, which brings its own sets and rules
(`bench/formats.ts`), so it is refused alongside `--set`. It applies to the sweep only.

| format | sets | decks |
| --- | --- | --- |
| `sealed` (default) | those `--set` names | 30 cards, each deck from one set |
| `premier` | the sets in rotation, IC27 and IBH | 50 cards, constructed |
| `eternal` | every set | 50 cards, constructed |
| `chaos` | every sealed set | 30 cards, from six packs of six different sets |

The rotation is the `rotation` group in `data/implementedCards.ts`, so Premier follows it when a set
moves. Suspended cards are not modelled: a suspension is temporary, and the card still has to work.

**A card is one card however many sets print it.** The format's pool (`formatPool`) holds each card once,
under the id the engine implements, so a deck's copies are counted by card and coverage is reported by
card rather than by printing. What makes two printings the same card is the name and subtitle
(`cardIdentity`), not `data/reprints.ts`: that table joins only the reprints with ability text, and about
40 cards without any are printed in several sets. A card is legal when any printing of it is in one of the
format's sets.

**Constructed decks have their own rules** (`constructedRules` in `deckgen/rules.ts`): 50 cards, moved by
a base that changes the deck size; three copies of a card, or the number the card itself allows; no rarity
mix and no alignment split, since nothing was opened; and a looser curve. The curve is a judgement about
a playable deck rather than a rule of the game. These decks cover every card of the format.

**Chaos decks do not aim at coverage.** There is one per leader, each from its own pool
(`openChaosPool`) built as a player would, so what they reach is whatever was opened.

With `--games 5 --seed 42,43,44`, Premier is 118 decks and 1,770 games playing 1,582 of 1,589 cards,
Eternal 180 decks and 2,700 games playing 2,260 of 2,264, and chaos 170 decks and 2,550 games playing
1,628 of the 1,630 it decks. Each takes under two minutes. **Constructed decks reach boards sealed ones
do not**, above all a second copy of a unique card played onto the first.

A dropped game replays with the format's pool: `replay(fixture, formatPool('premier'))`.

### The card pools: `--fixture`

Every set's cards are bundled as a fixture (`src/test/fixtures/<set>Set.json`), so a sweep never
needs the network and is reproducible from its seed and set list alone. They are written from the
card API:

```bash
npm run bench --prefix sealed -- --fixture LAW SEC     # or --fixture all
```

A fixture holds Normal printings only, one row per card within a set, no tokens, and only the fields
the engine reads. The set search wraps aspects and traits as `{ S: value }`, which `fromSearchRow` in
`data/cards.ts` unwraps: the same rule the app's set import and printings index use. `benchSetPools.test.ts` checks every fixture's counts against the per-set totals the setup
panel shows. A new set needs its import in `bench/setPools.ts` and its totals in
`data/implementedCards.ts`, and that test fails until both are there.

**A set swu-db has not finished serving can be filled from api.swuapi.com** with `--fill-swuapi`,
on `--fixture` or `--triage`:

```bash
npm run bench --prefix sealed -- --fixture IC27 --fill-swuapi
```

Every row swu-db serves is kept exactly as it is, and only the cards it lacks (matched by set and
number) are added, converted by `fromSwuApiRow` in `data/cards.ts` into swu-db's shape: padded
numbers, traits in capitals, an upgrade's modifiers as its Power and HP, and resource costs as
`C=N`. swu-db stays the source of record because the two disagree on some cards they both serve: on
IC27, a subtitle, one unit's HP and the spelling of C-3P0, and swuapi files a base's world as a trait
rather than as its subtitle. Its structured fields otherwise agree with swu-db's on all 57 shared
IC27 cards. swuapi is paged by offset, because its cursor paging repeats and drops rows. A filled
card's art is not yet on swu-db's CDN, so `--fixture` warns that the app would show none for it,
and a set filled this way is refreshed plainly once swu-db catches up.

**The fixtures are also the sets the app ships** (`data/bundledSets.ts` loads each on demand), so a
refreshed fixture is what players get on their next visit, and a new set needs its loader there too
(`bundledSets.test.ts` fails without it). A fixture keeps no art fields: the app names a bundled
card's art from its set and number, and `--fixture` warns about any listing row whose art is filed
anywhere else (`artOffRule`), since that card would show no art.

**Refreshing a fixture can change the decks every bench plays.** The deck generator reads a fixture's
cost directly, and `cardDataCorrections` never reaches it, so a corrected cost reshapes every curve
built around that card. `coverageDecks.test.ts` pins a fingerprint of the ASH coverage deck set so
such a change is seen rather than absorbed. When it moves, the benches that play those decks need
re-reading.

### How coverage is measured

`bench/playCoverage.ts` reads **state** rather than interpreting actions. A card reaches play by
several routes (from hand, from the resource zone, from the deck, discounted from hand), several of
them arriving as an `acceptChoice` whose fields mean different things per pending choice. A card
sitting in play got there by being played, whichever route it took, so state is the stable signal.

Two cases need the action instead, because they leave no trace between moves: an **event**, which
never persists, and anything that **enters and leaves play inside a single action**, since coverage
is observed between actions. A card whose defeat is a *choice* is not that case: answering the choice
is its own action, so there is an observation point while the card is still in play.

**Where it is unsure it does not credit the card.** Under-counting yields a false "uncovered", which
is visible and gets investigated. Over-counting yields a false "covered", which is a silent lie.

Tracking is off by default and the sweep turns it on: it costs a set-union per step, and the AI
benchmark plays hundreds of thousands of games where the answer is never read.

The decks come from `deckgen/generateDeck.ts` (a reusable primitive that builds one legal,
penalty-free, realistically curved deck for a leader, respecting rarity mix and aspect balance, see
`deckgen/rules.ts`) orchestrated by `bench/coverageDecks.ts` (which picks leaders and bases so the
union covers the pool). Coverage decks build from the **whole set**, rolling for duplicates by rarity,
since their job is reaching every card; the matchup suites and the setup screen's generated decks
build from an opened sealed pool instead (see the matchup matrix). The generator is deliberately
separate from the bench so the setup screen reuses it.

A card is penalty-free only when the leader and base pay each of its aspect icons, by its printed
aspects or by those of its Smuggle or Piloting cost. A card with a doubled aspect is otherwise covered
by a deck whose base repeats the leader's colour; such a one-colour deck needs one big unit rather
than two, since SOR's Aggression and Cunning each print only one it can play. The deck is built to its
base's size (25 on Thermal Oscillator, 40 on Data Vault) with the shape rules scaled to match, and a
rare base counts against the deck's rares. A generic base (30 HP, no ability) is never a rare one,
whatever rarity it is printed at (`isRareBase`): IC27 prints its four as Special and its packs hold
none, so players proxy them.

For a coverage deck, `colourBases` (`deckgen/bases.ts`) offers one base per colour to build on,
common unless that colour's seeded roll lands inside one in 25 and it prints a rare base. A pool deck
(the matchup suites and the setup screen) builds on any Common or generic base of the set or a rare
one its pool opened, one candidate per colour, rarity and size, ranked by a full deck, then the
fewest off-aspect cards, then the fewest shape rules missed. Either way `settleBase` then puts the built deck on
whichever base of the same colour, size and rarity its cards name most (a Homeworlds world), and
otherwise on a seeded pick, so the suites spread across every base. A suite therefore varies with its
seed in which base each deck sits on, not only in which cards it holds.

## Card triage: sizing an unimplemented set

`--triage` classifies a card pool by **what the engine cannot yet express**, so a newly released set
can be sized without reading 260 cards by hand:

```bash
npm run bench --prefix sealed -- --triage LAW SEC
```

It fetches each set live from the card API (one request per set returns the whole set), so it works
on release day with no fixture. It reports:

- **Buckets**: vanilla, keyword-only on implemented keywords, otherwise-vanilla but held back by an
  unimplemented keyword, and cards with real ability text.
- **Blockers**, each with the cards it unlocks **on its own** and the cards it touches at all. The
  sole-unlock column is the ordering signal: a mechanic unlocking thirty cards is a different ticket
  from one unlocking two.
- **Batch sizing**: the trigger-head distribution over cards blocked by nothing, which is how to cut
  them into workable groups when no mechanic divides them.
- **Fallout probes**: cards classified as buildable that nonetheless want a human reading.

The tool's model of the engine lives in three lists in `bench/triage.ts`: implemented keywords,
dispatched trigger points, and unexpressible mechanics. **They shrink as mechanics land.** When
Experience tokens ship, delete that entry and every card it was blocking reclassifies itself.

**A unit's keywords are read as the engine plays them**: the source's list, or the corrected one where
`CARD_DATA_CORRECTIONS` says the source has it wrong. Sullustan Sapper is listed with Shielded and
prints Overwhelm, and Droideka Security is listed with no keyword at all; read off the raw list, the
printed keyword looks like ability text and a card that plays as printed is held back for nothing.
An upgrade's correction is not applied, since it says whose keyword it is rather than what is printed.

An unexpressible-mechanics pattern is checked against the card's text with every parenthetical
stripped, the same reminder text `residualAbility` already treats as not-a-real-ability. A keyword's
own reminder can name another mechanic as the trigger point it fires at without the card performing
it: Bounty prints "(When this unit is defeated or captured, your opponent collects its bounty.)" on
every copy, and reading that literally flagged every Bounty card as blocked on capture.

A colon-led head that is not a trigger point but a lead-in handing a quoted ability to a unit ("Attached
unit gains:", "For this attack, it gets +2/+0 and gains:", "it gains Sentinel and:", or comma-led,
"Attached unit gains, “When Defeated: ...”") is read by its ending, not its spelling, and blocks
nothing: handing a unit or a base an ability block is something the engine does. The **quoted** ability's
own head is judged instead, as if it were printed, so a granted "When an enemy unit readies" is held back
exactly as a printed one would be.

A head that joins trigger points with a slash ("When Played/On Attack", "When Played/On Attack/When
Defeated") is **split and each part judged on its own**. Registering one ability block at several
points is what the engine does, so the join costs nothing, and the card is held back by whichever part
is not dispatched: the blocker names that part alone, so cards waiting on the same missing point group
together however their heads are spelled. A trailing parenthetical is reminder text restating when the
point fires ("When this unit completes an attack (and survives)"), not part of the point's identity, so
it is dropped before the lookup.

### Why there are fallout probes

The blocker list catches new *nouns*: a token type, a zone, a card type. It cannot catch a card
using familiar nouns in an unfamiliar *shape*. `SEC_145 Confidence in Victory` reads as ordinary
text, yet needs a play restriction, a delayed check at regroup, and an alternate win condition. The
probes flag such cards for reading rather than reclassifying them, and they are deliberately noisy:
several probe shapes are already supported, because the point is to surface cards worth a second
look rather than to be precise about which.

**This is triage, not a specification.** It is reliable about clusters and relative sizes; every card
still needs reading before it is built.

### The setup panel follows the triage

The setup panel credits each set with the cards that play as printed, from `PLAYABLE_AS_PRINTED` in
`data/implementedCards.ts`. Those counts are recorded rather than computed, since computing them would
put every fixture in the script the page loads first, and `implementedCards.test.ts` triages each set's bundled fixture and
fails if any count by card type differs. When a keyword lands and cards move over, that test names the
new numbers. It also fails if a card with a registered ability is counted as playing as printed, which
would count it twice.

Tokens are not in the fixtures, so `PRINTED_TOKENS` records the token names each set prints. A set is
credited with each one whose name matches a token card the engine builds (`TOKEN_CARDS`,
`TOKEN_UNIT_CARDS`), and the test fails if a built token's name matches nothing any set prints.

### Card identity, variants and reprints

Only Normal printings are counted. A card is printed several ways (Hyperspace, foil, showcase and
so on), each with its own collector number, so counting them all would multiply the pool. Identity
within a set is type, name and subtitle: the same key `data/printings.ts` canonicalises with, and
asserted equal to it by test. Type is load-bearing, since a leader and a unit can share a name with
no subtitle to separate them.

De-duplication is **within** a set, never across. A card reprinted in a later set is a separate card
id and abilities register per id, so both printings are work. IBH is the within-set case, reprinting
single cards at up to three collector numbers, so its 104 printed slots are 51 real cards.

Cross-set reprints are reported separately, because one implementation covers every id it appears
under. Across the twelve sets that is 56 cards with ability text. Reprints skew vanilla, since they
exist mostly to balance sealed pools, and a printing's rarity can differ without affecting any of
this: the engine does not read rarity. A unit's stats it does read, so a unit is paired on Power and
HP as well as its name, read as `CARD_DATA_CORRECTIONS` corrects them: the source lists SHD's
Superlaser Technician at 2/3, the card prints 2/1, and it pairs with SOR's.

What makes the coverage real is `data/reprints.ts`, which collapses the other printings onto the
implemented id during hydration, and in the coverage sweep's decks. Each entry is marked `registered` once it does, so the report doubles
as the list of lines still to add when a set is brought in.

## Generalisation diagnostic

`--generalise` plays one AI against another across the whole coverage deck set and reports the first
AI's win rate broken down **by leader, by base aspect, and per deck** (each weakest-first), so you can
see which leaders / mechanics it handles worst rather than hiding that in an aggregate. The overall
rate carries the same turn-order split as the head-to-head (on the play, on the draw, and the gap
with its band); the seating cycle is four games, so a `--games` that is not a multiple of four leaves
the two halves unequal:

```bash
npm run bench --prefix sealed -- --generalise --games 40 --seed 42   # greedy vs random by default
```

It answers "is the AI overfit to one deck, and is there anything to hand-tune?" with data. Against
`random`, greedy sits at ~100% on every deck (random cannot punish its flaws), which is exactly why
the useful gradient comes from measuring a *new* AI against the *current* one here, not against
random.

## Why did it play that? The principal variation

Not a bench mode: a flag on the search itself, for diagnosing a single position.

```ts
makeBeamAi(evaluate, { ...DEFAULT_BEAM_LIMITS, explain: true })(position)
lastSearchTrace()!.lines   // one per root candidate, in legalMoves order
```

Each line reports the candidate's **value**, the **level its peak was found at**, and **our moves down
to that peak**. Off by default, because tracking the path allocates per frontier node.

**A bare value explains nothing**, because a root move is worth the max over every board it can reach,
so two moves can score alike for completely different reasons. Four consecutive wrong explanations for
one defect came from inferring the line from two numbers and a mental model of `ai/search.ts`; this
settled it in one run.

The reading that mattered there: the acting line and the passing line **peaked at the same level**,
which is why discounting later boards could not reorder them, and why the tie has to be broken by the
evaluation telling those two boards apart.

Read it in a test rather than printing it. An assertion is checkable and fails loudly if the search's
behaviour drifts; console output is neither.

## Decision quality: finding blind spots

Win rate is a blunt instrument for diagnosing an evaluation. It moves a point or two over hundreds
of games and says nothing about *why*. `--decisions` measures something far sharper: how often the
evaluation has **no opinion at all**.

```bash
npm run bench --prefix sealed -- --decisions [--games N] [--seed N] [ai]
```

It plays across the coverage decks and, at every position, scores each candidate move exactly as the
greedy driver does. When every candidate scores the same, the seeded tie-break picks one at random:
that is a **blind spot**, not a close call. It reports the tie rate per decision kind, with the mean
number of options so the rate can be read against how much was at stake.

This is the sharpest diagnostic in the harness, because a blind spot is invisible in a win rate. A
term the evaluation lacks entirely shows up here as a 100% tie rate on the decision it should be
deciding, long before it shows up as lost games.

Current rates for the deployed model (`beam-reply`, one game per coverage deck, seeds 4242 to 4244):

| decision | search | 1-ply | offered per game |
| --- | --- | --- | --- |
| answering a choice | 16.2 - 17.1% | 16.9 - 19.8% | ~15 |
| which card to play | 10.4 - 13.7% | 5.6 - 8.7% | ~24 |
| which attack | 3.9 - 6.2% | 0.8 - 2.8% | ~32 |
| regroup: which card | 2.4 - 2.9% | 0.4% | ~12 |
| initiative: take it | 2.0 - 2.1% | 9.9 - 10.9% | ~41 |

The ranges are the spread across the three seeds, not confidence intervals: a single seed of this
size is not evidence of a change on its own.

**The two columns diverge in both directions, and the gap is the point.** Initiative is the extreme
case: one ply flips a coin on 10.4% of offers where the deployed search ties on 2.0%, so nearly all of
those are ties a search can separate. `which card to play` and `which attack` go the other way, where
the search ties moves one ply scores differently, because their lines converge inside the horizon.

**Read the rate against how often the decision comes up**, or the ordering misleads. Answering a
choice comes up about 15 times a game, so 16.7% is roughly 2.5 coin flips a game, the most of any
kind. Initiative is offered about 41 times, but at 2.0% that is about 0.85 a game.

### The initiative rate compares against the best ALTERNATIVE

It has to be said explicitly because it was once implemented the other way. A tie means claiming scored
level with the best move that is **not** claiming. Comparing it against a maximum computed over every
candidate *including* claiming is satisfied whenever claiming wins outright, which counts a decisive
result as a blind spot: that read 18.3%, decomposing into 10.1% claiming won and 8.2% claiming tied.

The arithmetic that catches it needs no instrument. The bot claims 15.3% of offers and every claim
requires claiming to be at the lead, so a two-way tie taken half the time cannot produce 15.3% of claims
out of 18.3% of ties. `benchInitiativeTies.test.ts` asserts it.

### A tie is not yet a coin flip

Ties go to the second opinion first, so **only what survives that is decided at random**. The two are
reported separately, and the gap is the only measure of whether the tie-break is doing anything.

For the deployed model it resolves little: of the ties it is handed, **86.4% are still level
afterwards**, narrowed from an average 3.2 candidates to 2.4. That is consistent with the tie-break's
measured +2.35 points, since resolving 13.6% still moves about 5% of decisions, but "the second opinion
decides tied candidates" overstates what it does.

`--decisions` also reports what claiming tied **with**, by move type, because the situations want
opposite policies: tying with `pass` means the search sees nothing worth doing and the initiative is
nearly free, while tying with an attack is a real trade of damage against turn order. The split is
roughly attack 46%, pass 38%, leader ability 9%, playing a unit 7%.

Attacks were the highest-volume blind spot at ~10% until scoring became quiescent, which is what a
tie rate is for: an attack that suspended on a choice used to be scored before it had done anything,
so it scored the same as every other attack that suspended.

Two behaviours are reported separately, because they are strict public preferences rather than ties
and so read as behaviour rather than as a gap:

- **regroup resourcing**: cards resourced versus skips, the mean pool at each, and the same split broken out **by
  round and by hand size**. The pooled skip rate is 0% by construction, since the pool is valued flat.

  The breakouts exist because a pooled rate cannot tell "skips late holding two cards" from "skips at
  random", and those are opposite readings. They also police the named failure mode, which is resourcing
  that stops early: a bot that declines a resource in round 2 loses 98% of its games, and a pooled
  rate of a dozen percent hides that completely. Two one-dimensional tables rather than a grid, since
  round and hand size are correlated without being the same question and a 2D table over this corpus
  is mostly empty cells.

  Both count only chosen decisions. An empty hand leaves `skipResource` as the sole legal move, and a
  forced move is not a decision, so hand size in that breakout is never zero. It is read before the
  resourced card leaves the hand, and the regroup draw has already landed by then, so it is the hand the
  choice was actually made from.
- **unspent hand**: at each **chosen** pass, which cards in hand could legally have been played and
  were not, as a ranked table of card, occasions declined, games declined in, times played and games
  played in, plus how many of those declines were taken while already controlling a copy.

  **Read off `legalMoves`, never off cost.** An upgrade with no host, a debuff with no enemy unit and
  an attack event with no ready unit are each affordable and none is playable, so an affordability
  count reports the bot declining plays that do not exist and infers a mistake from correct play.

  **It is evidence, not a verdict**, which is why it names cards rather than reporting a rate. Legality
  is not desirability: an upgrade is legal on an enemy unit and usually wrong there, an event is legal
  with no target and is simply wasted, and a unit can be right to hold for the board or for a bluff.
  A second copy of a unique forces a mandatory defeat, so the copy-out column separates declines the
  rules decided from declines the bot judged, without hiding the case where replacing a spent copy is
  right. The plays columns are the denominator: declined often and played often is situational holding,
  declined often and never played is a card the bot cannot use.

- **initiative**: how often it claims, how often it takes the *cheap* window where the opponent has
  already passed, and the mean ready units it still had when it claimed mid-phase. That last number
  is the clearest read on whether the AI is claiming sensibly: low means it claims when it has little
  left to do, high means it is throwing away a board full of attackers.

### What the pass charge is buying, and where debuffs land

Two counters that exist to police shipped behaviour rather than to find something new.

**Decisions the charge flipped.** `SearchTrace` carries the penalty, so the pre-charge score is
recoverable and "would this have gone the other way for free" is an exact question rather than an
inference. Those are the decisions the charge is responsible for, and the tally of what was played
instead is the verdict: real actions mean it works, filler means one bad habit was traded for a worse
one. Currently 52 of 1832 decisions, into `takeInitiative` 21, `playUnit` 13, `attack` 13 and nothing at
all into playing a card for no benefit.

**Debuff upgrades, by whose unit they landed on.** Both sides are reported, because our own count alone
cannot tell "always targets correctly" from "never came up": a correct play onto an enemy leaves no
trace. Read `own / (own + enemy)`; 0 of 0 means the diagnostic cannot speak. Currently 0 of 5 onto our
own units, so the general case is healthy and the tie policy exists for the residue.

### Denial: following a decision to the end of its game

A claim rate says what the bot did. It cannot say whether it **worked**, and "they finish next round"
is a prediction that nothing checked. So every decision in the denial bucket, where the opponent
finishes next round and we do not, is followed to the end of its game and reported as a funnel with
exclusive stages in time order: lost on their free run, lost to their first action of the round the
claim bought, lost later that round, survived it, won the game.

**The free run comes first and is the stage that is easy to forget.** Claiming forfeits the rest of your
own round, so the opponent gets a turn *before* the turn order you bought ever applies. A loss there was
caused by the claim rather than not prevented by it.

Two splits decide how the rest reads. **Hopeless** uses `canFinishNow` rather than the bucket's
`reachSteady`: they finish before this round is out, so turn order next round was never on offer and
declining cannot be a mistake. **Had counterplay** is whether any legal move other than pass or claim
existed, since with none the claim is free and proves nothing about judgement.

Both columns, claimed and declined, come from the same population, but **the split is the bot's choice
rather than a treatment**, so it is confounded: the bot claims where it reads the position as
salvageable. Read the funnel's shape, not the difference between columns. Usefully, the bias direction
is known, which is what makes the current reading interpretable: declined decisions are hopeless 41.6%
of the time against claimed's 15.2%, so that column is loaded with lost positions and should look worse.
It wins slightly more anyway (13.2% against 12.1%), so **claiming in a denial spot buys time without
winning games**: 42.4% survive the round they bought against 19.6%, and it converts no better.

A real effect needs the forced counterfactual, forking the position and playing both branches. That is
not built.

### What claiming costs, over every claim

Scoped to all claims rather than the denial bucket, because a claim that hands the opponent the round
they need to **build** lethal cannot appear in a bucket that requires the threat to exist already.

Reported: how many claims had a measurable free run, whether the threat was already there, whether the
free run **created** it, and how much the opponent's steady reach grew. Currently the free run creates a
new lethal threat in 4.4% of claims and grows their reach at all in 20.7%, by about 3.6 when it does.

This is the quantity a search modelling the opponent's forfeited round is pricing, so a small number
here means that model is charging for a cost that mostly is not there.

### Lethal availability

The same run reports how often either seat could finish the enemy base with what it already has
ready, via `canFinishNow` (a clock of 1, so Sentinel, Saboteur, arena and Hidden resolve through the
rules' own targeting rather than a second damage sum).

It is the ceiling on every rule built over a lethal solver: an initiative-lethal rule or an exposure
risk gate can only fire as often as lethal exists.

**Read the one-action figure, not the aggregate.** `canFinishNow` sums every ready unit, but players
alternate actions, so three units totalling lethal is three of your actions with three of theirs in
between: a threat, not lethal. `canFinishThisAction` asks whether a single unit can do it alone,
which is the only thing one ply can guarantee, and it is three times rarer.

Current rates over 1260 games:

| | Aggregate | One action |
| --- | --- | --- |
| We could finish | 5.8% | **1.7%** |
| They could finish | 6.6% | **2.2%** |

Almost all of it is late. Rounds 1 to 4 hold two thirds of all decisions and produce lethal **twice
in 60,749**, rising to 11.5% at round 5 and peaking near 33% at round 7. That one is arithmetic
rather than measurement: bases are ~30 HP and no early board approaches it.

### Leader deploys, and why the rate is not a quality signal

The run reports how often a deployed leader is defeated before the end of the following round:
**17.7%** for a reply-blind beam, **18.4%** with the opponent's reply modelled. It was built to test a
claim that modelling the reply would subsume a hand-coded "do not deploy into a punish" rule, and it
does not support it.

**But the metric cannot support it either way, and that is the more useful finding.** A leader's value
is largely in the deploy itself, so losing one afterwards is often a purchase rather than a mistake:
trading it to stop base damage, to remove a unit holding lethal, or to clear a Sentinel are all
correct plays that this counts as a death. The readout cannot separate a leader thrown away from one
spent well, so a rate on its own says very little.

Treat it as a **behaviour readout**: useful for noticing a large change between models, not for
judging one. A rule about deploying into a punish needs a measure of the punish, not of the death.

### Avoidable exposure

The same run asks the sharper question: not how often the opponent *could* finish, but how often the
AI **chose** to let them when a legal move existed that would not have. That is the headroom a
exposure risk gate could recover, and it needs no opponent model to measure.

Measured with the **one-action** predicate, since that is what the opponent can take before we act
again. Every decision is classified `safe`, `avoidable` or `unavoidable`.

| | Before `lethalExposure` | Shipped |
| --- | --- | --- |
| Decisions handing them lethal | 2.5% | 2.5% |
| ...of which **unavoidable** | 82.0% | **86.3%** |
| ...of which avoidable | 18.0%, so 408 in 89,546 | 13.7% |
| Seat loss rate, made an avoidable exposure | 68.9% | 44.0% |
| Seat loss rate, made none | 46.8% | 50.8% |

**Most exposures are unavoidable**: every legal move led there, the position was already lost, and no
evaluation term recovers it. That is why the raw "they could finish" rate overstates the opportunity,
and why the total barely moves while the avoidable share falls.

The 22.1 point loss-rate gap in the first column was 7.8 standard errors, and it is what
`lethalExposure` was built against. It has since disappeared: read the disappearance rather than the
reversal, because the shipped column rests on only 50 seat-games. Treat the gap as **correlation**
either way. An avoidable exposure is plausibly a symptom of a losing position rather than its cause,
and the term's actual worth is the +3.8 points its own A/B measured, not the ceiling this readout
suggested.

Worth knowing that measuring this with the aggregate predicate gave 7.4% exposure and a 10.5 point
gap: a threefold higher rate with less than half the effect. Slow threats counted as defeats dilute
exactly the signal the measure exists to find.

Both halves are measured from **public** information, so this headroom belongs to a deeper public
search rather than to any hidden-information model.

Two things to hold onto when reading it:

- **It under-counts.** Only damage that can already connect is seen, so a line needing a card played
  first, an event finisher or a when-played trigger is invisible. Early-game lethal is the figure to
  trust least, since it would most likely come from an event that deals damage rather than from board damage.
- **"They could finish" is not "the bot blundered".** Many such positions are already lost. The rate
  bounds how often a risk gate is *live*, not how often it would *help*.

### Decided positions

The same run reports when each seat's game was **decided**: the first action-phase decision where
every legal move hands the opponent a one-action lethal on **their turn** (`lossIsCertain`, tallied by
`tallyDecided`). It reports how many seat-games reach one, how many of those the seat then lost,
whether the opponent acted next and finished, and the share of all actions played after the loser
was decided. This readout plays every game out, so it can see what follows the decided point.

**Every mode that plays through `playGame` concedes there instead**: the decided seat offers and the
other accepts, which changes no winner and saves the few actions spent finishing the lethal (about
0.5% under greedy, none measured under beam: see [experiments.md](experiments.md)). A record of
such a game ends `offerConcession`, `acceptConcession`. The coverage sweep plays games out
(`concede: false`), since the lethal is play it exercises.

It is deliberately stricter than an `unavoidable` exposure, which asks only whether the opponent could
finish and so also counts a move after which the phase ends or we act again. That reading is right for
exposure headroom and wrong for "the game is over": see [experiments.md](experiments.md) for both
measured side by side.

### Half-resolved scoring

The same run reports how often a candidate move is scored **before its action has finished**. Some
moves leave a choice owed: a when-played effect whose target is unpicked, or an attack suspended on
the defender's "may prevent damage". Either way the evaluation reads a partial board.

The split is by **who owes the answer**, because that decides the fix. An answer we owe can be
finished on the spot by resolving the chain; one the opponent owes has to be resolved pessimistically;
and a choice like `support`, which opens a whole extra attack, is a second action rather than an
unfinished first one. Reported at three granularities (candidates scored, positions where any
candidate is affected, and moves actually chosen) plus the choice kinds driving each side, since one
card causing all of it is a different problem from a broad spread.

Current rates: **we** owe the answer in 33.7% of positions and 16.7% of chosen moves; the opponent
owes it in 4.6% and 0.3%.

These are counted on the **raw** state a move produces, so they measure how often quiescence has
something to do, not what it concluded. The chosen-move rate going **up** as the positions rate came
down is the fix showing its work: the AI used to avoid cards whose when-played effect it could not
see, and now it plays them.

## Term sensitivity: which weights can matter

`--terms` reports, per evaluation weight, whether it can influence a decision at all. It exists
because a 146-cell grid and 8400-game validation spent roughly 400,000 games discovering that most of
the weight set was at a local optimum, and a few minutes of instrumentation says which weights could
ever have moved.

The mechanism is that one ply only compares candidates from a **single** position. The score is
`sum_k w_k * q_k(candidate)`, so a term whose quantity is equal across those candidates adds the same
constant to every score and cancels exactly, whatever its weight.

Three columns, because no one of them is enough:

| Column | Question | Method |
| --- | --- | --- |
| **Varies** | Can the term influence the ranking at all? | Does `q_k` take more than one value across the candidates |
| **Pivotal** | Is the weight worth sweeping? | Does a nudge of a quarter of its value change the pick |
| **Bearing** | Can the weight be deleted? | Does setting it to zero change the pick |

The last two are not the same question, and the gap between them is the reason both are reported. A
tie-break whose ordering survives rescaling is bearing but never pivotal. Conversely a weight can be
pivotal without being bearing, when what matters is its **difference** from another weight and zeroing
it leaves that difference the same sign.

**A named arm's own weights are what get perturbed.** `--terms beam-reply+cardScarcity=3` measures that
bot: the suffix sets the baseline each perturbation moves from, and the step is a quarter of the value
the arm carries rather than of the shipped default. Both mattered for a weight that ships at zero and
is swept upward, where perturbing the default meant ablating zero to zero and reporting a tautological
0.0% for the weight under investigation. The limits come from the same name with its suffix stripped,
so a suffixed arm runs its real search instead of falling through to one ply.

`saturation` and `roleShift` price no quantity: the first decides how the pool is split between two
rates, the second bends other weights. They report `n/a` under Varies, and only the perturbation
columns are findings for them. Reporting a bare 0 there would say the opposite of the truth for
`roleShift`, which is bearing in 4.4% of decisions.

Over 126 games and 8503 decisions:

| Weight | Varies | Pivotal | Bearing | Spread |
| --- | --- | --- | --- | --- |
| `base` | 44.7% | 10.5% | **23.1%** | 3.0 |
| `power` | 64.1% | 12.8% | 18.0% | 4.1 |
| `resource` | 14.3% | 8.9% | 14.2% | 1.0 |
| `hand.hold` | 57.7% | **0.0%** | 13.8% | 13.9 |
| `hp` | 59.0% | 14.9% | 8.9% | 4.3 |
| `unit` | 52.1% | 3.4% | 6.3% | 1.4 |
| `roleShift` | n/a | 8.1% | 4.4% | n/a |
| `card` | 53.9% | 13.3% | **2.9%** | 1.0 |
| `readyUnit` | 53.1% | 4.9% | 2.3% | 1.1 |
| `initiative` | 28.9% | 3.1% | 1.9% | 2.0 |
| `claimCost` | 43.0% | 1.0% | 1.8% | 2.3 |
| `resourceSurplus` | 1.9% | 1.6% | 1.7% | 1.0 |
| `lethalExposure` | 3.4% | 0.1% | 1.0% | 1.0 |
| `hand.canAct` | 5.5% | 0.0% | 0.1% | 1.0 |
| `saturation` | n/a | 0.0% | **0.0%** | n/a |

Read Pivotal as "the decision is sensitive to this weight", not "there is improvement available
here". `card` scores 13.3% largely by creating ties: at `card: 3` the resourcing gate `resource - card`
reaches exactly 0, which is the measured 15.8% catastrophe rather than an opportunity.

**The two perturbation columns overlap for any weight shipped at 1.** The step is a quarter of the
weight floored at 1, so for `hp`, `readyUnit`, `initiative` and `roleShift` the downward nudge lands
on zero and Pivotal already contains Bearing. That is a property of integer weights that small rather
than a defect: the only neighbours of 1 are 0 and 2, so "tune it down" and "delete it" are the same
experiment. For every other weight the columns are independent.

The by-kind breakout is what makes the resource terms legible. `resource` is bearing in **89.2%** of
regroup decisions and 0.1% of action-phase ones; `hand.hold` in **75.9%** of regroups. Averaged into a
single number both would look mild.

## AI versus AI, per matchup

`--generalise` plays **mirrors**: both seats get the same deck, so it can report per deck but never
"pool X against pool Y". `--matrix` plays **one AI against itself** to measure deck strength.
Neither answers "which matchups does this AI improve", which is what a role-aware or matchup-
sensitive change actually claims.

```bash
npm run bench --prefix sealed -- --matchups [--games N] [--seed N] aiA aiB
```

Every **ordered** pair of 18 decks (one per leader), aiA on the first deck and aiB on the second,
seats alternated so first-player advantage cancels. Ordered rather than the triangle `matrix.ts`
uses, because with two different AIs "A on deck i vs B on deck j" is a different experiment from its
reverse; that symmetry trick is only valid when both seats play identically. 18 decks keeps it to 324
cells and about a minute; 52 would be 2,704.

**A trap worth knowing about.** The first version took the *first* base for each leader, which
handed all 18 decks an Aggression base. On that set greedy measured **49.1%** against the frozen
baseline; on an aspect-rotated set of the same size it measures **53.9% ± 2.7%**. A single-aspect
sample is not a matchup sample, and it was very nearly reported as a real result.

It also reports aiA's rate on the play and on the draw, over every game in the run, and then per
deck. **The per-deck rows are wide**: a row is one deck against all 18, so at the default four games a
cell it is 72 games and each half is 36. The band beside each gap is the point of printing them.

Note the mirror harness reads higher on the same comparison (60.0% ± 3.3%). That is expected rather
than contradictory: in a mirror both AIs face identical decks so pure skill shows, whereas across
matchups deck strength adds variance that a stronger AI cannot always overcome, compressing the rate
toward 50%. Quote both, and say which is which.

## Tuning evaluation weights

The greedy evaluation's weights are parameterised (`ai/evaluate.ts: EvalWeights`). `npm run tune`
sweeps candidate weights, measuring each against the frozen `greedy-baseline` across the coverage
decks, so weights are chosen from data rather than guessed:

```bash
npm run tune --prefix sealed -- --games 100 4,2,1,4 3,2,1,4 6,2,1,3   # unit,power,hp,base per config
```

It prints each config's win rate vs baseline (higher is better) and its wall clock. The current
deployed weights were chosen this way (see `DEFAULT_WEIGHTS`); to change the model, re-sweep, set the
winning weights, and redeploy.

Candidates are built by `makeTunedGreedy`, the same factory that builds the deployed bot. That is
deliberate and load-bearing: a tuner that assembles its own AI drifts from the real one the moment
the driver changes, and then measures weights for a bot nobody plays.

**The frozen baseline is running out of resolution as a reference.** The deployed model now beats it
81.9% ± 3.7%, so weight differences have limited room to show before the ceiling. Before the next
weight sweep, move the reference to `greedy-flat` or take a fresh frozen snapshot; a tuner that
cannot separate its candidates reports noise with a confidence interval on it.

A paired control row (measuring the shipped weights alongside each candidate) is **no longer needed**
now that the seats alternate. It was how the seat bias got cancelled by hand, and it doubled the cost
of every comparison.

## Matchup matrix

`--matrix` measures **deck strength** and **matchups**. It builds an even deck set
(`bench/matchupDecks.ts`): every one of the 18 leaders paired with each base aspect it does not already
carry, since a base doubling a leader's aspect is not a deck anyone builds in sealed. That is 52 decks,
still 13 per aspect. **Each deck is built from its own sealed pool**: six packs opened around its
leader (`openPool` in `deckgen/packs.ts`, the leader swapped into the first pack), seeded by the suite's
seed, the leader and the aspect. The deck plays only the copies opened, built by the pool deck builder
with its leader and aspect fixed: the builder's scorer picks among the aspect's Common bases and any
rare one the pool opened, and the deck fills toward the turn-1 and removal guidelines and splashes up
to 2 cards on purpose, more only when the pool cannot fill it otherwise. The turn-1 veto drops no cell:
3, 0 and 3 of ASH suites 1 to 3's 52 decks hold fewer than 6 turn-1 plays, and 6, 5 and 4 of HMW's.
The shape rules are aimed for but not required. Under one fixed AI model it plays every deck against every deck (mirrors
included). First player is alternated so seat advantage cancels, which means "i vs j" already measures
"j vs i", so only the upper triangle is played and the rest derived.

**`--seed` picks the deck suite as well as the games.** A different seed builds different cards for the
same 52 pairings, and the run directory keys on the seed, so several suites bank and resume separately.
Read one suite's leader ratings as describing that suite: a different suite from the same generator
moves a leader's rating by 3.7 to 6.1 points (sd, set by set), 3 to 5 times its game noise, so ranking
the middle of a set takes several suites (see `experiments.md`). Ratings from runs before the suites were
built from pools describe whole-set decks, and do not compare with later ones.

**`--set` picks the set the decks are built from**, ASH when absent. The matrix takes exactly one set,
because it rates a set's leaders against each other and a mixed pool would pair leaders with bases no
sealed player could open together. HMW also builds 52 decks. A reprint plays under the id the engine
implements it as, as in the sweep. The set joins the run directory's key when it is not ASH, so an HMW
suite and an ASH suite on the same seed bank and resume apart, and every sharded child is handed the
set with its seed. The readout names the set; the database does not, but the leader names identify it.

```bash
npm run bench --prefix sealed -- --matrix --games 14 --seed 42 greedy   # ~14 games/cell => ~1000/deck
npm run bench --prefix sealed -- --matrix --set HMW --shard 10 --games 10 --seed 101 beam-reply
```

`--games` is games *per cell*, and **the model dominates the cost and the set moves it**. At 10 a cell
over 10 shards, a `greedy` suite takes **20 to 110 minutes** depending on the set and the suite (LAW and
HMW 20 to 27, most sets 23 to 40, SEC 26 to 63, JTL 76 to 110), and a `beam-reply` suite takes **15 to 39 hours** a set
at 8 to 10 shards (HMW 15 h, SOR and LAW 15 to 16 h, ASH, LOF and SHD 21 to 23 h, JTL and TWI 27 h,
SEC 39 h). **Memory, not cores, sets the `beam-reply` shard count on a long matrix run**: a shard
grows to about 520 to 640 MB over a run of that length, so on this 8 GB machine 8 shards is the count
that keeps 1.5 GB free. A JTL `greedy` shard holds about 430 MB, and 15 of them ran the machine into
swap.
Budget for the model being measured, not for the example above. It prints strongest/weakest decks,
by-leader and by-base strength (each deck's average win rate across all opponents) and saves every
ordered pair to the SQLite `matchups` table. It answers three questions:

- **Which decks are strongest** (for a fixed model): the deck-strength ranking, or `AVG(win_rate_a)`
  grouped by `deck_a`.
- **Which decks improve or degrade as the model changes**: run the matrix for two models (e.g.
  `greedy` and `greedy-baseline`, or before/after a tune) and diff their rows.
- **Which decks depend on moving first**: the turn-order section, and the `play` / `draw` / `gap`
  columns on every strength table.

### Turn order: one tight number and one wide ranking

The matrix answers two questions of very different precision, and the readout says which is which:

- **How much moving first is worth.** Every game contributes exactly one first-mover observation (a
  game where deck i moved first is the on-play half of cell (i,j) and the on-draw half of cell (j,i)),
  so this is pooled over the whole run: 13,780 games at 10 a cell, or about ±0.8%. Mirror pairs are the
  one exception, contributing the half of their games the row deck moved first in, because only one
  cell is emitted for them and counting it twice would weight mirrors double.
- **Which decks depend on it.** A deck's gap is measured over its own row only, 520 games at 10 a cell
  split into two halves of 260, so it carries roughly ±8 points. **Read that ordering as a queue of
  candidates to re-measure, not as a ranking**: at that width most of the order is noise. The readout
  prints the median band beside it rather than leaving the columns to imply a precision they do not
  have.

The cell keeps the on-play half only (`games_on_play`, `wins_on_play`); the on-draw half is the
remainder of `games` and `wins_a`. A matrix saved before this existed has both columns at zero, which
every reader treats as "not recorded" rather than as a measured 0%.

### Interrogating a matrix

The results live in the SQLite DB (`bench-results/bench.db`, standard format): open it with a VS Code
SQLite extension, **DB Browser for SQLite**, the `sqlite3` CLI, or Node. Useful SQL:

```sql
-- deck strength for a run (find the run_id in the matrix_runs table)
SELECT deck_a, ROUND(AVG(win_rate_a), 3) AS strength FROM matchups WHERE run_id = ? GROUP BY deck_a ORDER BY strength DESC;
-- by leader
SELECT leader_a, ROUND(AVG(win_rate_a), 3) AS strength FROM matchups WHERE run_id = ? GROUP BY leader_a ORDER BY strength DESC;
-- a specific matchup, on the play and on the draw
SELECT win_rate_a, avg_margin,
       CAST(wins_on_play AS REAL) / games_on_play                       AS on_play,
       CAST(wins_a - wins_on_play AS REAL) / (games - games_on_play)    AS on_draw
FROM matchups WHERE run_id = ? AND deck_a = ? AND deck_b = ?;
-- how much moving first is worth, over every game in the run
SELECT SUM(wins_on_play) * 1.0 / SUM(games_on_play) AS first_mover_win_rate, SUM(games_on_play) AS games
FROM matchups WHERE run_id = ?;
-- the decks that most depend on the opening (wide: see the section above)
SELECT deck_a,
       ROUND(AVG(CASE WHEN games_on_play > 0
                      THEN CAST(wins_on_play AS REAL) / games_on_play END)
           - AVG(CASE WHEN games - games_on_play > 0
                      THEN CAST(wins_a - wins_on_play AS REAL) / (games - games_on_play) END), 3) AS gap
FROM matchups WHERE run_id = ? GROUP BY deck_a ORDER BY gap DESC;
-- model comparison: how each deck's strength changed between two runs
SELECT a.deck_a, ROUND(AVG(a.win_rate_a) - AVG(b.win_rate_a), 3) AS delta
FROM matchups a JOIN matchups b ON a.deck_a = b.deck_a AND a.deck_b = b.deck_b
WHERE a.run_id = ? AND b.run_id = ? GROUP BY a.deck_a ORDER BY delta;
```

## Recording games: `--record`

```bash
npm run bench --prefix sealed -- --record --shard 12 --games 800 --seed 4880 --decks coverage beam-reply beam-reply
```

With `--record`, a game run writes **every completed game as a record**: the starting position
without its card database, plus every move. That is the replayable minimum, in the shape the app
exports its saved games in, so everything else about the game is derived by replaying it and `--rows`
reads a records file as it stands (next section). Off by default, and a run without it does and writes
exactly what it always did.

It is a choice on every game run over a deck population: the head-to-head (alone or with `--shard`
and `--control`), `--generalise` and `--matchups`. Each hands its games to the same recorder through
the game runner. Every other mode refuses the flag at parse time: the matrix and the sweep build their
decks per set rather than drawing them from a population, which a record names in `bench.decks`, and
the instrumented corpora and the replay modes keep no records.

**Where records go.** One file per run, or per seed of a sharded one, under `bench-results/records/`:

```
bench-results/records/<commit>/<aiA>__vs__<aiB>__g<games>__s<seed>[__d<decks>][__<mode>].json
```

- **The mode is in the name**, `__generalise` or `__matchups`, because the same games, seed, AIs and
  decks under another mode schedule different games. The head-to-head has no suffix. `--games` is per
  deck under `--generalise` and per cell under `--matchups`, as each mode reads it, and `--matchups`
  always records the `matchup` population.

- **A shard is a seed, so each shard writes its own file** and a dozen can record at once. The
  control of an A/B is the baseline against itself, which is a different pair of bots, so it has its
  own files too. `--games` is per shard, so it is per file.
- **The build leads the path** because it is part of what the games are: another build's bots play
  the same seed differently, and its games are different data, not a newer copy to write over.
- **A file appears only when its run finishes.** It is written beside itself as `.partial`, a game at
  a time, and renamed at the end, so a run holds one game in memory however long it is and a run that
  died leaves nothing that reads as finished. A shard that dies is played again from its first game,
  so its half-written file is worth nothing.
- **A banked shard records nothing.** Resuming a sharded run skips the shards already on disk, so
  adding `--record` to a run that was played without it writes no files for them. The run names the
  seeds with no records and says how to play them again.
- A dropped game is not recorded. It has its own fixture under `bench-results/failures/` (see "When a
  game is dropped"), and no result for a row to carry.

Each file is one export: `{ formatVersion, build, records }`. A record holds:

| Field | Meaning |
| --- | --- |
| `playerDeckName`, `opponentDeckName` | the deck on each seat, by the name the bench built it under. Generated decks share names, so the list itself is read from `initialState` |
| `winner` | `player`, `opponent` or `draw` |
| `startedAt`, `endedAt` | both 0. A bench game has no clock in it, which is what makes the same seed, decks and bots give the same bytes twice |
| `moves` | every move, each with the seat that made it |
| `build` | the release and commit that played the game |
| `bench.ais` | the bot on each seat, `{ player, opponent }`, exactly as the run was given it, suffixes included. Seats swap from game to game, so this is the game's and not the run's |
| `bench.seed` | the seed this game was dealt and played from |
| `bench.runSeed`, `bench.game`, `bench.decks` | the run's `--seed`, which of its games this was from zero, and its `--decks` |
| `initialState` | the starting position without its card database |

A bench record has no `opponentAi`, `humanSeat` or `undoCount`: those describe a game one person
played. The `bench` field is never part of what the app sends for a player's game, which is a list of
named fields that does not include it.

**Records are kept and rows are derived.** Measured over 120 recorded coverage-deck games (40 of
`beam-reply` against `greedy`, and 80 of `beam-reply` against itself as four shards of 20): **7.5 KB
a record** (904,848 bytes in all, and gzip takes a file to about 5% of that), against 268 KB for the
same game's rows, some 36 times as much. So a thousand games is about 7.5 MB of records, and their
rows are made when wanted, in about a second per hundred games. All 120 replayed to their recorded
winner.

One file per seed keeps a file to its shard's games: 800 games is about 6 MB. `--rows` reads a file
whole, so a single file is the unit to keep moderate, and a long run is sharded anyway. A JSON Lines
file of records was the alternative and was not chosen: the export shape is the one the row tool and
the replay harness already read, and a shard that dies is replayed whole, so being able to append to
a file across attempts would buy nothing.

**Recording does not change a run.** The same 40 games with and without `--record` gave the same
report line for line (win rate, turn-order split, margin, 3,327 moves), in 708s against 705s run side
by side: 0.4% apart on one run each, which is not a measured cost. The recorder's work is one file
append per game.

**Know which bot you are reading.** `ai` on a row and `bench.ais` on a record name the seat's bot, and
two things follow for anything that learns from them:

- **Most bots choose from their seat's view, and three kept for comparison do not.** `beam-reply`, `beam`,
  `greedy` and `greedy-flat` search and score from `seatView(state, mover)`, the view a row is made
  from, so a row holds everything the bot decided with. `aiHiddenInformation.test.ts` and its corpus
  counterpart hold every registered bot but those three to that, by swapping the opponent's hand and reordering both
  decks and requiring the same move ([ai-model.md](ai-model.md)). The exceptions read more than the
  row shows, deliberately: `beam-reply-omniscient` and `beam-reply-unredacted` search the whole state,
  the opponent's real hand included, and `greedy-baseline` is frozen scoring on the whole state, which
  reads nothing of the opponent's but scores a draw with the real card off its own deck. A model that
  imitates one of those three from rows is copying decisions made with information the row lacks.
  Each record names its bots and the build that played them, so a reader can filter on both.
- **A bot does not choose every move made from its seat.** The setup phase (the mulligan and the
  opening resources) and an offer to concede come from the driver every bot plays under, and the
  bench accepts an offer on the other seat's behalf. Those rows carry the seat's bot name all the same.

### Asking a question of the records

Because a record replays to every position of its game, a question about how the bots played needs no
counter written into the run for it. `cardUse` (`bench/cardUse.ts`) is one such question, and the
pattern for the next: **for each bot, each deck it sat and each card, how many times the card was
played, and in how many games it was legally playable when its holder chose to pass instead.**

| Field | Meaning |
| --- | --- |
| `ai` | the bot that held the card |
| `deck` | its name, leader, base and a short hash of the list, which is what tells two generated decks of one name apart |
| `cardId`, `name` | the card |
| `games` | games this bot sat this deck |
| `played` | times the card was played from hand |
| `declined` | occasions it was playable at a chosen pass. A card held through three such passes is three |
| `gamesDeclined` | games with at least one such occasion |

A card held back in many games and played in none is one that bot cannot use under that deck; held
back and also played, it is being kept for its moment. Playability is read off the engine's legal
moves and never off cost, and a forced pass counts for nothing, exactly as in the decision
diagnostic's table of declined plays ("Decision quality"), which shares the predicate. That table is
one aggregate over a run; this one has the deck in it.

It is a function over parsed records and a card database (`trainingCardDb()`), with no bench mode in
front of it: a caller reads the files and calls it.

## Training rows: exported games as model input

```bash
npm run bench --prefix sealed -- --rows [FILE ...] [--collected] --out ROWS.jsonl [--legal] [--view mover]
```

Takes games from three places (`bench/rowSources.ts`), replays every one through the resolver, and
writes **one row per recorded move** to `--out` as JSON Lines: a JSON object to a line, in game order
and then move order.

- **An export file**: what `__sealedExportGames()` downloads (see "Exporting game records" in
  [operations.md](operations.md)), or what a `--record` run writes.
- **The store of collected games**, with `--collected`: the D1 table the collection Worker writes.
  See "Collected games" below.
- **A snapshot of that store**, named as a file like an export (`collected-games-<day>.jsonl.gz`).
  A file ending `.gz` is read as a snapshot.

Sources are read in the order given, files first and then the store, whose games come in key order.
`--out` is required and is written afresh on each run, so the file holds exactly its inputs' rows. As
with `npm run tune`, prefer absolute paths: `npm run --prefix sealed` runs with `sealed/` as the
working directory.

One row shape serves both uses. Imitation reads `state` and `action`; value learning reads `state` and
`outcome`. The state is nearly all of a row's bytes and both need it, so two files would hold it twice.

| Field | Meaning |
| --- | --- |
| `formatVersion` | the row format, 1. Raised when a reader of older rows would misread newer ones |
| `gameKey` | groups a game's rows: a hash of the record's starting position and moves |
| `moveIndex`, `moveCount` | which of the game's moves this is, from zero, and how many there were |
| `mover` | the seat that made the move, `player` or `opponent` |
| `decidedBy` | `human` when the mover is the record's `humanSeat`, `ai` when it is the other seat, `unknown` when the record has no `humanSeat`. Always `ai` on a game the bench recorded, where a bot sat at both seats |
| `outcome` | `win`, `loss` or `draw`, **from the mover's side** |
| `information` | which view `state` is: `full`, or `mover` with `--view mover`. See below |
| `build`, `opponentAi`, `humanSeat`, `undoCount` | the record's provenance as exported, each left out when the record never had it |
| `durationMs` | only on a collected game (from the store or a snapshot of it): how long the game took, which is all its payload says about time |
| `ai`, `deck`, `bench` | only on a game the bench recorded: the bot that sat where the move was made, the name of the deck it played, and the record's `bench` field whole. See "Recording games" |
| `action` | the move that was made |
| `chosenIndex`, `legalMoves` | only with `--legal`: every move the engine offered in the position, and where `action` is in that list |
| `state` | the position the move was made in, in the row's view: the engine's game state without its card database |

So a corpus splits by who decided (`decidedBy`), by which bot (`opponentAi` in a person's game, `ai`
in a bench game) and by which build played the game, and a game played with take-backs can be told
from one played straight through (`undoCount`). The rows of a person's game are the same whether or
not bench games exist: the three bench fields are absent from them, not empty.

**Where a row came from can be read off it.** A bench game's rows carry `bench`; a collected game's
carry `durationMs`; the rows of a file a player exported by hand carry neither. Nothing else differs:
a collected game and the same game exported from the device give the same rows but for that field,
under the same `gameKey`.

### The two views of a state

**A row's state is the whole position unless the run asks for the mover's view, and the row says
which.** `--view full` is the default and need not be given.

- **`information: 'full'`**: everything, including what the mover could not see. Both hands and both
  decks, in draw order, are in every state. This is the view for value learning from an all-seeing
  position. A model that imitates decisions from it learns from cards the mover never saw.
- **`information: 'mover'`** (`--view mover`): the state as the seat that moved saw it, made by
  `seatView` (`engine/seatView.ts`). This is the view to imitate from.

Everything else on a row is the same in both views: the move, the mover, the result, the provenance,
and with `--legal` the legal moves, which are the mover's own and are listed from the real position
either way. The row format version is 1 for both: a full row is unchanged, and a mover's row has the
same shape.

What the mover's view does to a state, following the rules on open and hidden information (a hand
and face-down resources are hidden from the opponent, a deck from both players, and zone sizes,
discard piles, everything in play and captured cards are open):

| Part of the state | In the mover's view |
| --- | --- |
| the other seat's hand and deck | one `__unseen__` a card: the size and nothing else |
| the other seat's resources | `__unseen__` for each card, with its ready or exhausted state. A resource the mover owns in that row stays, since its ownership is open |
| the mover's own deck | its cards, sorted. Which cards are left follows from the deck list; their order is hidden from its owner too |
| a top card one of the mover's choices offers ("play the top card of your deck") | on top of that deck, the mover's or the other seat's. The choice already names it, and without it there the offer has no legal answer |
| `rngSeed` | 0. The seed advances on every move and seeds the mulligan shuffle, so with a known deck list it leads back to a deck's order |
| `pendingChoices`, `pendingTriggers`, `heldTriggers` | the mover's own only. What the other seat is being asked or is owed is dropped whole |
| `triggerTurn`, `paying`, `resolvingSource` | dropped: resolver bookkeeping |
| everything else | passed through: the mover's hand and resources, both discard piles, units, upgrades, captured cards, leaders, bases, tokens, and every phase, turn and effect field |

**The guarantee runs one way.** Two states that differ only in what the mover could not see give the
same view, so a hidden card cannot be read back out of a row's state by any field. That is what the
tests assert, zone by zone and for both seats, and over whole played games. The other direction does
not hold: the view hides some things the mover did know.

**What the mover's view cannot give back.** A state records where each card is, not who has been
shown it, so these are hidden although the mover knew them:

- a card the mover looked at, was shown or searched past earlier in the game, and where it put a card
  it placed on the top or bottom of a deck;
- a card it watched return to a hand or a deck from somewhere open, such as a unit returned to hand;
- the cards a choice of its own shows it by pointing at a zone instead of carrying them: looking at a
  hand keeps the choice and leaves the hand unseen, while a search carries the cards it turned up and
  those stay;
- the abilities the other seat is owed, most of which both players can see at the table. They are
  dropped with the rest because one kind belongs to a card still in a hand.

The view also takes the mover not to know the other deck's list. In the app a generated opponent deck
is never shown to the player.

**A view is of one row.** A game's rows share a `gameKey` and its seats take turns, so one game's rows
read together hold both hands, whichever view they are in. Keeping a model to one row at a time is the
reader's job, as is not reading `outcome` as something the mover knew.

**The card database is outside the view.** Rows never carry it, and `trainingCardDb()` is every
bundled set, so joining it back on says nothing about either deck.

The bot does not use this view. Its evaluation reads only its own hand and no deck (see "The two
halves of `evaluate`" in [ai-model.md](ai-model.md)), but `beam-reply`'s reply model lists the
opponent's replies from the real state, their hand included (see "Know which bot you are reading"
under "Recording games").

**No features are derived.** No model is chosen, so the row keeps the engine's own state and whatever a
model needs is computed from it later. A reader that needs card data joins it back on with
`trainingCardDb()`, which is how the rows are made.

**The outcome is replayed, and checked.** The winner comes from replaying the moves, and a record whose
replay does not end in its stored `winner` is refused: it is named on standard error with the reason,
contributes no rows, and the run exits 1. The records that do replay are still written. A record is
refused when

- it names a card that is in none of the bundled set fixtures (the ids are listed),
- a move throws in the resolver, which includes a move left over after the game is won,
- the moves run out before there is a winner, or
- the replayed winner is not the recorded one.

Any of the last three on a record with a `build` usually means the game was played by a build whose
rules have since changed. A file that is not an export, or is in an export format this build does not
read, stops the run with exit 2.

**Any bundled set replays.** The card database is built from every set fixture (`bench/setPools.ts`),
which are the files the app ships as its bundled sets. The app plays a game on the Normal ids of its
cards, so those are the ids a record holds, reprints under the id the engine implements. The one case
that cannot be replayed is a printing the app could not resolve when the game started, which played
under its own id as a card with no abilities and is in no fixture.

**Legal moves are opt-in.** `legalMoves(state)` lists them again from a full row's own state, so by
default they are left out. A mover's row cannot be asked, since its hidden cards are placeholders, so a
reader that wants the legal moves alongside the mover's view passes `--legal`. It carries them for a
reader with no engine, at about 11% more bytes (a
position offers 6 moves on average, 34 at most, over the games below). `chosenIndex` is -1 for an
offer to concede, which the engine never lists; the summary counts those as moves off the list.

**The same game exported twice gives the same rows twice.** Nothing is deduplicated here. `gameKey`
depends only on the starting position and the moves, so a later stage can drop the repeat by it, and
the export needs no record id for that.

Size, measured over ten `beam-reply` mirror games on the bench deck: 883 rows, **88 a game**, **about
3.0 KB a row** (states run from 1.2 KB at the start to 4.2 KB late), so 264 KB a game against 8 KB for
the same game in the export. Consecutive states differ by little, so gzip takes the file to 3% of its
size (76 KB for the ten games). The transformation itself takes 0.2s for those ten games. A game
against a person will differ in length; that has not been measured.

The mover's view is not smaller. Over ten such games (816 rows) a full row averages 2,876 bytes and a
mover's row 2,946, 2.4% more: a row hides 26 cards on average, and the placeholder is three characters
longer than a card id. In those games the other seat had a choice waiting in none of the rows and an
ability owed in one, so dropping them costs almost nothing there. Bot games on one deck are a narrow
sample of that.

## Collected games: the store

```bash
npm run bench --prefix sealed -- --backup DIR | --restore SNAPSHOT.jsonl.gz | --collected
npm run bench --prefix sealed -- --refused [--delete [--dry-run] [--backup DIR] [--looked-at KEY[,KEY ...]]]
```

Games from players who opted in are written by the collection Worker straight into a D1 table, and
these commands read it, back it up and restore it. How to run them and where to keep backups is in
"Collected games" in [operations.md](operations.md); this is what the pieces are.

| Flag | Does |
| --- | --- |
| `--collected` | alone: what the store holds, by build. With `--rows`: the store as a source |
| `--backup DIR` | writes the whole store to `DIR` as one dated, gzipped JSON Lines file |
| `--restore FILE` | reads a snapshot into the store, adding the games it does not hold |
| `--delete` | with `--refused`: see below. Refused without `--backup` |
| `--dry-run` | with `--delete`: removes nothing and lists each key that would go |
| `--refused` | the D1 games whose latest check refused them, by reason and by the build that played them. With `--delete`, deletes those refused on this build, after a `--backup` read back to hold them, keeping flagged ones |
| `--looked-at KEY[,KEY ...]` | with `--refused --delete`: flagged games someone has looked at, which go with the rest |

**The store is behind six calls** (`CollectedStore` in `bench/collectedStore.ts`): a page of rows
by key, every key, adding games (a game already held keeps its row), every game's build and check
without its payload, keeping checks, and removing games. The one implementation
runs `wrangler d1 execute` against the database `proxy/wrangler.toml` binds as `GAME_DB`, so no
token is handled here. A payload is read as `hex(payload)`, since the JSON answer carries no bytes,
and written as a hex literal from a file of statements. **It is read by loading it** (`loadStore`)
into an archive in memory (`bench/recordArchive.ts`), which status, snapshots and rows all read.
Adding games reads the keys back afterwards and throws for any game not
then held, so a count it reports is a count of games in the store.

**The D1 table** is the in-memory archive's table with the payload gzipped (`proxy/migrations/`),
and the day named `received_day` where the archive says `pulled_day`:

| Column | Holds |
| --- | --- |
| `game_key` | the primary key: the game's `gameKey`, 16 hex digits, so the same game sent twice is held once |
| `received_day` | the UTC date it arrived, `YYYY-MM-DD`. The table refuses anything but a date |
| `release`, `commit_id` | the build that played it, copied from the payload so the store counts by build |
| `payload` | the record as JSON text, gzipped: replay data, result, duration and provenance |
| `checked_on` | the build (commit id) its latest replay check ran on, `NULL` until one has. A build, not a time |
| `refusal` | why that replay did not reach the stored result, `NULL` when it did |
| `flagged` | 1 for a refusal of a game played on the checking build or the one before, kept until looked at |

The Worker writes the first five and never the check, so a game arrives unchecked.

**No game is replayed on its way in.** `--rows --collected` replays every game and refuses one that
diverges, and keeps each outcome on the game's row (`refusedGames.ts`): a game this build cannot
replay stays until `--refused --delete` removes it. A game already refused on the build running
`--rows` is left out without being replayed again. A flagged game is never deleted until it is
named with `--looked-at`; operations.md has the commands.

**A snapshot** (`bench/recordArchive.ts`) is gzipped JSON Lines: a header naming the format and the
number of games, then a game to a line with its key, day and payload as plain JSON. A restore works
each key out again from its payload and refuses a line where they differ. Games on one deck compress
well together: 0.6 KB a game in a snapshot against 1.3 KB each compressed alone.

## Where results go: the SQLite database

Every run is saved to a local SQLite database at `bench-results/bench.db` (both `bench-results/` and
its contents are git-ignored: they are generated, machine-specific, and can grow large). It uses
Node's built-in `node:sqlite`, so there is no extra dependency and no server. Query it with any
SQLite tool, or from a quick script:

```bash
sqlite3 sealed/bench-results/bench.db \
  "SELECT build_tag, ai_a, ai_b, games_requested, completed, round(win_rate_a,3), round(win_ci,3)
   FROM runs ORDER BY started_at DESC LIMIT 10;"
```

### Safe for concurrent shards

A sharded run has every process writing here within moments of the others, and the SQLite defaults
lose most of them. Twelve concurrent three-game runs produced **six `SQLITE_BUSY` failures** at the
final save, discarding runs whose games had already been played. Three settings prevent it:

- **`busy_timeout` of 30 seconds.** Without it a writer that finds the database locked fails on the
  spot rather than waiting for a write that takes milliseconds.
- **WAL journalling**, so a reader is not blocked by the writer and the exclusive window is short.
  Not applied to `:memory:`, which the test suite uses and which has no journal file.
- **One transaction per report.** A run is a row plus up to a thousand game rows; inserting them
  separately took and released the lock a thousand times, the widest possible collision window. It is
  also atomicity: a failure part way through used to leave a run row carrying only some of its games,
  which reads exactly like a complete run of fewer games.

### Data model

Two tables, joined on `run_id`.

**`runs`** one row per `npm run bench` invocation:

| column | meaning |
| --- | --- |
| `run_id` | primary key: the start timestamp plus a short random suffix |
| `started_at` | ISO timestamp |
| `build_tag` | the commit the run was measured under. Rows written before build identity landed hold the old `bN` counter and are engine-ambiguous: the mapping to a commit never existed |
| `ai_a`, `ai_b` | the two AI names |
| `seed` | the run seed (reproduces the whole run) |
| `games_requested` | how many games were asked for |
| `completed`, `dropped` | how many finished versus were abandoned |
| `provisional` | 1 if any game dropped |
| `win_rate_a` | seat A win rate over completed games |
| `win_ci` | half-width of the 95% confidence band on the win rate |
| `draw_rate` | draw rate over completed games |
| `avg_margin` | mean base-damage margin (A's view) |
| `avg_rounds` | mean game length in rounds |
| `moves_per_sec` | throughput |

**`games`** one row per game, in play order:

| column | meaning |
| --- | --- |
| `run_id`, `game_index` | primary key: which run, and the game's position in it |
| `seed` | that game's own seed (reproduces this single game) |
| `first_player` | which seat held the opening initiative (alternated each game) |
| `winner` | `player`, `opponent`, `draw`, or null |
| `rounds`, `move_count` | length of the game |
| `base_damage_a`, `base_damage_b`, `margin` | the damage detail |
| `status`, `drop_reason` | `completed`, or `dropped` with why |

The full move list is not stored for completed games (that would be gigabytes over a big run); only
dropped games are kept whole, and those go to the `failures/` files above.

## The pieces

All under `src/bench/`, pure and framework-free except the command entry point. The AI itself lives
in `src/ai/` and is described in [ai-model.md](ai-model.md).

**Every module is listed**, grouped by what it is for. A partial list is worse than none: a reader
using it to find where something lives concludes it does not exist, which is exactly what happened when
eight of eighteen modules were missing.

### Diagnostics

- `bench/decisions.ts` the blind-spot diagnostic behind `--decisions`.
- `bench/terms.ts` term sensitivity behind `--terms`: which weights could ever change a decision, and
  which do. Takes a model, so the perturbations can be driven through the shipped search rather than a
  one-ply scorer, and `--weights` narrows it because doing so is ~60x otherwise.
- `bench/cost.ts` per-decision timing over one identical corpus, behind `--cost`.
- `bench/budget.ts` node-rail exhaustion and the chain/beam split, behind `--budget`. Shares
  `cost.ts`'s corpus, so the two modes describe the same positions.
- `bench/lethal.ts` the one-turn lethal solver. Measured as an override and not shipped: the beam
  already finds 5.8 of the 6.6 points of lethal that exists.
- `bench/generalisation.ts` per-deck win rate across the coverage decks, weakest first, with the
  turn-order split, behind `--generalise`. Also what `npm run tune` measures each candidate with.

### Running games

- `bench/shard.ts` running work as N child processes, behind `--shard`. `spawnShards` is
  mode-agnostic: it is handed jobs (an id and an argv), streams each child's output to a log, reads
  back what the child wrote with `--out`, and reports the moment one finishes so its caller can bank
  the result before the parent can die. A mode supplies its own split and its own merge; `seedJobs`
  and `poolShards` are the head-to-head's. Also owns resumption: which seeds still need playing, and
  merging banked results with fresh ones.
- `bench/paired.ts` the arm-versus-control comparison, behind `--control`. Differences by seed, and
  judges the result against a tabulated t critical value rather than a computed p, because shard
  counts are small enough that an approximation would flatter a marginal result.
- `bench/status.ts` progress of a run in flight, behind `--status`, plus the `STATUS.md` an editor tab
  can follow and the pre-flight checks. Also owns the heartbeat a running shard writes: the throttled
  writer, where the file lives, and the rule that decides hung from slow. Pure reading and formatting
  apart from the heartbeat file itself, so `shard.ts` depends on it and not the reverse.
- `bench/selfPlay.ts` `playGame`: one full game, seeded, with the drop classification, conceded
  once a seat's loss is certain unless `concede` is off. A `GameWatch` sees every step, setup
  included, and the final position; an instrument's own error (`instrumented`) stops the run rather
  than reading as an engine drop.
- `bench/gameRun.ts` the one game runner, separating what a run plays from what it records. A run
  hands `runGames` a schedule (each game's seed, seating and the deck each side plays, with a key of
  the run's choosing) and a list of recorders; the runner seats each side with its own deck and AI,
  plays the game, reads it from side A, and gives it to every recorder before releasing its moves.
  `Tally` and `tallyBy` are the cheap recorder every run keeps: outcome, margin and the first-player
  halves, grouped by any key, merged by `mergeTallies` and read from side B by `reverseTally`. The
  head-to-head, the matchups, the generalisation harness, the matrix and the sweep all play through
  it and differ only in their schedules. So do the decision, term and lethal corpora (`runCorpus`):
  one AI on both seats over `corpusSchedule` (every deck in turn, seats never swapped, the opening
  balanced by `firstPlayerFor`), never conceding. They are the opt-in, expensive instruments and read
  a game from inside: `--decisions` opens a watch per game and takes the search trace from a wrapper
  round its AI, while `--terms` and `--lethal` are an AI that measures each decision before making
  it. A game the engine drops is counted in their reports and its decisions up to the drop stay in.
  The cost and budget corpus is the other run shape (positions collected once, replayed under each
  configuration) and keeps its own loop.
- `bench/runBench.ts` `runBench`: N games, alternating seat and first player, aggregated into a report.
- `bench/seating.ts` seat and first-player alternation on independent axes, so four games cover all
  four combinations once and neither advantage settles on one side. `movedFirstForA` is the one place
  aiA's seat and the first player are read together, which every first-player split goes through.
  `firstPlayerFor` is the separate rule for single-agent corpora, where the seat is not a variable and
  only the opening needs balancing.

### Deck sets and whole-pool work

- `bench/decks.ts` the fixed sealed deck, built deterministically from the ASH snapshot. Both seats
  play the same list, which removes deck strength as a variable. Also every `--decks` population, and
  the `pool-built` comparison's two decks per pool with its control (`CONTROL_DECKS`).
- `bench/coverageDecks.ts` the deck set whose union covers the whole card pool, and the decks of a format
  that mixes sets (`buildFormatDecks`).
- `bench/formats.ts` the formats behind `--format`: each one's sets, deck rules, legality and card pool.
- `bench/lockoutDecks.ts` the asymmetric wall set behind `--decks lockout`: every coverage deck facing
  one fixed, hand-built shielded-Sentinel deck (`WALL_DECK`), and the only source where the two seats
  are dealt different lists.
- `bench/matchupDecks.ts` the leader-by-base deck set the matrix plays: 18 leaders x 4 base aspects,
  each deck built from its own opened sealed pool by the pool deck builder.
- `bench/sweep.ts` the whole-pool fuzzing sweep behind `--sweep`, which reports cards **played** rather
  than decked and names anything decked but never drawn.
- `bench/playCoverage.ts` the per-card play tracking that backs it.
- `bench/setPools.ts` the card pools the bench draws on: one bundled fixture per set, `poolFor` to
  join several in canonical order, and `toFixture`, which `--fixture` uses to turn a live set listing
  into fixture rows.
- `bench/matrix.ts` the deck-strength matrix behind `--matrix`, sharded by dealing each child every Nth
  deck pair, with per-pair seeds so a sharded run is identical to a serial one. Also owns its
  resumption: which payloads on disk may stand in for running a shard again, the merge that refuses a
  set of parts that is not a whole matrix, and why the shard count cannot change between attempts.
- `bench/aiMatchups.ts` AI-vs-AI across every ordered deck pair, behind `--matchups`.

### Tuning and persistence

- `bench/tune.ts` the weight sweep behind `npm run tune`. Candidates are the named model with bent
  weights, taking their limits from the registry, so they track the shipped bot rather than a one-ply
  stand-in.
- `bench/stats.ts` the Wilson confidence interval, and the first-player split: two halves with their
  own bands plus the gap between them, banded by Newcombe's square-and-add.
- `bench/store.ts` the SQLite persistence: runs, games, matrix cells, experiments and term runs.
- `bench/reports.ts` writing a dropped game out as a replayable fixture.
- `bench/records.ts` completed games as records, behind `--record`: the record of one game
  (`benchRecord`), where a run's file goes (`recordsPath`), the writer that appends a game at a time
  and renames the file when the run ends, and which shards of a resumed run have no file. A recorder
  is a callback a run hands each completed game; `recordGames` is the game-runner recorder that calls
  it, shared by the head-to-head, `--generalise` and `--matchups`.
- `bench/cardUse.ts` a question asked of recorded games by replaying them: per bot, deck and card,
  plays and declined plays. Also owns the two predicates it shares with `decisions.ts` (a move that
  plays a card, and the hand positions the legal moves let a seat play from).

### Everything else

- `bench/triage.ts` the card-pool classifier behind `--triage`. Pure, apart from `fetchSets`. Holds
  the tool's model of the engine: implemented keywords, dispatched trigger points, unexpressible
  mechanics. Those lists shrink as mechanics land.
- `bench/trainingRows.ts` exported games as training rows behind `--rows`: one row per recorded move,
  made by replaying the record, with the replayed winner checked against the stored one, holding the
  whole state or the mover's view of it (`engine/seatView.ts`, which is not a bench module). Also owns the
  card database a record is replayed against (`trainingCardDb`, every bundled set) and the key that
  groups a game's rows.
- `bench/rowSources.ts` where `--rows` gets its games (an export file, the store of collected
  games, a snapshot of it) and the writing of their rows a game at a time.
- `bench/collectedStore.ts` the D1 store of collected games as six calls (a page of rows, every
  key, add, every game's build and replay check, keep checks, remove), the implementation that makes them through `wrangler`, loading the store as an
  archive in memory, and restoring a snapshot into it.
- `bench/refusedGames.ts` collected games that no longer replay: which `--rows` leaves out, the
  checks it keeps and the flag on a likely engine defect, the listing behind `--refused`, and its
  backup-first delete. Asks git for the build before, so not pure.
- `bench/wrangler.ts` running `wrangler` against the proxy Worker's config, and reading the JSON it
  prints. Starts a process, so not pure.
- `bench/recordArchive.ts` the in-memory SQLite archive the store is loaded into, and the snapshot:
  writing one, reading one and checking each line's key against its payload.
- `bench/main.ts` the command line: the only impure file (reads arguments, prints, saves).

## A note on trusting numbers while the engine still has bugs

Comparisons under a shared engine are robust: both AIs play the same engine, and in a mirror most
defects hurt both sides equally, so they largely cancel in a head-to-head. Absolute numbers and
fine-grained tuning decisions are more fragile, so treat any run made before the defect list is clean
as provisional, and re-run after fixes (it costs seconds). The commit id stamped on every run is what
lets you tell which engine a number came from, and a `-dirty` one tells you the run cannot be tied to
a commit at all. Re-running is cheap, so nothing is ever "thrown away" by a faulty evaluation; at
worst a design decision made on a biased comparison is revisited.
