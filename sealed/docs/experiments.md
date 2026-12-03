# Experiments

**What has been measured, and what it rules out.** Read this before proposing a change to the AI: most
of the obvious ideas have been tried, and the ones that failed cost days of compute to establish.

Nothing here is a plan. [planned-work.md](planned-work.md) holds what is next. Nothing here describes
current behaviour either: [ai-model.md](ai-model.md) owns what the model does now, and where a
measurement explains a shipped value it is recorded there as a property. This file is the **evidence**,
including the evidence for avenues that are closed.

## How to measure a change

Rules learned the hard way, each of them from getting it wrong first.

- **Read an arm against its matched control, never a theoretical baseline.** Identical bots measure
  **48.70%** over the coverage decks, not 50%, and the generalisation harness reads **50.4% ± 6.1%** on
  the same decks over a smaller sample. The baseline is a property of the schedule and the sample. The same 2,040 games read +1.1 and not
  significant against 50, and **+2.35 at p < 0.001** against a control on the same seeds: one arm, one
  dataset, opposite conclusions. Pairing also removes deck variance, which dominates the coverage pool.
- **A result that shrinks as the sample grows was never there at full size.** One arm measured 55.0% at
  80 games, 53.5% at 800 and 51.1% at 2,040. Agreement between a small screen and a larger run is not
  replication when the screen's interval is wide enough to contain almost anything.
- **Run the cheap instrument before the expensive experiment.** Term sensitivity costs an hour and cut
  a twelve-arm weight sweep to one arm by showing three of four candidate weights had not moved. The
  sweep it replaced spent 400,000 games to conclude nothing.
- **Default a new weight to off, then sweep upward.** Shipping the default before the A/B ran once
  inverted a whole reading, because the candidate was then the ablation and below 50% meant better.
- **Screen at ~80 games before booking a long run**, with a matched control. It is a disaster filter,
  never evidence of parity.
- **Measure a lethal or a threat as a single action.** Players alternate actions, so aggregate reach
  across ready units is an intention the opponent gets several chances to answer, not lethal. Reading
  it as aggregate overstated lethal threefold.
- **A corpus is filled game by game, so a short one is all openings.** A search costing 142.6 ms
  measured 5.8 ms at 30 states; a width whose real effect is 2.7% of decisions measured 0.5% at 200.
  Use 1000 states for a rate, 200 for a cost, and never compare two numbers taken at different depths.
- **A cost ratio does not tell you what is consuming the budget.** Raising the node rail made a search
  ten times slower, which read as the rail truncating nearly every decision. It truncates 4%. The
  difference was a heavy tail, and only a counter could tell them apart.
- **Self-play cannot measure a strategy neither side plays.** A shielded Sentinel shutting a lane is
  something a human builds on purpose; it appears in **0.5%** of bench decisions and never lasts a
  round, while play-testers hit it constantly. Defects of that shape need a **scripted position** as
  the acceptance criterion and an A/B gated on **non-inferiority**.
- **Measure the complaint, not a proxy for it.** "A shield is present" (15.8% of decisions) is not "a
  lane is shut" (0.5%), and board-wide is not per-arena. A precise measurement of the wrong quantity
  reads as a null and retires a real defect.
- **Prevalence justifies an attempt; it does not predict the outcome.** Shields appear in 15.8% of
  decisions and the term still measured neutral-to-harmful.
- **Influence is not incorrectness.** A weight can change many decisions and already sit at its
  optimum. Conflating the two is what motivated a sweep that found nothing.
- **Diagnose before fixing, and build the instrument if the diagnosis will not come.** Four
  consecutive explanations for one defect were wrong, each argued from the code rather than measured.
  A principal-variation readout settled it in a single run.

### Sizing a run

Size from a measured run, never from per-decision costs or core-hours: both understate, independently.
`nproc` reports 16 but the machine is 8 physical cores with hyperthreading, so twelve shards give about
**7.3x**, not 12. Memory binds before cores do, at roughly 365 MB a searching shard.

| measured run | mode | games | shards | per game |
| --- | --- | --- | --- | --- |
| `beam-reply` vs `beam-reply-shared` | A/B | 9600 | 12 | 39.6 s |
| `beam-reply` self-play | A/B | 2040 | 12 | 53.9 s |
| `greedy` matrix | matrix | 2628 | 1 | 0.164 s |
| `beam-reply` | `--decisions` | 420 | 1 | 15.0 s |

An anchor only transfers to a run of the same shape: sizing the decision diagnostic from the A/B
anchors overestimated it threefold, because they play different decks and average a different number of
decisions a game.

## What the measurements settled

### The search configuration

**Width 4, depth 3, pessimistic reply.** One move of looking at the opponent beats three moves of
looking at yourself: a reply alone beats a reply-blind beam by 4.5 points. Stacking them was expected
to be fraught, since one policy is optimistic and the other pessimistic, and they are strongly
super-additive.

| Against a reply-blind beam | Mean over 2580 games |
| --- | --- |
| reply only | 54.5% |
| reply + depth 2 | 64.7% |
| **reply + depth 3, shipped** | **67.4%** |

Depth without a reply is worth +10; depth on top of a reply is worth +12.9, because a reply at every
level makes the search proper minimax and depth compounds rather than extending lines that need the
opponent to cooperate.

**The curve peaks there.** Depth 4 at matched budgets measured 47.6% ± 1.0% over 9600 games with every
shard below 50%, so the gains run +10.2, +2.7, then negative. Width is flat over the same range.
Minimising our own score leads maximising theirs by about a point, not separably at this width.

### In a worker the search blocks the page for under a frame

Measured in desktop Chromium (headless, Playwright) against the dev server, so unminified code,
over 44 action-phase positions from six ASH coverage-deck games played by greedy. "Longest block" is
the widest gap in a `setTimeout(0)` heartbeat while the decision is under way, which is the longest
the page could not answer a click or paint; its floor is the timer's own ~4 ms clamp. Times in ms.

| | median | p90 | max |
| --- | --- | --- | --- |
| main thread: the decision | 19.3 | 787.4 | 4136.0 |
| main thread: longest block | 21.2 | 789.5 | 4137.3 |
| worker: the `postMessage` call (cloning the state) | 0.4 | 0.4 | 0.6 |
| worker: longest block | 4.6 | 4.7 | 4.8 |
| worker: time to the move | 21.5 | 815.8 | 4662.0 |

With the page's CPU throttled 4x as a **proxy** for a phone, the main-thread decision measured median
90.3, p90 3386.2 and max 18497.9; through the worker the `postMessage` call measured max 2.3 and the
longest block median 5.1, p90 5.5 and max 35.6, one position over a 16.7 ms frame. Chrome's CPU
throttling applies to the page's thread and not to its workers, so the throttled worker's time to the
move (median 23.3) is not a phone figure. **No real phone has been measured.** Play-tested on a real
phone, the AI is comfortably usable and the setting for how long it waits between decisions works;
that is a judgement from play, not a timing, so the figures above remain the only numbers.

The spread is the finding beside the worker: the median decision is well under the bench's
~143 ms mean, and the slowest one in ten costs most of a second on a desktop (on these positions,
which greedy played, not the shipped bot). On the main thread
those froze the page for their whole length; in the worker they delay only the opponent's move.

### Re-weighting is exhausted, at one ply and under search

A 146-cell interaction grid plus 8400-game validation, roughly 400,000 games, put the weight set at a
local optimum. That measured a **one-ply evaluator**, and the optimum for a leaf function is not
necessarily the optimum for a bot that plays its own scores directly, so it was retested against the
shipped search.

It holds. Of four weights predicted to become influential once lookahead landed, **one did**: the role
shift, pivotal on 12.1% of decisions against 7.7% one ply deep. Swept around its shipped value at 480
games an arm, every arm came back inside noise (largest t = 0.72 against 2.228), confirming the
plateau the original sweep found.

Two weights could not be judged at the time, because both price things that pay off across the round
boundary the search could not cross. They have since been told apart by running the same instrument
through a search that can cross it: `resourceSurplus` is alive and only at regroup, `hand.canAct` is
inert. See "Dormant and dead, told apart at last" below. Notably the one weight that woke here is the
only one of the four whose value concerns the **current** board.

A third is **provably inert**: the resource pool is priced flat, so the knee that splits it collapses
out of the arithmetic and cannot change any answer whatever it is set to.

### Splitting power by readiness is the most pivotal quantity in the model, and worth nothing

The weight set is at a local optimum, but that is a statement about **re-pricing quantities the model
already has**. Splitting one into two is a different move, and the readiness split is the clearest
case of it available.

Power is charged per point whether or not the unit can act. Readiness is priced, but only by
`readyUnit`, a **flat per-body** term that cannot express that holding nine points of unspent power
is worth more than holding two. `powerReady` splits the rate instead, and ships equal to `power` so
it is a provable no-op until swept.

Term sensitivity over 9,317 decisions puts it **first in the model by pivotal rate**:

| weight | varies | pivotal | bearing |
| --- | --- | --- | --- |
| `powerReady` | 57.4% | **9.5%** | 13.4% |
| `base` | 41.9% | 9.2% | 21.6% |
| `power` | 64.2% | 9.0% | 15.8% |
| `readyUnit` | 51.9% | 2.2% | 2.9% |
| `claimCost` | 42.3% | 0.5% | 1.6% |

A nudge changes the chosen move on 9.5% of decisions, above `power` and `base` themselves, while the
flat version of the same idea sits near the bottom at 2.2%. So readiness is worth pricing and the
existing term is the wrong shape for it, which is a different claim from "the weights are mistuned".

**Two caveats that the number cannot carry.** `--terms` runs the **one-ply** scorer, not the shipped
beam, so this sizes the evaluation rather than the bot; a deeper search sees more and may be less
sensitive. And `powerReady` overlaps `readyUnit` by construction, so sweeping one while the other is
live attributes shared effect to whichever moved.

**Pivotal is not positive.** It says the quantity can change the pick, which is what justifies a
sweep, not that changing it wins. Shields appear in 15.8% of decisions and still measured
neutral-to-harmful.

**Swept, and it is worth nothing.** Against a matched control on the same eight seeds, 2,048 games a
value:

| `powerReady` | paired difference | t (7 df) | shards favouring |
| --- | --- | --- | --- |
| 5 | +0.63 | 1.20 | 4 of 8 |
| 6 | +0.54 | 0.37 | 5 of 8 |
| 8 | -1.86 | -1.44 | 3 of 8 |

Slightly positive at a small premium, negative by a large one, nothing near significance and **no
gradient** between 5 and 6. That is the same shape that retired `initiativeHorizon`. It ships at
`power`, where it is a no-op.

The 96-game screen read **+3.12** for the cell that measured +0.54 at full size, which is the usual
lesson: a screen's point estimate is an overestimate, not a preview.

### Pivotal at the decision level is not consequential at the game level

Worth separating from the result above, because it calibrates how much to trust `--terms`.

`powerReady` is the **most pivotal weight in the model**: nudging it changes the chosen move on 9.5%
of decisions, ahead of `power` and `base`. Changing it from 4 to 5 across 2,048 games changed the
outcome of **13 games**. Five of the eight shards moved by exactly one game in 256.

So roughly one decision in ten changed, and roughly one game in a hundred and sixty. Most decisions
are not decisive, and an instrument that counts changed *decisions* cannot see that.

**The sweep was not too blunt to find it.** The same harness, on fewer games, measured -6.93 at
t = -8.16 for `initiativeExposure`. It detects effects of that size easily. The flat reading for
`powerReady` is a real null.

The practical rule: `--terms` is a screen for weights that **cannot** matter, and a high pivotal rate
earns a sweep rather than predicting its outcome. It sits alongside prevalence, which justifies an
attempt without predicting the result.

### Moving first is worth half a point

The matchup matrix pools one first-mover observation from every game, which makes this the
best-powered number the harness produces: over **54,080 games**, the first mover wins **50.59% +/-
0.42%**. Decks from a generator that allowed three copies of a Legendary read 51.2% +/- 0.6%, and the
two intervals overlap.

Either way it is small, and it explains a run of null results rather than sitting beside them. Every attempt
to make the model value turn order more highly has failed: `initiative` is monotonically harmful when
raised, `initiativeHorizon` swept to no gradient and ships at 0, and `initiativeExposure` measured
roughly -4 points per point of weight. A term cannot be worth more than the thing it prices.

It is a property of this deck generator and this model, not of the game: a human extracting more from
the initiative would not show up here.

### Leader ratings on pool-built decks: the extremes hold, the middle needs several suites

The matchup matrix rates a set's leaders against each other: 52 decks a suite (54 for SEC, 24 for IC27 with its 8 leaders), each leader on every
base aspect it does not already carry, each deck built from its own opened pool by the pool deck
builder (below), every deck against every deck at 10 games a cell. Every set was measured under
`greedy` on **four suites** (generator seeds 1 to 4) and under `beam-reply` on suite 1. A leader's
rating is its decks' average win rate. SEC's and HMW's figures come from runs after the engine fixes
for their dropped games (below); every other set's runs dropped none.

**Changing the pool suite moves a leader's rating by 3 to 5 times game noise.** Within one suite a
leader's rating carries a game standard error of about 1.2 points; across the four suites the same
leader's rating has a standard deviation of 3.7 to 6.1 points, set by set, and the spread exceeds game
noise in every set:

| set | ASH | SOR | SHD | TWI | JTL | LOF | SEC | LAW | HMW | IC27 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sd across suites | 4.0 | 4.8 | 5.0 | 4.5 | 6.1 | 5.3 | 5.0 | 3.7 | 4.8 | 5.6 |
| pooled chi2/df (df 54; IC27 df 24) | 9.8 | 16.0 | 17.2 | 14.9 | 25.8 | 21.4 | 17.4 | 8.7 | 14.4 | 9.4 |

Single leaders move much further: JTL's Boba Fett read 46.5% on one suite and 73.8% on another, LOF's
Morgan Elsbeth 61.8% and 35.6%. A pool decides which cards a leader can have at all, so a suite is a
sample of decks, not just of games, and **one suite is not enough to rank the middle of a set**: with
leaders 2 to 3 points apart there and 4 to 6 points of suite noise, the middle order is mostly the
suite. **The extremes are stable.** Each set's weakest leader by the four-suite mean is in the bottom
three of every one of its four suites (40 suites in all), last in 32 of them. The strongest is in the
top three of 38 of the 40 and first in 33; the two exceptions are SOR's Leia Organa, sixth on one suite, and JTL's Rose Tico,
fifth on one.

Strongest and weakest three by the `greedy` mean, as mean +/- sd across the four suites, with the
`beam-reply` suite 1 rate in brackets (about +/-2.4 at 95% each):

| set | strongest | weakest |
| --- | --- | --- |
| ASH | Grand Admiral Sloane 80.5 +/- 1.3 (70.3), Baylan Skoll 69.2 +/- 3.7 (64.5), Ahsoka Tano 64.7 +/- 3.6 (67.4) | Grand Admiral Thrawn 34.4 +/- 3.3 (40.1), Bo-Katan Kryze 29.7 +/- 4.0 (37.4), Grogu 19.0 +/- 2.5 (17.3) |
| SOR | Leia Organa 70.7 +/- 8.7 (67.8), IG-88 69.1 +/- 3.7 (41.4), Sabine Wren 62.8 +/- 2.7 (57.6) | Grand Inquisitor 38.0 +/- 2.3 (33.8), Grand Admiral Thrawn 36.3 +/- 4.5 (42.5), Emperor Palpatine 26.8 +/- 3.8 (48.6) |
| SHD | Fennec Shand 71.8 +/- 3.7 (63.9), Han Solo 64.3 +/- 3.7 (50.7), Bossk 61.3 +/- 4.7 (59.7) | Doctor Aphra 36.7 +/- 6.2 (33.8), Hunter 31.1 +/- 4.0 (36.2), Jabba the Hutt 30.7 +/- 3.2 (32.7) |
| TWI | Anakin Skywalker 71.6 +/- 4.5 (65.1), Obi-Wan Kenobi 70.1 +/- 2.2 (63.7), Ahsoka Tano 67.3 +/- 8.5 (61.4) | Mace Windu 35.9 +/- 4.0 (47.0), Nala Se 34.6 +/- 3.4 (30.4), Chancellor Palpatine 20.9 +/- 2.6 (25.5) |
| JTL | Rose Tico 64.7 +/- 6.2 (68.3), Boba Fett 61.5 +/- 11.4 (39.5), Poe Dameron 60.3 +/- 1.9 (61.5) | Grand Admiral Thrawn 40.7 +/- 9.0 (29.3), Admiral Trench 31.9 +/- 2.5 (33.0), Admiral Ackbar 29.0 +/- 4.9 (47.7) |
| LOF | Cal Kestis 73.4 +/- 3.3 (67.8), Third Sister 68.6 +/- 3.3 (60.8), Obi-Wan Kenobi 64.3 +/- 1.0 (66.0) | Barriss Offee 34.5 +/- 2.9 (39.3), Rey 31.7 +/- 2.0 (39.3), Avar Kriss 25.0 +/- 4.6 (17.4) |
| SEC | Colonel Yularen 70.9 +/- 3.4 (63.0), Leia Organa 63.1 +/- 1.8 (69.6), Dedra Meero 62.2 +/- 2.5 (50.5) | C-3P0 36.5 +/- 5.3 (43.8), Padmé Amidala 33.3 +/- 3.5 (41.0), DJ 25.0 +/- 5.7 (29.3) |
| LAW | Chewbacca 77.0 +/- 2.5 (55.6), The Client 63.4 +/- 3.1 (61.2), Leia Organa 58.5 +/- 4.0 (47.9) | Lando Calrissian 36.1 +/- 2.2 (44.2), Jabba the Hutt 29.3 +/- 3.7 (38.8), Director Krennic 27.3 +/- 1.6 (32.9) |
| HMW | Tarfful 77.5 +/- 2.3 (73.1), The Warrior 65.1 +/- 4.0 (60.6), Omega 63.3 +/- 1.5 (66.7) | Maz Kanata 33.0 +/- 3.0 (31.0), Maul 23.7 +/- 3.7 (28.2), Grand Moff Tarkin 17.3 +/- 0.7 (14.4) |
| IC27 | Kylo Ren 66.6 +/- 1.4 (61.8), Darth Maul 61.3 +/- 3.3 (56.3), Luke Skywalker 54.6 +/- 7.5 (66.7) | Asajj Ventress 40.8 +/- 3.6 (40.3), Princess Leia 39.4 +/- 7.8 (35.8), Darth Vader 29.6 +/- 5.8 (26.7) |

**`beam-reply` compresses the ratings toward 50% relative to `greedy`.** On the same suite 1 decks the
standard deviation of leader ratings is narrower under `beam-reply` in all ten sets, by 0.3 to 2.1
points (ASH 14.5 to 12.4, LAW 10.9 to 9.1). The two models agree on most extremes and disagree sharply
on a few leaders, which says the rating describes the model as well as the leader: LAW's Chewbacca is
first under `greedy` (77.0%) and sixth under `beam-reply` (55.6%), where Vel Sartha leads at 69.7%;
TWI's Quinlan Vos is fourth under `greedy` (66.0%) and first under `beam-reply` (74.2%); SOR's IG-88
reads 69.1% and 41.4%, and Emperor Palpatine 26.8% and 48.6%. Which model is nearer real play is not
measured.

**The dropped games did not bias the ratings.** SEC dropped 195 games across the four `greedy` suites
(34, 33, 57 and 71) and 35 under `beam-reply`, and HMW 11 in one `greedy` suite and 44 under
`beam-reply`, through two engine defects. On the same seeds after the fixes, SEC drops 0 in every
`greedy` suite and 8 under `beam-reply`, and HMW 0 under both. The engine is deterministic on a seed, so
a rerun differs from the original only in the cells whose drops changed, and no leader's rating moved
by more than 0.23 points (`beam-reply`) or 0.13 (`greedy`), against about 1.2 points of game noise. SEC's
8 remaining drops share one shape: each is `stuck` on Chairman Papanoida's optional Disclose with no
legal move, after an event's own choice of hand cards was answered partway through it. Every one is a
Governor Pryce deck's game. A choice answered a step at a time now keeps its place ahead of waiting
ones (`choices.md`, "Nesting is a layer"), and replayed on that, none of the 8 sticks.

**The leaders once read as hard to build stay at the bottom when the deck is built for them.** On
whole-set decks the bottom of ASH was put down to leaders that need specific cards a deck built without
regard to its leader rarely supplies:

- **Grogu** is **0 power**, deploys only when a Unique unit costing 4 or more is played, and his auras
  work only in combat (+1/+0 while another friendly unit defends, -1/-0 to the defender while one
  attacks). His deploy can be used again after he is defeated, and that is correct: CR 3.4.5 retires
  only a leader's Epic Action, and his deploy is a triggered ability.
- **Bo-Katan Kryze** deploys when resources plus friendly Mandalorian units reach 10, so she needs a
  board of Mandalorians.
- **Moff Gideon** gains keywords from Imperial units in the discard pile, so he needs Imperial units
  that carry them.
- **Vane** defeats a friendly upgrade to deal 2 damage to a base, which only pays on an upgrade worth
  less than that. In practice that means Shield and Advantage tokens, and when to spend one rather than
  keep it is a judgment the model has no term for.

The pool deck builder fills toward the leader and splashes on purpose, and Grogu is still last of ASH
under both models (19.0% and 17.3%), Bo-Katan Kryze second last (29.7%, 37.4%) and Moff Gideon fourth
from the bottom (40.6%, 41.3%). Vane reads 50.4% and 44.7%, and The Mandalorian 46.2% and 56.5%,
middle-of-the-set numbers inside the suite noise. So for Grogu and Bo-Katan, a deck built toward them
from a real pool does not rescue them; whether the pool rarely holds what they need or the bot
misplays them is not separated. Ezra Bridger and Luke Skywalker, at the top on whole-set decks, read
63.4% and 53.2% under `greedy` on pool decks.

**Sabine Wren's one misplay was the search's horizon, not her card.** Her ability has the opponent give
2 Advantage tokens to one of their units, and in return the next unit she plays this phase gains
Shielded. In one recorded game the bot used it with no ready resources, after the player had claimed,
and then passed, so the tokens were a pure gift; in another it used it with 4 resources ready and
followed with a 4-cost unit. Walked on the replays, the misplay was not a missing check on whether a
unit could still be played: the evaluation does not read the grant at all. It was the search scoring
the ability's line on the mid-round board while `pass` was scored past the round boundary (see "Once
they have claimed, every line ends in our pass" in [ai-model.md](ai-model.md)). With the closing pass
modelled the bot passes there and still plays the second game's line. On pool decks with the closing
pass modelled, ASH's Sabine Wren reads 43.5% +/- 4.8 under `greedy` and 42.6% under `beam-reply`, in
the lower middle of the set.

**On whole-set decks, the generator moved ratings by more than its error bars.** On the same 52 leader
and base pairings, a whole-set generator that allowed three copies of a Legendary rated Moff Gideon
**12.2 points** higher and Grand Admiral Sloane **8.0** higher than one that did not, where a
difference between the two readings carries about +/-2.7. With pool suites the same effect appears
between suites of one generator, as above. Aggression was the weakest base aspect on whole-set decks,
45.9% against 50.4% to 52.1% for the other three; it has not been read on pool decks.

### Matchup and generated decks are built from an opened sealed pool

Each matchup deck, and the setup screen's generated deck, is built from **six packs opened from one
set** (`deckgen/packs.ts`), plays only the copies those packs held, and builds on any Common base of
the set or a rare base the pool opened. Coverage decks still build from the whole set, since their job
is reaching every card.

Measured over 40 seeds for every non-Special leader of each of the nine sealed sets (640 decks a set):

- **Every pool fills a legal deck**, at the base's size. Under the whole-set shape rules 42% to 82%
  of decks came out short, though the median pool holds 35 to 38 on-aspect playables: the shape caps
  were the limit, not the pool. So a pool deck is held to legality alone, and the shape rules are
  what the generator aims for.
- **Splashing to fill is rare.** 0% to 10.5% of decks need off-aspect cards to reach their size (LOF
  highest, then SEC at 4.8%), averaging 1 to 4.4 cards when they do, mostly for a leader with one
  aspect. A deliberate splash is another matter (below).
- **Most pool decks miss a shape rule.** 4% to 36% pass every curve, type, rarity and alignment rule,
  against all of them for a whole-set deck.
- **A rare base** is used in 4% to 9% of decks for a set printing them, only when opened.

The pack model rests on three **estimates** rather than published rates: a rare leader in 1 pack in
8, the foil slot's rarity in the pack's own 9:3:1 split, and no repeated common or uncommon within
one pack.

### Building a pool deck as a player would wins on LAW, and is level on ASH

The pool deck builder chooses the leader and base by the pool (a turn-1 veto, then Legendary and Rare
cards, then removal), fills toward turn-1 plays and removal, splashes up to 2 strong off-aspect cards,
and on a base that waives one penalty always takes one more (see [architecture.md](architecture.md)).
Its decks differ from a random-leader pool deck the way they were meant to. Over 100 pools a set,
built against random-leader:

| set | turn-1 plays | removal (exhaust half) | Legendary + Rare | pairing under the veto | deliberate splash | free splash |
| --- | --- | --- | --- | --- | --- | --- |
| ASH | 8.44 / 8.20 | 5.12 / 4.54 | 4.33 / 2.16 | 0 / 5 | 75% of decks, 1.4 cards | none |
| SOR | 8.53 / 8.36 | 4.23 / 2.77 | 3.82 / 1.60 | 0 / 8 | 68%, 1.4 | none |
| LOF | 8.19 / 7.64 | 4.67 / 3.73 | 4.07 / 1.82 | 0 / 14 | 72%, 1.5 | none |
| HMW | 8.05 / 8.48 | 4.79 / 4.13 | 4.35 / 1.66 | 0 / 3 | 93%, 1.8 | none |
| LAW | 7.71 / 7.76 | 5.00 / 2.81 | 4.16 / 1.39 | 0 / 2 | 89%, 1.7 | every deck |

`--decks pool-built --control`, identical bots, paired against the random-leader deck on both sides of
the same pools:

| AI | set | games a side | built minus control | se | shards favouring built |
| --- | --- | --- | --- | --- | --- |
| `greedy` | LAW | 400 | **+6.00** (t 2.57, significant) | 2.33 | 8 of 10 |
| `greedy` | ASH | 800 (two blocks of 10 x 40) | +1.38 | 2.4 | 10 of 20 |
| `beam-reply` | ASH | 120 (10 x 12) | -2.50 | 8.43 | 5 of 10 |

The `beam-reply` row is a screen (half an hour for arm and control), wide enough to contain anything
from a clear loss to a clear gain.

**On LAW the built decks win; on ASH they do not measurably.** LAW is where the free splash applies,
and the random-leader control takes none, so the free card is the likely carrier of the LAW gain; the
parts were not separated. On ASH, twice the Legendary and Rare cards, more removal and no vetoed
pairing buy nothing measurable.

**A splash must be valued with its penalty paid in full.** Valuing a card at its played cost per
resource paid let the penalty pay for itself, an event's worth being read off its cost: it splashed in
91% to 98% of decks and read -2.25 (se 2.8) on ASH over 800 games. At printed cost per resource paid,
splashing falls to 68% to 93% and ASH reads level. With splashes off entirely, the old valuation read
+0.50 (se 3.5), so splashing was not the whole of it either.

**The removal classifier** reads printed text. Per set, the cards it counts:

| set | deck cards | removal events | removal units (When Played) | exhaust | token events under 3 |
| --- | --- | --- | --- | --- | --- |
| SOR | 222 | 22 | 10 | 7 | 0 |
| SHD | 236 | 13 | 9 | 3 | 0 |
| TWI | 227 | 22 | 14 | 4 | 3 |
| JTL | 231 | 19 | 6 | 8 | 1 |
| LOF | 234 | 13 | 10 | 6 | 0 |
| SEC | 238 | 17 | 15 | 5 | 2 |
| LAW | 234 | 14 | 15 | 5 | 0 |
| IBH | 47 | 4 | 3 | 1 | 0 |
| ASH | 238 | 10 | 17 | 6 | 0 |
| HMW | 238 | 12 | 14 | 5 | 1 |

A hand-read sample across these sets found every one of 25 cards classed as removal, 10 as exhaust
and 25 near misses (removal words, classed as neither) correct by the definition. An earlier draw
found 4 false positives in 25, all units of your own (played from your deck or discard pile, or
attacked with) or a comma inside a noun phrase; each is now a labelled test case. Outside the
definition and so never counted: a -X/-X debuff, and "attack with a unit".

### Per-card win rates are not measurable at this scale

Rebuild every deck (the generator is deterministic), join to deck win rates, and group by card and
copy count. It does not produce card quality, and the reason is worth recording so it is not retried
unchanged.

More games do not fix it. Over the 52-deck suite at 40 games a cell a deck's rate carries about +/-2
and the median card row rests on **12 decks**, yet **40 of 94 rows** share their exact value with
another row. The two top-scoring cards both read +7.2 against their leader's mean because they sit in
the *same four decks*: one set of decks' win rate under two names, not two observations of card
quality.

The generator is also narrow. **85 distinct cards** appear across all 52 decks, so most of the set is
never measured at all.

Three confounds stack. A deck's rate is dominated by its **leader** (17% to 68%), and a card is only
legal where its aspects are covered, so a raw mean mostly measures which leaders may play it;
subtracting the leader's mean removes that one. Cards chosen by the same heuristic **travel
together** and cannot be separated. And the generator picks by its own scoring, so the result partly
measures **what the generator likes** rather than what wins.

### The hidden information is small, and what matters is public

A one-action lethal is available to the opponent in **2.2%** of decisions and is **absent before round
5** (twice in 60,749 decisions across rounds 1 to 4). Of the positions where they could finish, **86%
are unavoidable**: every legal move leads there and no policy recovers them.

All of that was measured from **public** information, so the headroom belongs to evaluation and search
rather than to a belief model.

### A decided game is lost every time, and stopping it early saves almost nothing

A seat is **decided** when, in the action phase, every legal move hands the opponent a one-action lethal
on their turn. Measured over the coverage decks with that reading, pending choices included (the
`--decisions` readout now reports the narrower `lossIsCertain`, which leaves them out, so it reads
lower: 14 of 144 seat-games over the same 72 greedy games, all lost):

| | greedy, 240 games | beam, 72 games |
| --- | --- | --- |
| Seat-games that reach it | 21.0% | 14.6% |
| ...that then lost | **101 of 101** | **21 of 21** |
| ...whose opponent finished on its very next action | 86.1% | 66.7% |
| Actions played after the loser was decided | **1.2%** | **0.9%** |

**Stopping a decided bench game early is not worth building for the time.** About 1% of all actions
follow the decided point, which is the whole saving, and the games are over in a round or two anyway.
The bench concedes regardless, because it shares one driver step with the app, where the offer is
the point.

**The predicate is safe to concede on.** No decided seat has won, under either AI. The opponent does
not always finish on its next action (a third of the time under `beam`, which takes another winning
line first), but it always finishes.

**Conceding there saves the bench almost nothing either.** The bots concede on `lossIsCertain`, which
also requires that no choice is pending, since an offer cannot be made mid-ability. Three quarters of
decided points fall while the loser is answering a choice of its own (16 of 21 over 48 greedy games),
so self-play concedes at a quarter to a half of them: about 0.5% of actions under greedy, and **none
in 48 beam games**, whose wall clock moved by 0.1% with concession on, which is noise. Offering
mid-choice would reach the rest, at the cost of handing over the turn with a choice still open; at a
ceiling near 1% it was not built.

**The looser `unavoidable` exposure is not a decided position, and conceding on it would throw games
away.** It asks only whether the opponent *could* finish, so it also counts moves after which the phase
ends or we act again. Over 72 greedy games, 58% of seat-games reached it, the opponent took the very
next action after only 48% of them, and **only 77% of those seats lost**.

### A real lethal solver is worth very little

A one-ply lethal check reads only damage already on the board, so an event finisher, a pump or a
when-played base hit is invisible to it. A full solver that sees the hand, the leader and
Sentinel-clearing lines closes that gap, and the shipped beam already finds **5.8 of the 6.6 points**
of lethal that exists. Wired in as an override it measured **+0.8 points** over three seeds and 2580
games: same sign every time, indistinguishable from neutral, not shipped.

**That +0.8 is a lower bound, not a value.** The arm ran with its node budget binding, so it was a
solver that abandoned most of its searches part way through rather than the one the design specifies.
See the sizing below for how far short the budget falls.

### The lethal solver's node budget is what binds, not its depth

The solver takes a depth and a node budget, and the budget is described as a safety rail. It does not
behave as one: at the budgets in use it fires on nearly every call, so a figure recorded against a
solver depth describes where the budget cut rather than the depth its name advertises.

Two readings agree on where a budget stops binding, and **cost is the sharper of the two**. The count
of lethal positions found stops rising, and so does the wall clock per call. A search that terminates
on its own cannot spend a budget it is given, so a cell whose cost is still climbing is still
truncating, while a flat count can also just mean there was nothing more to find.

Over a fixed 142-decision corpus (2 coverage decks, one game each), as lethal positions found and
milliseconds per solver call:

| solver depth | 4,000 | 40,000 | 200,000 | 1,000,000 | budget needed |
| --- | --- | --- | --- | --- | --- |
| 2 | 12 / 13 ms | 14 / 20 ms | 14 / 20 ms | 14 / 21 ms | ~40,000 |
| 3 | 10 / 29 ms | 15 / 93 ms | 16 / 104 ms | 16 / 103 ms | ~200,000 |
| 4 | 11 / 31 ms | 13 / 151 ms | 16 / 361 ms | 16 / 397 ms | ~200,000 |
| 5 | 11 / 29 ms | 13 / 170 ms | 15 / 473 ms | 16 / 1,078 ms | over 1,000,000 |
| 6 | 10 / 27 ms | 13 / 164 ms | 15 / 475 ms | 16 / 1,181 ms | over 1,000,000 |

**The requirement grows faster than linearly**, so a budget scaled as `depth * 4000` is the wrong
shape as well as the wrong size: depth 2 needs five times that expression and depth 5 more than
thirty times it.

**The monotonicity invariant holds only once the budget is lifted.** At 4,000 nodes depth 4 finds
fewer lethal positions than depth 2 (11 against 12), and at 40,000 it still does (13 against 14),
which depth alone cannot produce.

**Read that table for the budget column only.** It is a 142-decision corpus and it misleads about
everything else: it holds sixteen lethal positions, every depth from 3 up finds all sixteen, and the
beam independently finds all sixteen too, so `beam missed` is zero in all twenty cells. A corpus that
small is mostly openings, which is the same distortion `--cost` carries, and it under-reads the cost
per call by three to four times.

### What a solver that finishes actually buys

Over the full coverage corpus (42 decks, one game each, 3,119 decisions, identical in every cell,
with the beam arm fixed at `DEFAULT_BEAM_LIMITS` so only the solver varies):

| solver depth / nodes | lethal found | beam missed | ms per call |
| --- | --- | --- | --- |
| 4 / 4,000 | 192 | 20 | 39 ms |
| 2 / 40,000 | 161 | 1 | 62 ms |
| 3 / 200,000 | 194 | 11 | 444 ms |
| 4 / 200,000 | 212 | 25 | ~780 ms |

**`beam missed` is a property of depth, not of budget.** The beam searches three actions, so a solver
at depth 2 or 3 is looking at a horizon the beam already covers and finds almost nothing it misses:
one position at depth 2, eleven at depth 3, against twenty-five at depth 4. Headroom lives entirely
in lines longer than the beam can reach.

**Lifting the rail costs 20x and buys a quarter more headroom.** At depth 4, going from 4,000 nodes
to 200,000 moves `beam missed` from 20 to 25 of 3,119 decisions, 0.6% to 0.8%, for 39 ms to about
780 ms a call. Four runs of that same cell measured 755, 772, 772 and 798 ms, so per-call cost
carries roughly 5% run-to-run variance and is not worth quoting to three figures. That is the price of the override the design specifies, against the one that was measured.

**Whether 200,000 is enough at this corpus size is not established.** The budget column above was
sized on the 142-decision corpus, which under-reads cost several-fold, so the point where cost stops
climbing may sit higher here. Nothing above depends on it: 200,000 is a lower bound on the budget a
depth-4 solver wants, and the cost of that solver is therefore also a lower bound.

**A funded solver is close to inert at game level.** Screened at 80 games against a matched `beam`
control on the same eight seeds, `beam-lethal:4x3:4:200000` measures a paired difference of **-1.25
points** (sd 6.41, t = -0.55 on 7 df, 1 of 8 shards favouring the arm). Eighty games is a disaster
filter and cannot establish parity, so the number to read is not the -1.25: it is that **five of the
eight shards measured a difference of exactly zero**, meaning the arm and the control played
identical games. An override that fires on 0.8% of decisions mostly does not reach the result, which
is the same fact the decision-level slice states, confirmed at the level that pays for it.

### The lethal gate's cheap saving is the power bound, not a later round

Every gate is a way of not finding a line, so each is scored against a solver running **ungated** on
the same corpus: `skipped` is the compute saved, and `COST A WIN` counts positions the gate declines
where a line existed **and the beam also misses it**. Only that last number is a loss, and a variant
is usable only at zero.

Full coverage corpus, 3,119 decisions, solver at depth 4 and 200,000 nodes:

| gate | skipped | had lethal | cost a win |
| --- | --- | --- | --- |
| shipped: round 4+, skip single-action | 40.8% (1,273) | 51 | 0 |
| round 5+ | 62.8% (1,960) | 59 | 3 |
| round 6+ | 82.0% (2,559) | 136 | 12 |
| power bound on | 61.8% (1,928) | 51 | **0** |
| power bound on, round 5+ | 72.6% (2,265) | 59 | 3 |
| single-action check off | 39.2% (1,222) | 0 | 0 |

**Round 4 cannot be skipped.** It carries 688 decisions and 9 lethal positions, 3 of which the beam
misses, so a `minRound: 5` floor throws away 3 of the 25 positions that are the feature's entire
headroom. Rounds 5 and 6 are where lethal concentrates, but the tail into round 4 is not empty and it
is disproportionately the part worth having.

**The power bound costs nothing here and saves a third of the calls.** It skips 655 decisions beyond
the shipped gate and **not one of them held a line**: `had lethal` is 51 either way. Solver calls fall
from 59.2% of decisions to 38.2%.

That is a measurement on this card pool rather than a proof. The bound sums printed power, so an
event that deals damage with none is invisible to it, and the reason it measures safe is that a lethal
carried entirely by events does not occur in this corpus. A set with stronger damage events would need this
re-run before the gate could be trusted, and the failure would be silent.

**`skipWhenSingleAction` is nearly inert**, worth 51 decisions of skipping in 3,119. It accounts for
every one of the shipped gate's lethal skips, all safe because a single-action win is one the
evaluation cannot get wrong.

### A lossy gate on ready damage skips 77% of decisions for nothing

Every gate above is admissible: it sums generously so it can never skip a real line, and that safety
is exactly why each saves so little. The alternative is to start from what can actually attack now,
ready units plus the leader (which deploys ready), and allow a fixed number of points for what might
materialise from a pump, an upgrade or an event that deals damage. That is deliberately lossy, so the allowance is
a measurement rather than a judgement.

Same corpus, 3,119 decisions:

| gate | skipped | had lethal | cost a win |
| --- | --- | --- | --- |
`time left` is the share of solver work surviving the gate, which is the only column a cost decision
rests on. Every other column counts decisions.

| gate | skipped | cost a win | time left |
| --- | --- | --- | --- |
| ready damage + 0 | 95.0% | 15 | 14.0% |
| ready damage + 3 | 90.1% | 4 | 22.5% |
| ready damage + 5 | 85.5% | 3 | 32.7% |
| ready damage + 7 | 80.5% | 3 | 50.1% |
| ready damage + 8 | 76.9% | **0** | 55.9% |
| ready damage + 10 | 71.8% | 0 | 69.8% |
| ready damage + 12 | 65.6% | 0 | 81.1% |

The quantity must be **power, not reach**. `unitReach` reads a Sentinel-locked unit as zero, so a
reach-based gate would skip the positions where the solver's job is to clear the blocker or grant
Saboteur so that ready power reaches the base.

**Eight is the first safe value, not a comfortable one.** Seven still costs 3, and the zero at eight
is measured against 25 headroom positions in total. Ten and twelve buy margin at a third and a half
of the saving.

### Counting skipped decisions overstates every gate's saving

The same run, read as time rather than decisions, says the gates were never doing what their skip
rates suggest:

| gate | skipped | time left |
| --- | --- | --- |
| shipped: round 4+, skip single-action | 40.8% | **97.2%** |
| single-action check off | 39.2% | 97.2% |
| power bound on | 61.8% | 64.0% |
| ready damage + 8 | 76.9% | 55.9% |

**The shipped gate declines 40.8% of decisions and saves 2.8% of the time**, because the positions it
skips are the cheap ones. `skipWhenSingleAction` saves nothing measurable at all. The best safe
variant found, a lossy ready-damage gate at slack 8, is worth **1.79x** rather than the 2.6x to 4.8x
that extrapolating from per-class node means predicted.

**The cost lives where the feature does.** Solver time concentrates in the complex late-game boards
where lethal is plausible, and those are exactly the positions no gate can decline without losing
lines. The evidence is how tight the boundary is: slack 7 leaves 50.1% of the work and costs 3
winnable positions, slack 8 leaves 55.9% and costs none. There is no large safe saving left on this
axis.

### A second opinion on a tie is worth +2.35 points

When the pessimistic search rates several candidates equal, re-searching only those under an optimistic
reply and taking whichever now leads is worth **+2.35 points** (t = 4.94 on 11 df, p < 0.001, 11 of 12
shards positive, 2,040 games against a matched control) for **+2.1%** per decision.

**It is the only intervention in this whole sequence that measured positive**, and it is a *search*
change rather than an evaluation one. It also fixes no specific reported defect: the aggregate is its
whole case.

One ply is **not** the right second opinion, which was the original proposal. It gets the
shielded-Sentinel lockout wrong, preferring passing, where an optimistic reply separates the same
position correctly. When the worst case cannot tell two moves apart, the upside can.

It **resolves far less than its name suggests**, which is worth knowing before building anything on top
of it: 86.4% of the ties handed to it are still level afterwards, narrowed from an average 3.2
candidates to 2.4. The +2.35 stands, because resolving 13.6% of a 38% tie rate still moves about 5% of
decisions.

### Charging for doing nothing is worth +2.43 points

The bot made **2.7 discretionary mid-round passes a game**, against roughly 0.15 for a competent
player: passing while play continued, handing the opponent that many free turns. Charging `pass` 8
evaluation points at the root brings it to 0.21 and measures **+2.43 points** (t = 3.19 on 11 df, 10 of
12 shards positive, 2016 games against a matched control).

**It was built to fix a behaviour, not to win games**, and the bar set beforehand was non-inferiority:
self-play cannot normally see a habit both sides share, so a flat result was the expected outcome of a
success. It measured positive instead, which the mechanism explains without strain, since the opponent
was being handed 2.7 turns a game for nothing.

The charge cannot be an evaluation weight. `evaluate` prices boards, and passing barely changes the
board, which is the whole defect. It belongs on the candidate, in the search, where moves are compared.

The response curve, in mid-round passes a game: **2.71 at 0, 0.67 at 4, 0.36 at 6, 0.21 at 8, 0.10 at
12, 0.02 at 16 and above.** 8 is the smallest value inside the target band rather than the best value
found; whether 12 wins more is unmeasured.

**Overcharging is the failure mode to watch**, since a bot that must not pass will play a card for no
benefit instead, which is worse than the habit being fixed. Forced passes are the tripwire, because
emptying a hand means running out of legal moves sooner, and they move only from 223 to 232 across the
whole range. It did not appear at any value tested.

Two measurement notes that cost time to learn. Every round ends with a pass by construction, so a raw
pass count is dominated by structure at ~5.3 forced passes a game: **the defect is only visible once
mid-round passes are separated out**. And ending a round is not the defensible pass, because claiming
makes you done for the round rather than passing out of it, so the only pass that ends a spent round is
the forced one.

### The pass charge is right at 8

`pass=12` against the shipped `pass=8` measured **+0.55 points** (t = 1.37 on 11 df, 6 of 12 shards
favouring, sd 1.38, 2016 games against a matched control). The interval runs about -0.3 to +1.4, so a
larger charge is not established as better and cannot be much better if it is.

8 stays for a second reason beyond the number: it is the smaller charge, so it applies less pressure
toward the failure mode the whole design is bounded against, playing a card for no benefit rather than
passing. The response curve is in the entry above.

### Charging more for a claim is the wrong direction

Taking the initiative forfeits the rest of your actions this round. `claimCost` prices that by
counting **ready units** forfeited and nothing for the cards a claim stops you playing, so claiming
while holding an affordable body is free. That looks like an under-charge worth fixing. It is not,
for two reasons that point the same way.

**The axis is saturated.** A 146-cell grid swept `initiative` against `claimCost`, and the chosen
cell was confirmed at +0.62% across six paired seeds and 100,800 games. Whatever is left on this axis
is smaller than that.

**The residual points the other way.** Removing the charge entirely, `claimCost: 0` against the
shipped bot on matched seeds, measured **+2.50 points** (sd 14.88, t = 0.48 on 7 df, not significant,
80 games). That is a disaster filter rather than a result and it establishes nothing on its own, but
it found no disaster and its sign says the existing charge is if anything already too high. It
matches the note recorded on the weight itself, that `claimCost: 0` measured 50.6% against 50.7% at
`initiative: 1`.

Adding a second charge to an axis that is already saturated, and whose residual sign is negative, is
not worth the compute it would take to resolve.

**The reason a claim can be right while holding cards is real, and already priced.** Everything
readies at the regroup phase, and the shipped search never crosses that boundary, so both halves of
the trade are invisible to it. `initiativeHorizon` is exactly that term, for the case where the
holder is the side facing lethal next round. It measured +1.87 at one weight and **ships at 0**.

### Pricing an insecure hold on the initiative is actively harmful

There is a real gap in how the initiative is modelled. Taking it is once per round across both
players, so until someone takes it the holder's grip is contingent. `initiativeValue`'s `holding`
term reads only **who holds the counter**, which a claim does not change when you already hold it, so
a **denial claim** scores as pure `claimCost` with no benefit. The bot therefore cannot ever make
one, at any weight: the benefit side is arithmetically identical either side of the claim.

`initiativeExposure` closed that gap by charging the holder, while the counter is still takeable, for
reach locked up in exhausted units (`reachSteady - reachThisRound`) on both boards. It resolves two
of the three scripted positions in `aiRoundBoundaryScenarios.test.ts` that the shipped model plays
wrongly.

It also loses, monotonically, against a matched control on the same seeds at 1,024 games a value:

| `initiativeExposure` | paired difference | t (3 df) | shards favouring |
| --- | --- | --- | --- |
| 1 | -0.98 | -0.66 | 1 of 4 |
| 2 | **-6.93** | **-8.16, significant** | **0 of 4** |
| 4 | **-16.50** | **-7.35, significant** | **0 of 4** |

Roughly **-4 points per point of weight**, a dose-response clean enough to rule out noise: at weight 4
the arm wins **36.0%** against the control's 52.5%, which is worse than the always-claim
configuration below.

**The mechanism is the always-claim failure mode**, and it is pinned by a test rather than inferred.
Claiming removes the whole charge in a single action, so once a real amount of reach is exhausted,
which mid-round is most of it, nothing else competes with `weight x stake`. With 24 points of
exhausted reach the bot attacks at weight 0 and takes the initiative at weight 2. Giving up the rest
of every round is already priced elsewhere: `claimCost: 0`, the always-claim configuration, measures
**41.1%**.

Suppressing plays was the obvious suspect and is **not** the cause: a 6-power body is still played at
weight 2, because the body is worth far more than the charge.

**The gap is real and the fix is not this.** A term that makes claiming attractive in proportion to a
board-wide quantity will always over-claim, because the quantity is large in exactly the positions
where the rest of the round is worth most.

### A tied initiative is worth nothing either way

`beam-claim-ties` (always take a tied initiative) against `beam-hold-ties` (never take one) measured
**+0.00 points** (sd 0.84, se 0.24 over 12 shards, 5 of 12 favouring, 2016 games). The spread is
non-zero, so the arms genuinely diverge; the per-shard differences scatter both ways and cancel.

So the seeded coin flip that ships is the right answer, to within about half a point. **Reading both
extremes is what makes that legible**: a single arm against the flip cannot separate "balanced" from
"underpowered to detect", and at 80 games those same arms read +1.25 and +0.00, which settles nothing.

It does **not** rule out a conditional policy. A zero gap between two blanket arms is also what you
would see if taking were right half the time and wrong the other half, which the split of tying
candidates hints at: attack 46%, pass 38%. The ceiling is low enough not to chase it, since on the
corrected metric the tie is **2.0% of claim offers** (2.0 / 2.1 / 2.1 over three seeds), the lowest
tie rate of the five decision kinds.

### A class of upgrades is invisible to a board evaluation

Some upgrades do nothing when played and everything later: -3 power while attacking a base, doubled
incoming damage, damage to the host when its attack ends, a tax on every ready. **The evaluation
prices boards, so it cannot tell a friendly target from an enemy one**, and the seeded pick decides.

It only bites when nothing can act inside the horizon. Where the host or the enemy target can attack,
the search plays it out, the engine applies the effect, and it chooses correctly: **5 of 5 over 126
games**, and 4 against 16 on a scripted board. Where nothing can act, every target scores the same.
"The search is blind to this" and "the search returned a tie" are therefore the same set of positions,
which is why a **tie-only** rule covers the whole defect and can never overrule a real judgement.

Two signals, in order, because neither alone is sufficient across the ASH pool:

- **The computed delta first**, comparing the host's power, HP and keywords with and without the
  upgrade in the contexts where conditional effects apply. Catches the stat penalty and the damage
  multiplier.
- **The CONDITION trait only when the delta is silent.** Two of the five work through granted triggered
  abilities, which cannot be priced without simulating them.

**Keywords must never offset a stat loss.** Nowhere to Hide grants Sentinel and takes 2 power, and it
is a card you give the opponent; an early version counted the grant against the loss and read it as a
buff. Keywords now only rule out the trait fallback.

Hostility is measured against the **specific host**, which makes two things fall out rather than needing
special cases: the card is worth more against a unit that already has Sentinel and gains nothing, and a
-2 modifier on a 1-power unit costs 1 rather than 2, because power floors at zero.

Screened at 80 games against a matched control: **sd 0.00, no game diverged**. That is the expected
result for a rule this narrow, not evidence either way, and it is why the acceptance was the replayed
position rather than a win rate.

### Searching past the round boundary works, and loses

A line can be made to cross regroup and play on into the next round. Built, measured, **not shipped**:
**-3.72 points** (t = -1.95 on 11 df, 3 of 12 shards positive, 2016 games against a matched control) at
**1.84x** the per-decision cost.

The interesting part is that the mechanism did what it was designed to do. The claim rate went from
discriminating weakly across the horizon buckets to discriminating strongly, χ² 9.47 to 34.5 against a
7.815 critical value, concentrated in the case where claiming means acting first into our own win
(17.8% to 28.9%). **The bot judges the claim decision better and plays worse overall.**

Two candidate explanations were open: the modelled opponent tail may be dead weight (it is most of the
cost, and the free run changes nothing measurable in 79% of claims), or crossing may make **passing**
more attractive, since a line that ends the phase now lands on a regroup where both sides ready
everything and resource a card.

**It is the second, and the tail is not required for it.** A crossing-only arm
(`beam-reply/horizon=cross:1,tail:0`) against the shipped bot, `--decisions`, 44 games on the same
seeds and the coverage decks:

| | `cross:0` | `cross:1,tail:0` |
| --- | --- | --- |
| chosen passes a game | 0.75 | **1.11** |
| passed when it had a choice | 1.6% | **2.6%** |
| of those, **ending the action phase** | **0.0%** | **53.1%** |
| of those, worse than claiming | 0 | 3 |

The crossing invents a behaviour the shipped bot does not have: **it ends rounds early.** Over half of
its chosen passes end the action phase, against none at all without the crossing, which is exactly the
mechanism the horizon result predicted. The search can now see the fresh round on the far side of
regroup and takes the max over it, so stopping the current round early scores well.

Mid-round passes actually **fall** (0.75 to 0.52), so a raw pass rate reads this as an improvement. It
is not one.

**The root pass charge does not prevent it**, which retires the hypothesis that the -3.72 would read
differently now that the charge ships: the charge is applied at the root while the attraction lies in
the max over post-regroup boards. Three of the crossing arm's passes are *worse than claiming*, where
the two moves end the phase identically except that claiming also takes the initiative: the same
board, one strictly better move, and the shipped bot does this zero times.

So a crossing-only arm is **not** "both cheaper and better". It is cheaper and carries its own
passivity defect, and sweeping `tailActions` beneath it would be tuning the half that is not the
problem.

### The horizon does not touch the shielded-Sentinel lockout

The question the horizon was built for, asked on the two scripted positions rather than on a win rate,
because a lane genuinely shut is 0.5% of coverage decisions. **It changes nothing, and not by a
little.**

| | shipped | with the horizon | with `blockedReach` at 3 |
| --- | --- | --- | --- |
| gap, passing minus stripping (scripted board) | 10 | **10** | 0 |
| strips, of 18 locked boards from a filed game | 1 | **1** | 10 |

Zero movement rather than insufficient movement, so no heavier configuration completes it. The reason
was already proven and is a property of the **search** rather than of the depth: the passing line and
the stripping line reach the **same end board at the same level**, differing only in the route, and a
value that is a max over reachable boards discards the route. Giving such a search more boards to
reach cannot separate two candidates that already converge.

The root pass charge is spending its full 8 points on that position and still loses: the raw gap is
**18**, and 10 after the charge. Real work in the right direction, less than half of what is needed,
and not raisable, since it applies to every pass in the game and is already sized to about a competent
player's rate.

**This closes the horizon as an answer to the lockout**, which was the last live alternative to pricing
it in the evaluation.

### Concavity on the hand works where concavity on the pool did not, but only as a conjunction

Three experiments put a knee on the resource pool and each lost, monotonically in how hard the knee
bit. Moving the same curve onto the HAND reproduces that result exactly when it is charged on hand size
alone, and reverses it when it is conditioned on the pool as well.

Charged on hand size alone, over 504 games a cell against a matched control:

| | knee 2 | knee 3 | knee 4 |
| --- | --- | --- | --- |
| `cardScarcity` 3 | +0.40 | **-3.52** (2016 games) | **-20.04** |
| `cardScarcity` 4 | -0.40 | **-4.37** | **-18.85** |
| `cardScarcity` 6 | -0.40 | **-4.56** | **-17.06** |

Monotone in the knee and flat in the magnitude, which is what a binary decision looks like once its
sign has flipped. A knee of 2 is a no-op by construction: above a hand of 2 the quantity is constant
and cancels.

**The cost is early skipping, not hoarding.** A scripted position isolates it: with a deployed leader,
a pool of 2 and three cards it cannot afford, the hand-size rule declines the resource, which is
precisely when a resource is worth most. Conditioning the bonus on the pool having reached the knee
removes every skip before round six and turns -3.52 into **+0.77** over 4032 games, 95% interval
[+0.20, +1.34], across two seed blocks reading +0.94 and +0.59. That is the cell the model carries.

The conjunction also gives `saturation` a second job. As a rate it stays algebraically absent while
the pool is flat; as the threshold the bonus fires behind it reaches 2.4% of regroup decisions, so a
term-sensitivity run that reads it as inert is now measuring a broken gate rather than confirming one.

The intermediate finding is worth keeping because it is the one that misleads: a separate
leader-deploy weight also recovered the loss, from -3.52 to -0.30, by suppressing early skips. It is
unnecessary. The knee already rises to an undeployed leader's cost, so the conjunction subsumes the
gate and the extra weight changes no decision.

### An evaluation term on hand size prices every decision, not one

`cardScarcity` reads hand size, and playing a card reduces hand size, so the term charges the play
decision as well as the regroup one. That is inherent to pricing a decision through a static
evaluation of board states, and it is not avoidable by tuning.

Measured, it costs nothing: the two arms that differ only in the leader-deploy weight carry the
distortion identically and differ by 3.5 points, which locates the cost in skip timing rather than in
card play. The bot's declined-play profile is also unchanged against the shipped bot, same cards and
same pass count, with 0.2 more cards held.

### Crossing the boundary safely means redacting the draw

The regroup deals both players two cards off a fully-ordered deck held in state, so a search crossing it
scores a hand holding cards nobody has drawn. The fix is a board-level flag stamped once at the root,
not a check at each crossing site: there were three, and the property has to hold however the boundary
is reached.

The rest of the model is settled and not up for rediscovery: the two drawn cards are not read, one is
assumed resourced (the shipped weights put `resource - card` at +2, so resourcing is always chosen), the cards
still leave the deck so the deck-out clock is honest, and the resourcing choice is settled rather than
offered, since deciding the opponent's would mean reading their hand.

Test it by **permuting the deck and requiring the same move**. An assertion that the hand did not grow
passes the moment someone crosses the boundary a different way.

### A search over the whole state reads the opponent's hand, and the hand is worth nothing measurable

The engine offers the opponent's legal moves from the cards actually in their hand, so a search that
models a reply on the engine's own state plans around those cards. Measured by asking for the move
again with something hidden changed (the opponent's hand traded for other cards of theirs, their
face-down resources likewise, each deck reordered), where the mover's view of the position is
identical before and after:

| bot, searching the whole state | positions | their hand | their deck order | their resources | own deck order |
| --- | --- | --- | --- | --- | --- |
| `beam-reply`, bench deck, its own games | 174 | **19 (10.9%)** | 0 | 1 | 4 |
| `beam-reply`, bench deck, `greedy`'s games | 146 | 15 (10.3%) | 3 | 0 | 3 |
| `beam-reply`, coverage decks, `greedy`'s games | 161 | **26 (16.1%)** | 0 | 0 | 0 |
| `reply:pessimistic`, coverage decks | 161 | 9 | 0 | 0 | 0 |
| `reply:selfish`, coverage decks | 161 | 14 | 0 | 0 | 0 |
| `beam`, bench deck | 146 | 0 | 0 | 0 | 2 |
| `greedy`, bench deck | 174 | 0 | 0 | 0 | 2 |

Positions are every third action-phase decision with no choice pending, from ten games. Searching
from the mover's view, every cell of the reply and beam rows is **0**, as is a second sample of 291
positions taken across every kind of decision, choice answers included.

One-ply `greedy` scores from the mover's view too. Over all 437 action-phase decisions with no choice
pending in the ten bench-deck games, one ply over the whole state changed its move with its own deck's
order on 3 and with nothing of the opponent's; from the mover's view, on none. **Cost and budget
figures quoted before that change were read off corpora that the whole-state `greedy` played**, so a
re-run plays different games from the first decision where the two part. None has been re-measured.

The coverage decks read higher than the bench deck, which is thirty units. The likely reason, not
separately measured, is that a hand able to hold an event or an upgrade changes more decisions than
one that holds bodies. The rate is how often the information changed a move, **not what it was
worth**: that needs games.

**Screened, not measured.** The fair search against the search over the whole state, 80 games over the
coverage decks on ten seeds, each side against a control on the same seeds: **40 of 80 against the
control's 40 of 80, a paired difference of +0.00 points with a 95% interval of about ± 15.8** (sd 22.05
over ten shards of 8 games, t = 0.00 on 9 df). No game was dropped. That is a disaster filter and
nothing more: it rules out the fair bot being broken, and it cannot tell a five-point loss from a
five-point gain. The level result is not two arms playing the same games: 72 of the 80 paired games
differ in length, margin or winner, and the winner differs in 26.

**The fair search is cheaper, and reaches its node limit less often, which can flatter it.** Over one
corpus of 200 decision states it costs **0.78x** the whole-state search per decision (434.5 ms against
556.7 ms), spends 1,162 nodes a decision against 1,766, and exhausts the budget on **5.5%** of
decisions against **9.0%**. Most of the saving is in choice chains (459 nodes against 952), which fits
the modelled opponent no longer playing cards that raise them, though that cause is inferred. So where
the limit binds, the fair search sees more of the tree than
the control does, and a win-rate comparison between them measures the information and the budget
together.

**Measured: reading the opponent's hand is worth nothing the bench can see.** The fair search against
the search over the whole state, 24 seeds of 84 games over the coverage decks, against the whole-state
search playing itself on the same seeds as the control:

| | games | win rate |
| --- | --- | --- |
| fair search against whole-state search | 2,016 | 49.55% |
| control: whole-state search against itself | 2,016 | 49.95% |
| **paired difference** | | **-0.40 points**, 95% interval -2.82 to +2.02 (sd 5.73 over 24 shards, t = -0.34 on 23 df) |

No game was dropped, and every shard ran on one build. The two halves of the run agree: the first
twelve seeds read -0.99 and the second twelve +0.20. On the play, the fair search won 495 of 1,008 and
the control 502 of 1,008.

So a loss from searching fairly, if there is one, is under about three points, and the result is
consistent with none. Two things are folded into that number and not separated: the information the
fair search gives up, and the budget it gains by no longer modelling replies from cards it cannot see.
The fair search reaches its node limit less often (above), so if the information is worth anything,
the freed budget may be buying part of it back. Whatever the split, the bot a person plays loses
nothing measurable by not seeing their hand.

It also bounds the next step: **a belief model of the opponent's hand has under three points to win
back**, at most, and the result does not suggest there is anything there.

Each pass of 1,008 games took between 2 hours 7 minutes and 2 hours 31 minutes at twelve shards.

### Scoring the closing pass after a claim: rare, and screened level

Once the opponent has claimed, a line that stops is scored past our own closing pass (see "Once they
have claimed, every line ends in our pass" in [ai-model.md](ai-model.md)). Against the control that
scores the stop on the mid-round board, over every decision with a choice in greedy-driven games on ten
coverage decks:

| rule | decisions | move changed |
| --- | --- | --- |
| where the opponent had claimed on the board being decided from (ships) | 616 | 4 (0.6%) |
| of those, decisions where they had claimed | 33 | 4 (12.1%) |
| also where the modelled reply is a claim (not shipped) | 616 | 98 (15.9%) |

**The wider rule is the wrong one, and the table says why**: 94 of its 98 changes were where the
opponent had not claimed, and 38 went into claiming, one came out of it. It scored a line the opponent
claims in past the boundary with their opening action, and a line where we claim before it, which is an
asymmetry of its own. Its 80-game screen read **-5.00 points** (sd 15.81 over ten shards of 8, t = -1.00
on 9 df, 2 of 10 shards favouring it).

**Screened, not measured.** The shipped rule against the control, 80 games over the coverage decks on ten
seeds, each against a control on the same seeds: **34 of 80 against the control's 34 of 80, a paired
difference of +0.00 points with a 95% interval of about ± 4.2** (sd 5.89, t = 0.00 on 9 df), and eight of
the ten seeds identical. No game was dropped. That is a disaster filter and nothing more: at 0.6% of
decisions the bench cannot see the change, and this is not evidence of parity. The gate is the scripted
positions, which the control fails.

### Claiming the initiative to deny a lethal does not convert

Followed to the end of the game, a claim made where the opponent finishes next round and we do not buys
time and nothing else: 42.4% survive the round the claim bought against 19.6% of declines, and 1.4
rounds against 1.1, but it **wins 12.1% against declining's 13.2%**.

The comparison is confounded, and the direction of the bias is what makes it readable: declined
decisions are hopeless 41.6% of the time against claimed's 15.2%, so that column is loaded with lost
positions and should look worse. It does not. A low denial claim rate is defensible behaviour rather
than a blind spot.

### Dormant and dead, told apart at last

Two weights priced things that pay off across the round boundary, and could not be judged until a
horizon existed to price them against. Term sensitivity run through **`beam-horizon`**, 42 games and
2736 decisions, answers both:

| weight | varies | pivotal | bearing | bearing by kind |
| --- | --- | --- | --- | --- |
| `resourceSurplus` | 1.4% | 1.2% | 1.4% | action 0.0%, **regroup 8.6%**, answering 0.0% |
| `hand.canAct` | 4.7% | **0.0%** | **0.0%** | action 0.0%, regroup 0.2%, answering 0.0% |

**`resourceSurplus` is alive, and only at regroup.** Narrow, and exactly where the resourcing decision
is, so it belongs to that question rather than to the horizon.

**`hand.canAct` is inert.** Its quantity varies across candidates 4.7% of the time, so it is not
structurally flat, and yet nudging the weight changes the pick zero times and zeroing it changes the
pick zero times. Dead **even with the horizon that was supposed to wake it**, which is the strongest
form of that answer available.

**That does not make it deletable, and the reason generalises.** `handValue.test.ts` asserts a lower
bound: keeping a playable card must beat holding the biggest unplayable bomb in the pool, or the model
resources its last play. At `canAct` of 0 that bound reduces to `poorest > 0.3 x richest` over the real
pool, which it does not satisfy, so removing the weight inverts a preference.

Both are true at once: **it changes no decision the bench reaches, and removing it would invert a
preference in a situation the bench does not reach.** A measured null is evidence about the corpus, not
about the rule. An earlier version of this same area cost 9.5 points of win rate, so it is not a corner
to trim on an inert reading. The section below settles which of the two readings governs.

### `hand.canAct` is a rule, not a patch

The inert reading and the arithmetic bound describe different populations, so a scripted position
decides between them rather than more games. `aiHandCanAct.test.ts` builds it from the real pool: the
poorest playable card beside the richest card three or more resources out of reach.

**At `canAct` of 0 the shipped bot resources its only playable card** and keeps one it cannot play, at a
two-card hand and again at a five-card hand. At 3 it resources the bomb and keeps the play. The candidate
scores are 18.115 against 18.035 at zero and 18.115 against 18.252 at three, so this is a decision and
not a tie broken by a seed.

**The decision is a public tie**, which is why the term can reach it at all: resourcing any card leaves
hand size and pool identical, so every public term scores both options alike and the squashed hand
value is the only thing left to order them.

**The position is not rare, and it is not about small hands.** Over the 44 coverage decks, 540 resourcing
decisions: exactly one card is playable in **6.7%** of them (7.0% on a `greedy` screen), and 22 of
those 36 decisions were at a **five-card** hand against 1 at two cards. It is an opening phenomenon:
**21.6% in round 1**, 11.4% in round 2, and 4 cases in 276 decisions from round 4 on, because
resources outgrow the curve. Forced discards raise the same quantity and are covered by the same term.

**The weight must exceed 2.07**, measured as the largest margin by which a stranded card outscores a
playable one across every pool size. The binding pair is a high-value card **one** resource out of
reach, not a distant bomb. The shipped 3 clears it; 0.0% of pairs are still wrong at 3.

**The upper bound cannot bind.** It predates the squash. At `canAct` of 3, 10, 100, 1000 and 100000 the
bot develops its playable card every time, and the evaluated gain converges to 7.0 against a public
gain of 8, because a term confined to `[0, 1)` cannot override an integer-valued public preference. The
bound is correct and inert; the lower bound is the one that governs the weight.

### Reshaping `reach` does not retire `hand.canAct`

Eleven decay curves over the real pool, at six pool sizes, scoring the share of playable-against-
stranded card pairs that resource the last play at `canAct` of 0, and the smallest weight that fixes every
pair.

| curve | needs the guard | guard must exceed | stranded pairs scoring alike |
| --- | --- | --- | --- |
| **shipped** step 0.25, floor 0.30 | 38.8% | 2.07 | 1.9% |
| linear 0.10 a resource | 72.6% | 2.56 | 1.4% |
| linear 0.25 a resource | 29.0% | 2.07 | 13.9% |
| linear 0.33 a resource | 19.0% | **1.81** | 13.6% |
| shipped step, floor 0.15 | 28.9% | 2.07 | 1.6% |
| shipped step, floor 0.00 | 27.9% | 2.07 | **28.0%** |
| geometric 0.85^d | 66.4% | 2.39 | 1.1% |

**No curve removes the need for the weight**, because the binding case is a card one resource out of
reach at a 0.75 multiplier, which no change to the floor touches. Nine of the eleven report the
identical 2.07 for that reason.

**A gentler decay is worse.** The shipped curve is already linear at 0.25 a resource, floored at 0.30
from three out, so a 0.10 decay is more generous everywhere inside seven resources and nearly doubles
the region needing the guard.

**The floor earns its place by keeping the ordering alive.** Remove it and 28.0% of stranded-against-
stranded pairs score exactly alike, so choosing between two cards you cannot play returns to a coin
flip.

Two curves beat the shipped one on both columns (step with a 0.15 floor, and linear 0.25 with a 0.10
floor). **That is not evidence they play better**: with the guard present at 3, every curve in the
table makes the identical decision in this family. A floor change would bite on which card leaves a
five-card hand, which is the decision `hand.hold` drives on 75.9% of regroups and which none of this
measures.

## Avenues closed off

Recorded so nobody spends an evening re-deriving a null result. All measured against the identical AI
with the change switched off, across the coverage decks.

### The lethal solver is not worth pursuing, and cannot be made cheap enough to change that

The override is a narrow one by construction: even with a budget that lets it finish, the whole slice
where it can act is **25 decisions in 3,119**, and outside that slice it returns exactly what the beam
returns. Everything measured about it points the same way.

- **Its cost is 20x its headroom.** A depth-4 solver needs 200,000 nodes rather than the 4,000 it
  ships with, which takes the lines the beam misses from 20 to 25 and the cost from 39 ms to about
  780 ms a call.
- **It is close to inert at game level.** Screened at 80 games against a matched control, five of
  eight shards played *identical games*, and the paired difference was -1.25 points.
- **Gating cannot rescue it.** The best safe gate found leaves 55.9% of the work, worth 1.79x, and
  the reason is structural: solver time concentrates in the complex late-game boards where lethal is
  plausible, which are exactly the positions a gate must not decline.
- **Pruning inside the search cannot either.** Negatives are 97.3% of node work, so perfect rejection
  would be worth ~36x, but the best admissible damage bound available rejects 16% of them. A sound
  tighter bound needs a per-card damage ceiling that accounts for events dealing damage with no
  printed power, which does not exist.

What would change the picture is a **cheaper engine**, not a cleverer search: at roughly 43
microseconds per node, the price is `resolve` and `legalMoves` rather than tree size.

### Six attempts to price something the search misses; one worked

Every premise below was **correct**, and every evaluation term built on one was worth approximately
nothing. The single intervention that paid changed **how candidates are compared**, not what a board is
worth. That is the strongest steer this project has: the wins are in what the bot can see, not in what
it charges for what it already sees.

- **A shield term.** The evaluation genuinely cannot see a Shield (printed 0/0, works through a
  prevention hook, so a strip leaves a board scoring identically), and the bot strips one on **7.4%**
  of opportunities against random play's **17.9%**. Making it visible does not win: **50.0% ± 1.3%** at
  weight 3 and **48.2% ± 1.3%** at weight 8 over 5,500 games a cell, with every shard below 50% at
  weight 8. Flat then harmful, so no peak exists above zero.

  Two lessons worth more than the result. A flat per-token weight buys **indiscriminate strips** when
  the value is entirely contextual: large when the strip enables a defeat this action, nil otherwise.
  Only a contextual version is worth revisiting. And "worse than random" was an overstatement: random
  strips by accident rather than correctly, so stripping less often than chance is not by itself
  evidence of an error.
- **Blocked reach**, priced as damage a shielded Sentinel denies. **Ungated** it measured **25.0%**
  against the shipped bot at weight 12, because it fired on 24.2% of decisions as a board-wide grudge
  against Sentinels while the lockout it was written for is 2%, at triple the value of a whole unit.
  Gating it to *shielded* blockers is what fixed that, and the gate ships. Gated, weight 12 read
  **48.8%**, and an in-scale sweep found the term **invisible** over ~2,500 games.

  "Invisible", never "harmful": the 25.0% belongs to the ungated term and does not transfer.

  **Every one of those numbers predates four changes to what was being measured**, so none of them is
  a current reading. The in-scale sweep ran the day before the search tie-break shipped, two days
  before every price in the model doubled, and three weeks before the bench's seat bias was fixed.
  That last one matters most: self-play controls through the head-to-head path these A/Bs used read
  50.0%, **48.8%** and 46.3%, pooling to 48.3% where an unbiased harness gives 50, so the gated
  reading coincides exactly with a known-biased control. Not proof it was the bias, and not a number
  to quote either.

  **The tie-break's absence is the mechanistic suspect.** Escaping the lockout needs two things: the
  term must turn the position into a tie, and the second opinion must then resolve that tie toward
  acting. On the day of the sweep the shipped bot had no second opinion, so the term was measured
  without the half of the mechanism it depends on.

  The weight was also allowed to be named by a single scripted position and never read against the
  model's own scale, which costs seconds. Every weight from 1 to 16 escapes the scripted lockout and
  all produce the identical two-way tie, so 12 was simply the first value tried.

  **Re-screened at weight 3 on a population that contains the position** (`--decks lockout`), 80 games
  a side with a matched control on the same seeds. This screen and the full runs below were measured
  on generated wall decks, not on the fixed wall deck `--decks lockout` now deals, and have not been
  re-run on it:

  | | wall decks | coverage decks |
  | --- | --- | --- |
  | paired difference | **+10.00** | **+1.25** |
  | t (9 df) | 2.75, significant at 5% | 0.43, not significant |
  | shards favouring the arm | 6 of 10 | 1 of 10 |
  | shards favouring the control | **0** | 1 |
  | shards byte-identical | 4 | **8** |

  The mechanism agrees with the win rate, which is what a proxy measurement would not do. Over the
  same games the term takes an available strip on **23.3%** of chances against the shipped bot's
  14.7%, halves the rounds spent locked (10.1% to 5.1%), and leaves 25% fewer shielded blockers
  standing.

  **The full paired runs, 1,678 games an arm**, which is what those screens are worth once played out:

  | | wall decks | coverage decks |
  | --- | --- | --- |
  | paired difference | **+1.88** | **+0.14** |
  | t | 1.73 on 10 df vs 2.228 | 0.19 on 9 df vs 2.262 |
  | | **not significant** | not significant |
  | shards favouring the arm | 7 of 11 | 6 of 10 |

  The screens read +10.00 and +1.25, so both shrank hard at twenty times the sample, exactly as the
  tie-break did (55.0% at 80 games, 51.1% at 2,040). **Screens are disaster filters and this is what
  they are worth.**

  **Shipped at 3 anyway**, on this ticket's stated gate of a scripted position plus non-inferiority
  rather than a win rate, because a shut lane is 2.2% of coverage decisions and no aggregate can carry
  it. Positive point estimates on both populations, neutral where the position does not occur, a
  measured mechanism, and a defect reported twice from real play. Recorded as **not significant**, not
  as a win.

  **Cost is a precondition, not a footnote.** The quantity runs the targeting rules per unit, so with
  the weight non-zero it evaluates on every board. Shipping it unguarded measured **1.26x** the
  per-decision cost; gating on "the enemy holds a unit that is both a Sentinel and shielded" brings it
  inside noise (three runs read 1.11x in the term's favour, then 1.09x and 1.05x against). A term this
  narrow has to pay nothing on the boards where it cannot fire.
- **Advantage priced as a one-off.** The token is +1/0 until its unit next completes an attack or
  defence, so a permanent model over-values it. Prevalence passed the gate at 20.7% of decisions, and
  six arms plus 1,800 games measured nothing: 76% of tokens are spent, so the honest discount is small
  enough to change ~1% of decisions, and anything large enough to measure hurts.
- **A conditional initiative term.** Prices holding the initiative when the holder is the side facing
  lethal next round, 13.0% of claim offers and zero elsewhere. Measured **+1.87** at one weight and
  **+1.0** at double it, the two indistinguishable, so no reliable gradient, at **65-70% more wall
  clock** because the predicate runs reach and lethal checks on the evaluation hot path.

  The premise survives the result: the bot's claim rate is **flat across all four horizon buckets**
  (21.1%, 15.1%, 9.5% and a 12.3% control; chi-square ~5.9 on 3 df against 7.8), so the blindness is
  real and measured. Pricing it is what failed.
- **Re-weighting the role shift**, covered above. The plateau holds.
- **Restricting the search tie-break by decision kind.** Measured **+4.25 against the unrestricted
  +4.9** on matched seeds, with five of ten shards byte-identical. No detectable difference, so the
  simpler unrestricted form ships. Useful as a diagnostic (it confirms the benefit concentrates in
  answering, playing and resourcing) rather than as a configuration.

### Too rare to measure

- **Offensive pinning.** Holding a ready unit that would defeat an enemy leader on deployment is the one
  behaviour no depth reaches, since the value is in *not* acting. It is also far too rare: **17
  decisions in 44 games (0.8%)**, of which the bot spent the pin on 3. Leaders deploy around 7-8 HP and
  most units are power 2-5, so single-unit pins barely exist in this pool. The opponent deploys into a
  pin 8.1% of the time, so neither side plays around the threat and self-play could not reward the
  behaviour even if it were built.
- **The shielded-Sentinel lockout was in this category, and no longer is.** A deck population can be
  built for a strategy self-play will not play. See below.

### Building a population for a strategy self-play will not play

The lockout defeated measurement for a year because it is a **human** strategy: a shut lane appears on
2.2% of coverage decisions and never lasts a full round, while play-testers hit it constantly and one
filed game ran four consecutive rounds. `blockedReach` was written off as "invisible over ~2,500
games" on exactly that population.

The fix is a deck set built to contain the position: one seat gets an ordinary coverage deck, the
other one fixed wall deck of Sentinels from the first turn, self-shielding Sentinels, and the cards
that put a Shield back after a strip. `--decks lockout`. Measured **with `blockedReach` at 0**, the bot
as it was before that term shipped, 48 games a side on the same seeds. That is what the population
holds, not what the current bot does:

| `beam-reply`, `blockedReach: 0` | coverage | lockout |
| --- | --- | --- |
| a lane shut | 1.7% | **5.6%** |
| **rounds locked** | 0.6% | **11.9%** |
| longest lockout in one game | **1 round** | **3 rounds** |
| the bot took an available strip | 7.8% | 10.8% |
| passed with an attack available | 64.5% | 75.8% |

**Both columns are the calibration.** The coverage column reproduces the historical record, and the
lockout column holds a lane shut for several consecutive rounds as the filed game did, which is what
distinguishes an instrument from a large number.

Three properties of such a set, learned building this one:

- **It must be asymmetric, and that costs the absolute win rate.** A mirror where both seats hold the
  wall cannot show a bot finding a way *through* one. The price is that the pairing has a favourite
  before either bot moves, so only a paired difference against a matched control means anything.
- **The benefit is measured on the built population; non-inferiority stays on the ordinary one.** A
  term tuned only against a manufactured population is tuned against nobody's game.
- **Read the lockout from its duration, not from the pass rate.** The raw pass rate does not move
  between the two populations (0.65 a game against 0.69), and passing *with an attack available*
  separates them only modestly (64.5% against 75.8%). Rounds locked separates them twenty times over
  (0.6% against 11.9%).
- **Fix the wall; do not generate it.** A generated wall takes its filler from the deck generator, so
  it moves with the card data: correcting one printed cost (Moff Gideon, 8 to 3) took a Sentinel out
  of three of twelve generated walls and cut their shut-lane rate from 9.5% to 4.7% of decisions. The
  wall is now one hand-built list, held to the generator's legality and shape rules.
- **A dozen games cannot size the gap.** Walked with the pre-fix `greedy`, the fixed wall against the
  first 12 coverage decks read 4.3 times the coverage rate on one seed and 11 on the next, because the
  control's locked decisions come from one or two games. Over all 22 coverage decks on three seeds it
  is **8.33% against 0.42%, about 20 times**, with the longest lockout 3 to 5 rounds on every seed.

### An engine change cannot be A/B-ed, and self-play cannot see it at all

A change inside `resolve` sits under every AI, so there is no name to put on the other arm. Worse,
**a self-play control is blind to it by construction**: both seats carry the change, so the control
reads ~50% whatever happened.

What works is a **fixed weaker reference on identical seeds, run once per build**: `beam-reply` against
`greedy`, same decks, same shuffles, before and after. If the change hurt the strong bot, its margin
over the weak one shrinks. Validating the trigger-probe fix that way, 12 shards of 120 games:

| | pre-fix | post-fix |
| --- | --- | --- |
| pooled | 79.6% ± 2.1% | 79.6% ± 2.1% |
| shards identical | **11 of 12** | |
| the twelfth | 118 completed, **2 dropped** | **120 completed, 0 dropped** |
| wall clock | 2813.1 s | 2807.5 s |

Read it as "the matchup is unchanged", not "the bot is as strong in absolute terms": both sides moved
together, and no before-and-after across commits can separate those. It is the strongest available
reading for an engine change, and it is worth the hour.

The sharper evidence here was not the win rate but the **drop count**, which measures the defect
directly rather than through a proxy.

### Refuted assumptions

- **"The bot accepts every optional trigger."** It declines 12% of them, and its accept rate varies by
  kind from 71% to 91% against a uniform picker's 70.5%. Accepting above chance is not evidence of a
  defect: optional abilities are designed to be usually good.
- **A concave resource pool.** Measured 49.7% against flat and degraded further as the knee lowered.
  The pool ships flat as a rate. The knee is no longer inert, because the regroup rule fires behind it.
- **"The bot hoards cards it could play."** At a chosen pass it holds 2.09 playable cards of 3.32, and
  the cards it declines most are the ones it plays most: Pathfinder Sergeant 46 plays against 10
  declines, Moff Gideon 36 against 12. Four of the six most-declined are unique units whose value
  depends on board state. Holding is situational, not a failure to develop, so the resourcing decision
  is not downstream of a play-quality problem.
- **"The bot will not play expensive bodies."** It plays an 8-cost 6/6 into an empty board, a board it
  outclasses, and a board that could trade with it. Repeated declines of specific bombs in the corpus
  are positional and remain unexplained; the general claim is not.
- **Per-candidate role assignment.** The role belongs to the decision, not the candidate.
- **Deeper search.** Depth 4, covered above.
