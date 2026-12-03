# Player choices

How a decision is put to a player, answered, and described. Read this when touching anything that
interrupts play to ask a question: a "may" ability, a target selection, a search, or a prompt.

## The model

An interactive decision cannot be a callback, because the resolver is pure and game records replay
`initialState + moves`. So a choice becomes **game state**:

```ts
GameState.pendingChoices?: PendingChoice[]
```

`PendingChoice` is a discriminated union of ~86 `kind`s in `engine/types.ts`. Every variant carries
`id`, `controller`, and an optional `source` naming the card that raised it. Helpers live alongside
it: `activeChoice`, `findChoice`, `hasPendingChoices`, `pushChoice`, `removeChoice`.

`pushChoice` **guarantees a unique id** among pending choices, suffixing `#1`, `#2` on collision. Two
triggers on the same played unit would otherwise share an id and mislabel each other, and an ability
that fires more than once for one event relies on it.

## Answering

`legalMoves` → `choiceMoves` offers options for **every** pending choice the active player controls,
not just the head, so a player answers their own outstanding choices in any order they like.

- **`acceptChoice { choiceId, targetInstanceId?, deckIndex?, optionIndex?, baseTarget?, handIndex?, cardName? }`**
  takes the positive option.
- **`skipTrigger { choiceId? }`** declines.
- An **attack** can itself be the answer (Ambush, Support, "you may attack"), so `attack` carries an
  optional `choiceId` naming which choice it answers.

Choices are always removed **by id**. A player may answer any of their outstanding choices rather
than the head, so a "remove the head" helper consumed the wrong one and left the real choice pending,
making the answered ability appear not to resolve. There is deliberately no such helper.

**Whether a choice can be declined is a property of the card, not of the kind.** A kind shared by
cards that print "may" and cards that do not carries an `optional` flag, and `choiceMoves` offers
`skipTrigger` only when it is set. The unit and upgrade picks work this way: `selectUnitToDefeat`,
`selectUnitToReady`, `selectUnitToReturn`, `selectUnitToSteal`, `selectDistributeSource`,
`returnFriendlyUnit`, `selectPair`, `selectUpgradeToReturn`, `selectDamageTarget`, `selectHealTarget`
and `mayAttackAnyUnit`, and so do `mayLastingBuff` and `mayExhaustUnit`. Display of Strength and
Evasive Maneuver print no "may", so a kind whose name begins `may` is not by itself evidence that every
card using it offers a way out. (`mayDamage` and `mayGiveTokens` are the exceptions that default the
other way, and mandatory cards set `optional: false` on them.) `selectPair` changes nothing until both
units are picked, so an optional pair can still be declined at its second pick.

`distributeTokens` places every token (CR 3.7.2.b) unless the card says otherwise. `upTo` ("up to 5",
Elzar Mann) stops at any point (CR 8.30.1). `optional` ("you may", Helgait) declines only before the
first token: a player who takes a "may" must resolve as much of it as possible (CR 8.32.1).

`searchDraw` reads `upTo` the same way. A plain search is mandatory while anything matches, but "up to
2" (Grand Moff Tarkin) may draw two, one or none, so it keeps its Done from the first offer onwards.

Under the rules a mandatory effect with a legal target must take one, even when the only legal target
is the player's own unit. The AI needs nothing extra for that: it scores the legal answers, and a
choice with one answer is simply that answer. `multiPick` keeps its Done and `mayPlayUnitFromDiscard`
its decline, because every card using them reads "up to", "any number" or "you may", where stopping at
zero is legal. `chooseMode` has no decline: "choose one" is never optional.

A card offers only the modes that can do something as it resolves, and a mode that would raise a
mandatory attack is offered only while an attack is possible, so picking it never strands the player.
Most modes are engine keys resolved in `applyChosenMode`. A `chooseMode` with `then` is resolved by
the card instead: its `ifYouDo` runs with the picked mode as `step`, and `labels` name each button
(Teeka, Mon Cal Cruiser). Hunter's "choose two" raises its second choice once the first has resolved:
at once after a Shield, or from the attack's end after an attack, as an attack sequence does.

"Choose two, in any order" (Vigilance, Command, Aggression, Cunning) is `chooseTwoWp`: a `chooseMode`
over the modes that can do something, keyed `1:<mode>`; the picked mode runs, and the second choice
(`2:<mode>`, over the rest) is owed through `thenAfterChoices`, so it is raised only once every pick the
first mode made has been answered. The player therefore orders the two by choosing them one at a time.
A mode that needs picks of its own (Command's friendly unit, then the enemy it damages; Aggression's
second upgrade) chains them through the card's `ifYouDo` steps.

`resumeAfterChoice` decides what happens as the queue drains: the active player finishes theirs
first, then control passes; round-start choices begin the action phase with the initiative holder,
mid-turn choices `advanceTurn`. A round-start choice is one the action phase opened with (a `whenReadies`
pick, or a delayed effect "at the start of the next action phase" such as Han Solo's defeat), which
`startNextRound` marks with `pendingRoundStart`; a `payOrExhaust` raised by readying also carries
`resumeAtInitiative`.

**Control returns to the player whose action it was.** A choice another player answers (an opponent's
On Attack pick, a combat prevention offer, a trigger order that puts the other side first, a reactive
trigger's "may", or a choice of your own whose answer raises one for them) hands `activePlayer` to its
controller, and `pendingResumeActive` records the actor.

Whose action it is is read **once, as the action begins** (`resolve`: the marker if one is set, else
the active player) and written by `rememberActor` while anything is still outstanding, rather than
inferred at each place control changes hands. `activePlayer` says both whose turn it is and who is
being asked, and it follows a resolving ability: a drain that stops on a choice leaves it on that
trigger's controller, so at the hand-over itself it is not reliably the actor.

Once every choice and trigger has drained, `resumeAfterChoice` restores that actor and clears the
marker **before** any of its exits (a suspended attack, regroup, a deferred initiative), so no marker
outlives its choices. A leftover one would be read by the next choice to drain and give the other
player two actions in a row. `resumeMarker.test.ts` plays every set's coverage decks and asserts no
marker is set in a live position with nothing outstanding.

### The rest of an ability

A choice is data, so it cannot hold the closure that finishes the ability that raised it. Most kinds
carry a named tail instead (`thenDraw`, `thenReadyIt`), which suits a follow-up many cards share. For
one card's own follow-up the choice carries an `IfYouDo` (`cardId`, `owner`, `sourceInstanceId`, an
optional `step`), and answering it runs that card's `ifYouDo` hook, told what was settled: the chosen
unit, upgrade or hand card, or the discarded card.

- **`mayPayThen`** is "you may <cost>. If you do, <effect>": resources, damage to the source, or only
  revealing an event. It is not raised when the resources cannot be paid. With `declineStep` the hook
  also runs on a decline, at that step, for an ability that goes on either way: "you may deal 5 instead"
  (Attack From All Sides), or a yes-or-no the opponent answers (I Am Your Father, whose "no" is the
  accept).
- **`mayCollectBounty`** is a bare "you may collect this Bounty?", no target and no `IfYouDo`: every
  Bounty ability is optional whatever its printed text says (CR 13), so the gate lives at dispatch
  rather than on each card, sidestepping a card-level `ifYouDo` collision for a reward that needs its
  own (Rich Reward's `expUpTo`). Accepting runs the named ability directly (`cardId`, `abilityIndex`,
  `sourceInstanceId`, `ctx`) via `runBountyCollection`, the same effect a normal trigger would have
  run, just gated; declining does nothing.
- **`selectUnitThen`**, **`selectUpgradeThen`** and **`selectHandCardThen`** pick one thing and hand
  it on, for an ability that does several things to one pick or depends on it.
- **`selectCardThen`** picks a card id, from a discard pile or from cards revealed off a deck, and hands
  on the card and its option index; the hook decides where the card goes (Psychometry, Restock, For a
  Cause I Believe In). A deck holds duplicates, so a hook that needs a position reads the index.
- **`choosePlayerThen`** ("choose a player": the opponent, then yourself) and **`chooseArenaThen`**
  (ground, then space) are never optional and hand on `playerChosen` or `arenaChosen`.
- **`chooseNumber`** with an `IfYouDo` hands on the number as `optionIndex` (Choke on Aspirations'
  "up to 5"). A number that counts payments ("pay any number of resources", Kelnacca's "for every 3")
  carries `costEach`, and the numbers offered are capped by what can be paid when it is answered:
  another play answered first can spend what it was raised against.
- A **`selectDiscard`** with `then.ifYouDo` hands on the card discarded (R2-D2, Ahsoka Tano).
- **`disclose`** ("reveal cards from your hand with these aspect icons among them", SEC's set
  mechanic) accumulates hand indices one at a time like `exploit`'s picks — nothing leaves hand — and
  finishes once a flat aspect multiset (`need`) is covered, running `then` told the revealed ids as
  `disclosed`. `onDecline` runs a literal side effect on decline instead ("if you don't", Warrior of
  Clan Ordo); `hookOnDecline` (below) runs `then` on decline too, told `disclosed: []` (Ebon Hawk's
  two disclosures are independent, so declining one still offers the other).

`owner` is the player whose ability it is, not the one answering: Governor's Shuttle's second pick and
Ahsoka Tano's discard are the opponent's to answer and still the player's ability to finish. `step`
tells stages apart and carries what a later stage needs (Death Trooper's friendly then enemy pick; the
units already picked by an "each of up to N"). `IfYouDo.unit` carries a unit an earlier stage chose to
the next (Strike True's friendly unit, then the enemy it damages; a capture's chosen guardian, then its
target, or the reverse — Ephant Mon picks its target first). A card that picks several things in
turn keeps the picks so far in its step, so "another" and "sharing a Trait" can be checked against
them (Attack Pattern Delta, Bold Resistance, Unlimited Power, whose damage all lands after the last
pick). `hookOnDecline` runs the hook once more on Done, on `selectUnitThen`, `selectUpgradeThen`,
`selectCardThen` and `disclose`, for an ability that goes on after its picks stop (AAT Incinerator,
Sweep the Area, Jump to Lightspeed, Ebon Hawk).

A hook resumed this way runs as its card's (`resumeAbility`): the choices it raises carry that card as
their source, and damage it deals is dealt by that card. Answering any choice runs the same way, as the
card named in its `source`, so damage the answer deals without naming a source is that card's (a
friendly ability's damage, for Ty Yorrick). The prevention offer is the exception: its `source` is the
damage being prevented, which is not the answering player's card.

### Replacement effects

A "you may ... instead" (CR 7.7.5) is asked where the event it replaces is about to happen, and the
event waits on the answer.

- **`mayPreventDamage`** is the damage case. Mid-combat it suspends the attack into `pendingAttack`
  before any damage is committed; for ability damage the damage is deferred into the choice. With
  `costTargets` its price is a unit the player picks (Queen Amidala: another friendly unit sharing a
  trait with her), one accept per unit.
- **`discardOrDamage`** is a one-shot "deal N damage to a unit unless its controller discards a card
  from their hand" (Syril Karn), raised by the ability itself rather than by a standing prevention
  already in play. Accepting spends the chosen hand card and the damage never happens; declining lets
  it through via the ordinary `dealDamageToUnit`, so a standing prevention on the target (Mandalorian's
  Shield) can still offer on top of it.
- **`mayDefeatInstead`** is Vice Admiral Rampart's: "If an upgrade on your base would be defeated, you may
  defeat this unit instead." Every defeat of an upgrade on a base goes through `defeatUpgradeAt`, which
  raises it while its controller has such a unit, and the upgrade stays until it is answered. Accepted,
  the unit is defeated and the upgrade stays; declined, or if the unit has left play meanwhile, the upgrade
  is defeated. Whatever defeated the upgrade carries on either way, because a replaced cost is still paid
  (CR 1.8.10) and the text after "If you do" still resolves (CR 8.9.2): Bacta Tank's action still puts the
  card on the deck, and Insurgent Camp still readies the unit. The unique rule's defeat of a duplicate is
  not offered, since the rule would find the two copies again at once.

**"Then, ..." after a part that may raise any number of choices** is `thenAfterChoices`: it owes the
card's `ifYouDo` at a step as an entry in the trigger queue (`PendingTrigger.resume`). The queue
resolves nothing while a choice is open, so the step runs once the last pick the ability raised has
been answered, whichever choice kind that was. Owe one at a time: a second owed while the first waits
nests under it and resolves first, so a part's own follow-up picks chain through its steps instead.

`selectUpgradeToReturn` offers a free replay only with `replayFree`, which is Jabba the Hutt's own
text; other cards that return an upgrade print no such thing. The replay (`mayPlayUpgradeFree`) offers
only units the upgrade's `attachRestriction` allows and plays it through `playUpgradeOnto`, like any
upgrade whose cost is already dealt with: the upgrade's own When Played fires, it counts as played, and
the unique rule applies.

`distributeDamage` with `enemiesOf` is Emperor Palpatine's "divided among enemy units": it re-offers
only enemy units and has no Done while one remains. `distributeHealing` heals a point at a time from
units or bases until Done, then deals what it healed to `damageUnit` when there is one (Redemption; Midnight
Repairs has none), and `oneUnit` keeps every point on the first unit picked (Kashyyyk Defender).

`lookAtHand` narrows a compelled discard with `discardFilter` (a non-unit card, or an event) or
`discardAspects` (a card sharing an aspect with a unit, Hold For Questioning), and resumes the card's
`ifYouDo` through `then` with the discarded card as `cardChosen`, after any `thenDraw` (Mother Talzin
grants a discarded unit's play from that pile). `playUnitFromHand` can
also damage its controller's base by the unit's cost (`thenDamageOwnBase`), give the unit a lasting
effect (`thenLasting`), leave a delayed effect about it (`thenDelay`), and defeat a set of units once the
play is settled whether it was played or declined (`thenDefeat`, Consolidation of Power). `thenDefeatIt`
(Maul) and `thenCaptureBy` (DJ: "the chosen unit captures it") act on the unit just played as part of
the play, while its arrival abilities are still queued, so its own When Played resolves after it has
gone. With `then` it
hands on to the card's hook once the unit is on the board and paid for, with the played card in
`cardChosen`: General Grievous's "play 2 units from your hand (one at a time)" is two plays rather than
two simultaneous offers, so the second prices its candidates against the resources the first one left.
`searchPlayFree` caps its plays with `maxPlays` (U-Wing Reinforcement's "up to 3") and takes `thenDelay`
too, caps each unit's own cost with `filter.maxCost` where there is no combined budget, and deals
`thenDamage` to each unit as it is played (Darth Vader, Any Methods Necessary); `searchDraw` with `shuffle` shuffles the deck after a search of all of it (Search Your Feelings), and
with `then` hands on to the card's hook once the search is settled, whether a card was drawn or not
(Captain Vaughn puts a card from his hand back on the deck, and it can be the one just drawn).
`nameCard` with `phaseBan` bans the name for both players until the phase ends (Transmission Jamming);
with `then` it records nothing and hands the name to the card's hook as `nameChosen` (Zuckuss, Chimaera).

## Ordering triggered abilities

The rules let players order triggered **abilities** (CR 7.6.9 - 7.6.12). That is a different queue from
the one above, and it has to be: most abilities resolve without asking the player anything, so a batch
is not visible in `pendingChoices` at all. A trade where one side draws a card and the other looks at a
deck top leaves a single entry there, which reads as "only one side owes something" and asks nothing.

So abilities are collected as data before they run:

```ts
GameState.pendingTriggers?: PendingTrigger[]
```

One entry per **ability**, not per unit: a unit's own ability and one granted by an upgrade attached to
it are two abilities their controller orders. `collectUnitTriggers` snapshots the card list at the
moment of triggering, which is also the more correct reading of when an aura's grant is settled.
`drainTriggers` then resolves the batch, stopping wherever a player has something to decide.

**Every** event's abilities go through this, not just defeats. That is what makes an ability read the
board as the abilities before it in the batch left it, rather than as it stood when the event happened:
a leader deployed by one ability is a friendly unit by the time a later "give a Shield to another
friendly unit" in the same batch picks its targets. `abilities.md` owns the collecting half.

### The two questions

| Choice | Rule | Asked when |
| --- | --- | --- |
| `chooseTriggerOrder` | CR 7.6.10 | abilities owed on **both** sides: the **active player** picks which player goes first, and only that |
| `chooseNextTrigger` | CR 7.6.9 | that player owes **two or more distinguishable** abilities: they pick which of their own resolves next |

Neither is ever offered over the opponent's internal order. `chooseNextTrigger` carries each candidate's
own `cardId` and `sourceInstanceId`: a prompt that cannot name the card is useless where one unit
carries two, and one that cannot name the unit is useless where two units carry the same card.

Three things keep the question to the cases where it is a decision.

**Indistinguishable** abilities are not offered. The same ability, on the same card, on the same unit,
firing more than once for one event offers nothing to choose between: three upgrades leaving a unit at
once is three identical Zeb Orrelios reactions.

**Inert** abilities are not offered either. A conditional trigger whose condition is unmet, or one with
no legal target, would change nothing, and `inertNow` asks by running it and seeing whether the state
comes back unchanged. Effects are pure, so the probed board is discarded and only the answer kept, and
a card states an unmet condition by returning the state it was given, which is what makes the question
answerable without a per-card declaration that could drift from its own effect. Probing happens only
where two or more abilities are owed, since one resolves either way.

**The probe runs with the trigger already off the queue**, exactly as `runOne` resolves it, and that is
load-bearing rather than tidy. An effect can fire a nested batch: attaching a token fires "when an
upgrade attaches". If the probe ran against a board that still owed the ability being probed, that
nested drain would find it waiting and probe it again, unboundedly. It overflowed the stack on a real
board, and made a single decision cost a minute on another. The comparison is against the probed board
rather than the original, or removing the trigger would itself read as a change and nothing would ever
look inert.

**Inert is a fact about now, not about the ability**, so it is re-asked on every pass rather than
settled when the batch was collected. An ability that can act resolves before one that cannot, and the
board is read again afterwards: playing Luke Skywalker (ASH_112) with two units out triggers his "if you
control at least 4 units" alongside Grogu's deploy offer, and deploying Grogu is what meets it. Spending
Luke while he was still inert would decide that for the player.

Where nothing in the batch can act, order cannot matter: none of them can change what the others see.

**An ability that `yieldsOrder` is not offered where its place in the order cannot be seen.** Shielded
and Restore declare it; Restore is asked only where an On Attack resolved first would change what it
heals. Shielded is a triggered ability its controller orders (CR 7.6.13b), and on a
unit with Ambush the order is the whole decision: attack first and the unit takes the hit and keeps
the Shield, Shield first and the Shield soaks it. But most Shielded units that have something else to
resolve reach the same board either way, and a question on each of them would decide nothing.

`orderShows` measures it, the way `inertNow` does. For each other ability that can act, the pair is
resolved both ways round on a board that owes nothing else, and where an ability asks its controller
something, every legal answer is walked both ways round too. The order shows unless every line ends
on an identical board. Then the yielding ability simply resolves, and the rest are ordered among
themselves.

| played | asked? | why |
| --- | --- | --- |
| a Shielded unit with nothing else to resolve | no | one ability |
| Shielded and Ambush, an enemy unit to attack | **yes** | the attack lands on a different unit in each order |
| Shielded and Ambush, nothing to attack | no | Ambush is inert |
| Cargo Juggernaut (heal 4 from your base) | no | the same board either way |
| The Ghost (may give a Shield to another Spectre) | no | every answer ends on the same board |
| Shuttle ST-149 (may move a token upgrade) | **yes** | its own Shield is there to take only once Shielded has resolved |
| Count Dooku (may defeat a unit with 4 or less HP) | **yes** | he can name himself, and a friendly upgrade was defeated this phase only if the Shield was already on him |

The walk treats as a difference everything it cannot settle: a question that falls to the other
player (whose hand must not decide what this player is asked), answers that differ between the two
orders, more than 48 answers to walk, a probe that throws, and an ability probed from inside another
probe. Each of those asks the player. It is pairwise from the board as it stands, which is exact for
two abilities and an approximation for three or more. The resolver registers itself with the queue
(`setProbeStepper`) because the queue cannot import it.

**Both gate the queue.** While either is pending, `choiceMoves` offers only that choice. Without the
gate a player could answer one of their own triggers instead and settle the order by accident.

### Nesting is a layer, not a position

**CR 7.6.11 and 7.6.12**: an ability triggered *while resolving* another resolves before anything
triggered at the same time as its parent, and each layer resolves fully before returning to an earlier
one. A nested ability is therefore **not orderable** against the batch it interrupted, so ordering
questions are asked within a layer and never across two.

`enqueueTriggers` assigns the layer, and the signal is simply that **the queue was not empty**: it is
only non-empty between firing and draining, so anything arriving in that window was triggered by
resolving something already in it. The exception is a caller filling one event across several calls,
which passes `sameEvent`: the combat damage step damages each side separately, but the units it defeats
die together.

Assigned at enqueue rather than after the answering action completes, because a drain can happen in
between. Damage dealt while answering a trigger's choice defeats a unit, and `applyUnitDamage` drains
before control returns to the resolver, so a layer assigned later is assigned too late.

The CR's worked example is the test: two units trade, one's When Defeated defeats a third unit, and that
third unit's trigger resolves before the opponent's original, with no ordering prompt in between.

**A choice answered a step at a time keeps its place.** `pushChoice` appends, so a choice raised
while an answer resolves is moved to the front afterwards (`promoteNested` in `resolve.ts`). A choice
that re-offers itself under its own id (a disclose's or an exploit's picks, `multiPick`,
`distributeDamage`) or raises a follow-up under that id is the same ability still resolving, so it goes
first: ahead of anything the answer newly triggered, and ahead of every choice that was already
waiting. Placed behind a waiting choice, a part-made disclose had that choice answered in the middle of
it, and the hand changed under its picks (hand indices) and left the player with no legal move.

**An attack made by an ability takes the waiting batch off the queue.** Ambush, Support and "attack
with a unit" resolve by attacking, and the attack has stages of its own that each ask whether "this
event's batch" is still going. With the outer batch still queued, the attack reads it as its own
unfinished business, suspends before combat damage, and the outer abilities resolve in the middle of
the attack. `holdTriggers` moves the batch to `GameState.heldTriggers` as the attack begins and
`releaseTriggers` puts it back as the attack ends, with anything the attack still owes nested above it
(CR 7.5.5f: the other abilities "are not resolved until after the attack resulting from Ambush and any
abilities triggered during the attack are resolved"). Held batches are keyed by attacker, so an attack
releases only what it set aside.

### Draining, and who is active

`drainTriggers` moves `activePlayer` to each ability's controller so a choice it raises reaches the
right side, and **restores it on a full drain**. Only on a full drain: stopping to ask a question
deliberately leaves it on the chooser.

The restore is load-bearing. A batch that resolved silently once left `activePlayer` parked on the last
ability's owner, the attack path read "the attacker" back out of that state and got the defender,
and `advanceTurn` then flipped the turn to the wrong player for the rest of the game.

### The AI

The bot answers both through quiescent scoring, which drives the owed chain before scoring, so each
option is priced by the boards it reaches rather than the board it starts from. Where options tie,
`settleTriggerOrderTie` takes option 0: resolving first for CR 7.6.10, and collection order for
CR 7.6.9. That is a regression guard rather than a preference. Both were fixed sensible answers before
the questions existed, and asking must not turn them into a coin flip.

Shielded is collected first, so a tie between it and another ability is Shield first. Where the search
can price the two apart it decides: Mae played into a 2-power unit takes the Ambush attack first and
ends damaged and shielded, rather than neither.

**Neither is raised by a card**, so both are exemptions in the source-attribution guarantee below.
`chooseNextTrigger` more than covers the gap: it names every waiting ability's source individually,
which is more than a single stamped source could say.

**Prompt volume is a known cost.** Three of one player's units dying together asks two questions even
when all three abilities do the same thing. Suppressing the prompt where order cannot matter is not
attempted in general: "cannot matter" is hard to establish, and getting it wrong silently removes a
real decision. Shielded and Restore are the exceptions (`yieldsOrder`, above), and it is measured on the board
rather than assumed.

### A decided game has no pending choices

**CR 6.6.2**: once a player's base has 0 remaining HP they "cannot take any actions, and cannot resolve
any abilities or effects", and CR 1.16.5 ranks base defeat first among the state-based situations that
pre-empt waiting triggers. So winning discards whatever was waiting, in two places:

- `checkWin` clears `pendingChoices` when it sets a winner.
- `pushChoice` refuses to add one to a decided game.

Both, because whether a trigger is raised before or after the win check varies by card and by code path.
A choice left pending on a won game is **unanswerable**, since `legalMoves` returns nothing once
`winner` is set, so it strands whatever is presenting it: an attack that won the game while triggering
Camtono put a card-reveal on top of the game-over screen that could be neither played nor dismissed, and
the menu could not be reached.

The rule belongs in the engine rather than in overlay ordering. A choice that does not exist cannot be
rendered, whereas a UI fix would leave the impossible state in the model for the next surface to trip
over.

### Suspending combat

An attack that raises a choice mid-flight splits into `beginAttack` (exhaust, the On Attack batch with Restore in it, `onDefense`,
suspend into `GameState.pendingAttack` if a choice is raised) and `completeAttack` (the damage step,
recomputed on the post-choice board per CR 6.3.4). It re-finds attacker and defender, so a ping that
defeats either fizzles gracefully, and clears Support-granted keywords last so they survive the
suspension.

An attacker's own On Attack choice can shape the damage step, by writing to `pendingAttack` while the
attack is suspended for it: a second defender (Darth Maul, `secondDefenderId`) or the defender
striking first (The Stranger, `defenderStrikesFirst`). `resumePendingAttack` carries both into the
damage step with the prevention progress. See `keywords-effects.md` "Attack targeting".

### Entering play as a copy

Clone's "you may have this unit enter play as a copy of ..." is settled before the unit exists, so
`playUnitCard` holds the whole play in an `enterAsCopy` choice (`EnterAsCopyPlay`: how it was paid,
from where, its exploited units, an entry fate) and returns. The board target is a unit to copy, and
Decline enters it as itself; either answer resumes the same `playUnitCard` call, which then records the
card as played and fires the arrival batch as any play does.

## Every choice can name the card that raised it

A prompt has to be able to say *why* the player is being asked, which matters most when the choice
came from the opponent's card.

**One exemption, and it should stay at one.** `chooseTriggerOrder` is raised by the rules rather than by
a card: it exists precisely *because* two cards triggered at once, so naming either would be arbitrary
and misleading. Its overlay lists the waiting triggers with their own sources, which is the real answer
to "why am I being asked this". `choiceSource.test.ts` carries the exemption as a one-element list, and
anything a card raises must still name that card.

Threading a source through by hand does not hold: there are **~185 `pushChoice` call sites**. There
are only **five** places an ability effect is invoked, and each already knows its card, so the source
is **stamped automatically**:

- `PendingChoice` gains `source?: DamageSource` via a **distributive conditional**
  (`T extends unknown ? T & { source? } : never`). A plain intersection collapses the union and
  breaks every `Extract<PendingChoice, { kind: 'x' }>` in the UI and tests.
- `stampChoiceSource(before, after, source)` diffs choice **ids**, not array length, because an
  effect can remove choices as well as add them. A choice that already names a source keeps it, so
  the most specific source wins when effects nest.
- Follow-ups raised while *answering* a choice inherit the answered choice's source, carrying the
  original card down an arbitrarily long chain. The resolved choice's own id counts as absent there,
  because repeatable picks (`multiPick`, `distributeDamage`, `dealOwnBaseForDiscount`) re-offer
  themselves under the same id and still need the source.
- A `GRANT_*` pseudo card is an internal ability carrier with no card-database entry, so it declares
  `sourceCardId` naming the real card, and prompts show that instead.

## Every choice also says what it is asking

Naming the source is half of a usable prompt. `choiceBody` in `utils/describeChoice.ts` writes the
instruction, and it is an **exhaustive switch**: the `default` branch assigns `choice` to `never`, so
adding a kind to `PendingChoice` without a prompt is a **compile error**.

That matters because the fallback is not merely vague, it can be wrong. A damage-prevention offer
rendered as "choose a target on the board" reads as *pick something to hit*, which is the opposite of
what it asks, and a player will reasonably conclude the decision was handed to the wrong side.

Two guards, catching different failures:

| Guard | Catches |
| --- | --- |
| Exhaustive `switch` on `choice.kind` | a new kind with no prompt, at compile time |
| `choicePrompt.test.ts` coverage sweep | a prompt that exists but renders as the fallback or empty in a real game |
| `choiceSource.test.ts` coverage sweep | a choice that cannot name the card that raised it |

The combined guarantee is that every choice reaching a player renders as
**`<the card that caused it>: <what you must do>`**.

Button labels are the same problem in a different place. `describeAction` never falls through to a
kind's internal name, and a bare `Accept`/`Decline` is avoided where it would be ambiguous: a
prevention offer reads `Prevent 1` / `Take the damage`.

**A tail effect belongs in both.** `selectDamageTarget.thenHealBase` carries the second sentence of a
card that damages and then heals, and the prompt and the log entry both name it. The log is the only
record of an effect the board can hide: a base healed and then hit again on the opponent's next
action looks like a heal that never happened.

## Presentation

- **Board-target kinds** (`BOARD_TARGET_KINDS` in `describeChoice.ts`) are answered by clicking a
  highlighted unit or base. The list lives next to the prompt table so the two cannot drift. It
  covers every kind whose answers name a unit or a base, the generic `selectUnitThen` included,
  except `peekTopDiscard` (its base answer picks whose deck to look at) and `mayPreventDamage` (a unit
  cost beside Prevent and Take buttons). The decline sits in the Action column, reading **Done** for a
  repeatable pick (`isRepeatable`: `multiPick`, `exploit`, the distributions, `damageAnyBases`), and
  a distribution shows how much is allocated (`allocation`) above it. The list is typed against
  `PendingChoice['kind']`, so a kind that no longer exists cannot linger in it.
- **Every board-target choice carries an `intent`** (`TargetIntent` in `types.ts`): what it does to
  the unit or base picked, which the board shows as the highlight colour. `help` is a buff, a heal, a
  Shield, Experience or Advantage token, or a ready; `harm` is damage, a debuff, Weakness or a
  defeat; `cunning` is an exhaust, a capture, a return to hand, taking control, or choosing which unit
  acts (the one that deals the damage, captures, or fires); `attach` puts a real upgrade card on the
  unit, which may help or hurt. `pushChoice` stamps it for every kind whose effect follows from the
  kind and its payload (`choiceIntent`: `mayLastingBuff` by the sign of its stats, `mayGiveTokens` and
  `distributeTokens` by the token, `selectPair` and `multiPick` by their mode, `damageAnyBases` by
  `heal`). `selectUnitThen` is generic, free text plus a continuation, so its raiser must state it:
  the type requires `intent`, and `unitThen`, `unitThenWp`, `selectUnitWithDecline` and `UpToSpec`
  take it as a required argument. A raiser can override a stamped intent by passing one. A targeted
  leader action declares the same field (`LeaderActionAbilityDef.intent`). `targetIntent.test.ts`
  pins that every board-target kind is stamped, and the coverage-deck sweep in
  `choiceSource.test.ts` that every one a real game raises carries one.
- **A choice answered with buttons is asked in a centre-screen overlay.** Kinds with a dedicated
  overlay (the ordering prompts, the card pickers, searches, naming) use it; whatever is left goes to
  the button prompt with the choice's question and one `describeAction` button per answer, but only
  when `answeredWithButtons` holds: every answer is a plain accept or the decline,
  and at least one is not the decline. An answer that is an attack (Ambush, Support, `mayAttack`,
  `mayAttackAnyUnit`) or names a unit, a base or a hand card (the board-target kinds,
  `peekTopDiscard`, `mayPreventDamage`, `playUnitFromHand`) keeps the choice where it is answered,
  with its decline and any unit-named buttons in the action buttons. So does a choice sharing the
  screen with a board-target choice.
- **Dismissing an overlay on your own trigger cancels the action** (`cancelChoice`, see the undo
  section of `architecture.md`). Where that is refused, the dedicated overlays block until answered,
  and the button prompt can only be put aside to read the board: the column's prompt then carries
  the question and a **Show choice** button in the action buttons reopens it.
- **Every prompt is one pattern**, on a phone and the desktop alike, `PhonePrompt` (`components/game/phoneLayout.tsx`):
  a panel over the dimmed board with the card that asked (`choiceSourceCard`, tappable to open it
  full size), the question (`describeChoiceQuestion`, the prompt without the card's name, which the
  panel already shows), and the shared `Button`s, the first accepting answer primary
  (`promptButtons`). The × is `cancelChoice` and appears only when it is offered; otherwise the
  button choice gets **Look at the board** to put it aside, and Show choice is the primary button in
  the controls column. The button choice, who resolves first, and the top card of a deck (beside the
  question, with no ×) use it. So does every card pick: `CardGridOverlay` draws its cards in a row
  in the panel, a selectable card itself the button (named with its action, "Loth-Wolf: Discard"),
  the rest dimmed, any card opened full size when held (or shown with Shift over it, with a mouse),
  and a lone button beside the cards (Done,
  Cancel) the primary. Naming a card or a Trait lists the first three matches as `OptionRow`s; the
  one chosen is named by the primary **Name ...** button. Which resolves next lists one answer per
  waiting ability, a line each, the first primary.
- **A distribution** (damage, tokens, indirect damage, healing) is answered on the board;
  its question stays in the controls column's prompt and `allocation` is drawn under it as a count,
  "1 of 2 placed" ("healed" for healing).
- **Your base's actions** are not action buttons: tapping the base opens a `LeaderMenu`
  as a `BASE`, holding **Use Epic Action** (greyed with "Used this game" once spent) and any action an
  upgrade on the base gives, each answering its `useBaseAbility` move.
- **The opponent's hand** dims the cards its discard cannot take and offers Done only when the legal
  moves allow declining, both read from the legal moves (a non-unit for Bodhi Rook, an event for Jam
  Communications, nothing to decline for Reveal Intentions).
- **`CardSelectOverlay`** is the centre-screen card picker: click the highlighted card to choose it,
  with a Cancel only when the choice is optional. Token art included.
- **"Look at a card" is PRIVATE.** The overlay renders only for the human's own choice, so the AI's
  look-at never surfaces and hidden information is preserved. A future public "reveal" reuses the
  shell with a public prompt and a confirm action.
- **A look "at any time" is not a choice at all.** A card that lets its player look at the top card
  of their deck whenever they like raises nothing: the deck count itself opens the card, for the
  human's own deck only (see "A standing permission to look" in `abilities.md`).
- **A triggered look that decides nothing is a view-only choice.** Grand Admiral Thrawn looks at the
  top card of each player's deck as the action phase starts. It has to be a choice, because it
  happens at one fixed moment and play waits for it, but it asks nothing: `lookAtDeckTops` carries
  the cards that were on top when the ability resolved (`tops`, the controller's own deck first, an
  empty deck left out, and no choice at all when both are empty), and its one legal answer is the
  Done (`skipTrigger`), which changes nothing. `DeckTopsOverlay` shows the cards with whose deck each
  is on, and Done, its one button and so the primary, answers it. The
  card identities live only in the choice and the overlay: the prompt text does not name them, the
  answer carries only the choice id, so the log line reads "Done" for either seat and a replay's
  moves hold no card. The kind is in `REVEALING_KINDS`, so a move that led to it cannot be cancelled.
- **A look that leads somewhere raises the follow-up from both answers.** Qi'ra looks at a hand and
  then names a card, and her look is view-only, so Done is the only way to answer it: a tail hung on
  the accept path alone would never fire. `lookAtHand.thenNameCard` is raised on the skip path too.
  `multiPick.thenAttackWith` is the same rule: Hotshot Maneuver's attack follows its damage picks
  whether they ran out or the player pressed Done.
- **An attack that follows another waits for it to end.** "Attack with 2 units (one at a time)" lends
  the first attacker a carrier whose attack-end ability raises the second `mayAttackAnyUnit`. Raising
  both up front would let the second be answered while the first is still suspended on an On Defense
  or prevention choice, since a player may answer any outstanding choice. The follow-up excludes the
  unit that just attacked, and each step's `attacker` filter and `optional` flag come from the card.
- **Naming a card either forbids it or prices it.** `nameCard` without a surcharge records a
  prohibition, enforced in `legalMoves` (Ryder Azadi). With one, the named card stays playable and
  costs the opponent that much more, charged in `effectiveCost` (Qi'ra). The two must not be confused:
  a surcharge left in the prohibition set would make the card unplayable instead of dear, so
  `namedByOpponent` filters those units out.
- **Naming a Trait is the same shape over a different list.** `nameTrait` offers every Trait printed
  on a card in the game (`nameableTraits`), as `nameCard` offers every card name in it, and the answer
  carries `traitName`. It records the Trait against the player named in `losesIt`, whose cards lose it
  for the phase wherever they are (The First Legion). The same overlay serves both.

### Searching always shows what it looked at

A search reveals the cards it examined even when none of them match, because they are about to go to
the bottom of the deck and knowing which ones is worth having. Pressing **Done** sends them there.

The trap is that some search kinds are mandatory and have no decline, so pushing an empty-eligible
choice would leave zero legal moves and deadlock the game. The rule is therefore: **offer the
acknowledge move only when nothing is eligible**, which keeps a real pick mandatory.

**What a search is looking for lives on the choice, not in the resolver.** `searchPlayFree` carries a
`filter` (trait, aspect or arena) and applies it again on every re-offer, because a search that plays
several cards re-derives its eligible set after each one. Hardcoding one card's filter there made every
other search-and-play offer the wrong cards, silently: Admiral Ackbar's "space unit" is not L3-37's
Droid or Darth Vader's Villainy unit.

**Where the cards physically are decides how they are put back**, and getting it wrong either
duplicates them or deletes them. `searchPlayFree` holds its window *out* of the deck while the choice
stands, so it bottoms the leftovers by appending. A first-pass `searchDraw` leaves the window on top of
the deck and bottoms by rotating. A multi-draw re-offer is the mixed case and marks itself `held`, so
both its accept and its Done treat the window as already removed.

A search that **plays** what it finds is normally free, and `budget` is the combined cost it may spend.
`costDelta` is the other form: a discounted purchase (Kelleran Beq's "it costs 3 less"), where
eligibility is what the player can still afford rather than what fits the budget, and the resources are
spent as the card is taken.

`searchPlayUpgrade` (Reforge) offers only upgrades whose `attachRestriction` allows the unit, pays the
cost less its `discount`, bottoms the leftovers, and then plays the chosen card through the same door as
an upgrade played from hand.

### Exploit: units chosen while paying

**Exploit X** (CR 7.5.16) is "while playing this card, you may defeat up to X friendly units; for each
unit defeated this way, this card costs 2 less". It is used at step 3 of Play a Card (determine the
cost), so it is a step inside the play rather than an ability that triggers from it.

`exploitTerms` says whether a card asks and on what terms: the printed numeral, plus any Exploit the
card gains as it is played (instances stack, 7.5.16.b): a `NextUnitGrant` with `exploit` (Count
Dooku's deployed side), or `extra` from the ability doing the playing (his front). The limit is capped
at the friendly units there are, and a card with none to pick asks nothing. The Marauder is the same
step on its own terms, declared as its `whilePlaying` hook: any number of units, each dealt 1 damage
and each saving 1. Greater Sarlacc is the step on **resources**: "defeat any number of ready resources
you control; for each, this unit costs 3 less". Its picks are cards in the resource zone, answered by
`optionIndex` from the menu rather than the board, since facedown resources are not on it. Any card in
the zone may be picked, up to the ready count, because which cards are the ready ones is the player's to
arrange (CR 1.7.4); each defeated counts as a ready one, so the ready count falls by one per pick.

The same step also carries an **additional cost** that saves nothing (Vernestra Rwoh: "as an additional
cost to play this unit, put up to 2 units that each cost 5 or less from your discard pile on the bottom
of your deck"), declared as `whilePlaying.fromDiscard` with a `limit` and a `maxCost`. Its picks are
places in the controller's discard pile, answered by `optionIndex`, so two copies of one card are two
picks; `discount` is 0, so Done is offered from the start and the card costs the same however many are
taken. The chosen cards go to the **bottom** of the deck in the order they were picked, and lend the
unit their "When Played" abilities: they are collected with the arriving unit as their source, so "this
unit" in a borrowed ability means the borrower, and they join the unit's own arrival batch for the
controller to order. A card whose "When Played" ability is borrowed this way is never itself played.

- **Legality reads the best case.** `canAffordFromHand` asks whether the effective cost less what the
  step could save fits what the player could pay (`payable`: ready resources, plus any Credit tokens
  and paying units, since what the step leaves is paid through the paying step below). For units that
  is the most it could save. For resources
  each pick is also one fewer resource to pay with, so every number of picks is tried: three ready
  resources play a 9-cost Greater Sarlacc for nothing, and two cannot.
- **The `exploit` choice comes before anything is paid.** The card stays in hand; the player picks
  friendly units one at a time. **Done is offered only once what is left to pay is affordable**, so a
  play that needs its discount cannot be stranded half paid, and reaching the limit finishes the play
  by itself.
- **The cost is read before the units go** (`exploitCost`), with the chosen units still in play: a
  unit that was discounting the card or providing an aspect icon still counts, since the cost is
  determined at step 3.
- **The defeats' abilities join the play's batch.** "Abilities that trigger while defeating units using
  Exploit resolve only after the Play a Card action has finished resolving, at the same time that a
  unit's When Played abilities resolve" (7.5.16.d). `defeatForCost` defeats the units and hands their
  collected abilities back, and the play fires them with its own, so the player orders an exploited
  unit's When Defeated against the new card's When Played. The Marauder's damage is dealt as ordinary
  damage and resolves what it triggers at once. A defeated resource triggers nothing.
- **The exploited units' powers are recorded** on the unit played (`exploitedPowers`), as read when
  they were defeated, for the When Played that counts them (Count Dooku).

The step belongs to a card that has it, played with the Play a Card action from hand (`playUnit`,
`playEvent`), to Count Dooku's front, which raises it itself with its Exploit 1, and to Jabba the
Hutt's deployed action, which raises it in its `credit` mode to hear whether a Credit token paid and
carries a `creditGrant` (Ambush for the phase when one did). **The other ways to play a card do not
offer Exploit**: `playCardFrom`, `playUnitFromHand`, the free plays and the discard grants pay the
card's effective cost. No card in the sealed sets both has Exploit and is commonly played that way.

**What the step leaves is paid like any other cost**, so a player who also holds a Credit token or a
paying unit meets the paying step next, in front of the step's last answer, with the units not yet
defeated.

In the AI the step is an ordinary chain: quiescence scores Done and each pick, within its budget.

### Paying: the step in front of every cost

**`payWith` is raised by the dispatcher, not by a card or a door.** When an action would ask a player
to pay and that player holds a usable Credit token or controls a unit that pays as a resource
(`unitPaysCosts`, Vuutun Palaa's Droids), the action does not run. A `payWith` choice is raised in its
place, holding the cost, the picks so far and the action itself as `resume`. See
`keywords-effects.md` "Paying a cost" for how the cost is measured and how the action resumes.

- **It stands in front of every cost alike**: a card played from hand, a play out of another zone, an
  ability's cost, a cost another choice carries. Accepting a `mayPayThen` raises it in front of that
  answer, with the `mayPayThen` still pending underneath.
- **It is asked even when ready resources would cover the cost**, and never of a player who has
  nothing but resources to pay with.
- **Answers**: `acceptChoice` with `credits` is Pay: it defeats that many Credit tokens and pays the
  rest from ready resources, finishing the step in one move. Tokens cannot be told apart, so the
  count is all there is to choose, and one is offered for each count that finishes it
  (`payWithCreditRange`: at least what ready resources leave uncovered, at most what is held and what
  is left of the cost). `acceptChoice` with a `targetInstanceId` takes a paying unit, one answer a
  unit, and `skipTrigger` is Done, offered once ready resources cover what the picks leave. Covering
  the whole cost with units, or running out of units to pick, finishes it without a Done.
- **A recorded game may answer a token at a time.** `acceptChoice` with an `optionIndex` and no
  `credits` was the token answer before Pay. Nothing offers it now, but it still takes one more token
  and leaves the step standing, so an older report or bench record replays move for move.
- **Nothing is spent until it finishes.** Tokens are defeated and units exhausted as the action
  resumes, so the count a player sees holds until then, and cancelling the step leaves nothing paid,
  nothing marked used and the turn where it was.
- **While it stands it is the only choice on offer** (`legalMoves` gates the queue on it, as it does
  on a trigger-order question): the action it holds may be the answer to one of the others.
- **Its id is `exploit-<card id>` for a card played from hand** and `payWith` otherwise. The first is
  the id that step has always had, so a recorded game with it in still replays.
- **In the AI it is an ordinary chain** like Exploit's: Done and each pick are moves the search scores.
  `legalMoves` offers an action exactly when `canPay` says its cost can be met, and the step can
  always be finished from there, so no offered play is left unpayable.

### Discarding a card instead of paying

"You may discard a Cunning card from your hand instead of paying this event's cost" (Bamboozle) is
asked as the event is played from hand and before anything is paid, as a `selectCardThen` over the
other hand cards that qualify (`discardInsteadOfCost`, `discardForCostIndices`). It is optional while
the cost could be paid and required when it could not, which is also when the play is legal at all
without the resources. The answer resumes the card's `ifYouDo`, which plays it through
`playEventFromHand`: discarding the chosen card (a discard from hand in every sense, so it is heard)
and paying nothing, or, declined, paying the cost as usual.

### Playing a card out of another zone

**`playCardFrom` is the one door for a play that is not the Play a Card action**: a card of any type,
out of `zone`, answered by `optionIndex` into its `candidates`. The zones are `hand`, `resources`,
`opponentResources`, `deckTop`, `opponentDeckTop` (Vermillion: either player may play the top card
of either deck), `discard`, `opponentDiscard` and `captured` (every card held under a unit the player
controls, Dryden Vos), plus four **paired** zones for a
card offered out of more than one place at once: `handOrResources`, `handOrDiscard`, `anyDiscard`
(both players' piles) and `handOrAnyDiscard` (hand, own pile, then the opponent's: A Fine Addition).
A paired zone is one zone holding one list, in the order the card names them, so an index past the
first part names the next. **A card that plays one card out of several places raises one choice over
a paired zone, never one choice per place**: two choices are two plays, and a mandatory one left
behind with nothing affordable could only be declined.

**A mandatory play is declined once nothing it names can be played.** Its candidates are re-read when
it is answered, and another play answered first can take the card it names or spend what it needed:
a leader's deploy offers every Plot card in resources, and When Has Become Now played out of that
offer raises its own play over the same cards, so whichever is answered first can empty the other.
With no candidate left, `skipTrigger` is offered and the play does nothing, rather than leaving the
player with no legal move.

`free` bypasses the cost and the aspect penalty (CR 8.5), `costDelta` adjusts it, and `waive` forgives
aspect penalties: all of them, the ones from named icons (Osha's Villainy), or exactly one of the
named icons (the LAW bases' "1 of its Vigilance, Command, Aggression, or Cunning"). "One of" needs no
pick from the player, since every penalty is the same 2 resources. `traitCostDelta` gives the cards
of one printed trait their own delta in place of `costDelta`, so one play prices its candidates
differently (Palpatine's Return: 6 less, or 8 less for a Force unit) and the affordability check
reads each card at its own price.

**A card played out of a zone somebody else owns is still theirs.** CR 1.5.2 ties ownership to the
deck a card started in, and playing it does not move it: `zoneCardOwner` reads the owner off the zone
and the index (for a resource, off `ResourceState.owner` where it is recorded), and the three type doors
take it as `cardOwner`. The doors also tell "when you play a card" whether the card came out of a
resource zone (`ctx.playedFromResources`, Bail Organa). So a unit played out of an opponent's
discard pile enters play under its player but is defeated into **its owner's** pile, an upgrade
attaches with that owner recorded on the attachment, and an event goes back to their discard when it
resolves. A unit whose owner and controller differ this way is `controlUntil: 'permanent'`, since
nothing hands the card back.

An upgrade cannot be priced until its host is known, so it goes on to **`attachPlayedCard`** and pays
there, as does a Pilot played with `piloting` (for its Piloting bracket, onto a friendly Vehicle with
room). `then` is how the play differs from a plain one and what follows it: the replacement resource
(`resourceTop`), Osha's "you may resource a card from your hand" (`mayResourceFromHand`, its own
choice), Endless Legions' "one at a time" (`again`, re-offering the rest re-indexed against the
shortened zone, capped by `againLimit` where the card reads "up to N"), Improvise's "if you don't,
you may discard it" (`elseMayDiscardTop`, offered only on the decline), the raising card's own "if you
do, ..." (`ifYouDo`, resumed once the card is played: Lando Calrissian, Major Vonreg), and, about the card just put
into play, `entersReady`, `delay` ("at the start of the next regroup phase, defeat it"), `damageIt`
and `tokens`. The `again` re-offer fires from **either** step, since a unit's or an event's play
finishes at the pick and an upgrade's at the attach. `always` raises the choice even with nothing
playable, so a player still sees what they looked at and the decline's tail still runs.

**Plot (CR 14, #470) raises this same `playCardFrom` choice from a game event rather than from a
card's own ability**: `deployLeader` calls it directly once the leader is in play, offering every
Plot card in the deploying player's own resources at once (`resourceTop`/`again`, exactly Endless
Legions' shape), at full printed cost with no `altCost`. The choice carries `plot: true`, a
`PlayFromTerms` field copied to the attach step and the re-offer, which is how a "next card you
play using Plot" discount reaches the cost of those plays and no others. No card registers a `whenDeployed` for
this: the reaction belongs to the deploy event, not to any one Plot card sitting inert in the
resource zone. See `keywords-effects.md` "Plot" for which cards need only the keyword and which need
more.

**Two comprehensive-rules facts decide what it costs**, and neither is inferable from the engine:

- **A card in its controller's own resource zone helps pay for itself.** CR 6.2.f orders the steps
  "Pay cost(s)" (4) then "Put card into play" (5), so the card is still a resource while the cost is
  paid; CR 14.e says so outright for Smuggle. The budget is therefore the whole ready count, the card
  included, and `payCost`'s `prefer` exhausts that card before any other, which costs its controller
  nothing because it is leaving the zone anyway.
- **Which resources a payment exhausts is not a player decision.** CR 1.7.4 lets a player rearrange
  their resources at any time up to the point a specific one is chosen, including which are ready and
  which exhausted, so long as the counts hold. Only the counts are game state, so no payment can
  strand a particular card and there is nothing here to put to the player.

`playUnitFromHand` remains the shorthand for an ability that plays a **unit** from hand, which 23
cards use and which is answered by `handIndex`; `playCardFrom` is what a play of any other type, or
out of any other zone, uses.

**Both are read against the board they are answered on, not the one they were raised on.** A
choice's `candidates` are what could be played when it was raised, and its controller can answer
another of their choices first: a second Plot card played while Fully Armed and Operational's "play a
unit from your hand" is still waiting spends resources that play was counting on. So `legalMoves`
offers a candidate only while its slot still holds that card and its controller can still pay for it
(`canPlayFrom`, and `handUnitCost` with `canPay` for a hand unit, which is also the price
`resolveAccept` charges). A `playUnitFromHand` with nothing left to offer gets a decline whether or
not its card says "may": the play lapses, as it does when there is nothing to list at the raise.

### "For this phase, you may play that card from a discard pile"

The one play-from-a-pile shape that is **not** a choice. It is a standing permission on the **Play a
Card action**, taken later, on a turn of the player's own, among their normal moves, so a pending
choice (answered now or declined now) is the wrong instrument for it.

A `DiscardPlayGrant` in `state.discardPlayGrants` names who may take the play, whose pile the card is
in, which card it is, and its terms (`free`, `costDelta`, `waive`, and `tokens` for the unit once it
arrives). `legalMoves` turns each live grant into a `playFromDiscard` action, one per legal host where
the card is an upgrade, re-reading affordability and legality each time, because a grant outlives the
board that created it. A grant whose card has left the pile offers nothing.

**The permission resolves through `playFromZone`**, exactly as a `playCardFrom` does, so paying, taking
the card out of the zone and handing it to the door for its type is stated once for both shapes. The
grant is spent on use and cleared unused as the regroup phase starts, alongside `bannedNames`.

The permission need not be its own player's: Stolen AT-Hauler gives an opponent a free play out of
**its owner's** pile, which is the case ownership above exists for. `searchDraw` can leave one
directly, with `discardIt` putting its find in the pile instead of the hand and `grantPlay` naming
the terms ("search the top 10, discard it, and for this phase you may play that card from your
discard pile").

### "Action: … play this card from your discard pile"

A card's own ability, rather than another card's permission, but the same shape on the move list (Kylo's
TIE Silencer, Salvaged Blaster, Brutal Traditions). Every other ability the engine offers belongs to a
card in play, a leader or a base, so a card in a pile offers one only by declaring it:
`CardDefinition.discardAction` names the condition (`usable`), and the effect is always to play that card
out of its owner's pile at its full cost. A unit's ordinary `actionAbilities` are never read from the
pile. `discardActionMoves` (`legalMoves.ts`) offers a `useDiscardAction` move for each distinct such card
whose condition holds and which could be played now, one per legal host for an upgrade, and
`useDiscardAction` (`resolve.ts`) plays it through `playFromZone`, the same door as a grant.

### Smuggle: a standing action, not a choice

"If this card is a resource, you may play it for its smuggle cost" (CR 14, #469) is the other shape a
permission to play from another zone takes: read straight off the card itself, every time legal moves
are generated, rather than granted by another card's effect. `smuggleMoves` (`legalMoves.ts`) offers a
`{ type: 'smuggle', resourceIndex, targetInstanceId?, granted?, costUnitId? }` `Action` for each
Smuggle a resource has (`smuggleTerms`: printed, or gained from Tech) that the player can afford — one
per legal host when the card is an upgrade, and one per friendly unit an additional cost could land on —
the same way `discardGrantMoves` turns each live `DiscardPlayGrant` into a `playFromDiscard` move.
`takeSmuggle` resolves it through the same `playFromZone` door a `playCardFrom` uses, with the
Smuggle's bracket as an `altCost` term (an alternate cost AND aspect list, not a discount) and a
`resourceTop` tail. See `keywords-effects.md` "Smuggle" for the cost mechanics and which cards read
the play back off themselves afterwards.

**An ability that makes a Smuggle play answers with the same moves.** "Play a card using Smuggle. It
costs 2 less" (Lando Calrissian) raises `playUsingSmuggle` with a `costDelta`, and `choiceMoves` offers
`smuggleMoves` at that delta, each carrying the choice's `choiceId`, as an attack answers an Ambush
choice. Taking one consumes the choice, makes the play and resumes the card's `then`. A decline is
offered only when no play is left, and it still resumes the card.

**Every play of an upgrade goes through one door**, `playUpgradeCardOnto`, whatever zone the card came
from and whether or not it was paid for: from hand (`playUpgradeOnto`, including Cin Drallig's and
Jabba's free plays), from a deck search (Reforge), from another zone (`attachPlayedCard`) and from the
top of the deck (Camtono's `mayPlayTopFree`). The caller takes the
card out of its zone and deals with the cost; the door attaches it, records it as played (for the phase,
and on the host for the round), fires the upgrade's own When Played in one batch with the host's attach
reactions (with `upgradePlayed`, so "when you play an upgrade on this unit" fires too), and runs the
unique rule.

**Every attach, played or not, is one write**, `attachUpgrades` in `effects.ts`, which only the door calls
with `played`. The attaches that are not plays still fire the new host's "when 1 or more upgrades attach
to this unit" (Sabine Wren), but not "when you play an upgrade on this unit" (Gar Saxon), and never count
as played:

| attach | why it is not a play | host's attach reaction |
| --- | --- | --- |
| a token given by an effect (`giveTokens`) | tokens are created, not played (CR 3.7.2, 3.7.2b) | fired once per grant |
| the Shield on a Shielded unit entering (`KEYWORD_SHIELDED`, through `giveTokens`) | Shielded gives a Shield token (CR 7.5.12a) | fired when Shielded resolves, nested under the unit's entry batch |
| Jocasta Nu moving an upgrade to a different unit | the upgrade detaches and attaches simultaneously (CR 3.6.14) | fired on the new host |

Detaching is not being defeated, so a move fires nothing on the old host ("when a friendly upgrade is
defeated" stays silent). A leader deploying with Shielded gets its Shield the same way a played unit
does. `upgradeAttachSites.test.ts` checks that `attachUpgrades` is the only append to
a unit's upgrades and names every call to it, so a new attach fails until it is classified.

**Every play of a unit goes through one door too**, `playUnitCard`: from hand as an action (`playUnit`),
and from each ability that plays a unit, whether from hand (`playUnitFromHand`), a deck search
(`searchPlayFree`), the discard (`mayPlayUnitFromDiscard`) or the top of the deck (Camtono's
`mayPlayTopFree`). An ability play is still a play (CR 6.2.0a), so the door records it as played this
phase before anything else, then enters the unit and fires its arrival batch. A unit
that arrives without being played (a token created, control taken, a captured card released, a leader
deployed) does not record. Each of those still *enters play*, though, and raises the arrival triggers for
it; taking control is the exception, since that unit is already in play. `unitPlaySites.test.ts` names
every append to a player's units, every call to `recordCardPlayed` and which arrivals collect the arrival
triggers, so a new arrival fails until it is classified.

## Unique rule

A player cannot control two cards with the same unique title. The check is keyed by card id (a
deck's duplicates share one, as do printings and listed reprints, which canonicalise onto it), applied
**per controller**, and re-run so three or more copies resolve down to one.

`uniqueChecks` runs as every step ends in `resolve` (each action and each answer to a choice), after
the state-based defeat sweep, for both players. That covers every way a second copy arrives, not just
playing one: a rescue, a guardian leaving play and releasing its captives, taking control of a unit or
an upgrade, a change of control ending (at regroup too), and an upgrade becoming a unit.

A title counts the player's units and upgrades **together**, so a unique Pilot is one title whether it
is a unit or attached with Piloting. An upgrade's controller is its `owner`, wherever it is attached,
so the opponent's copy does not conflict. A unit that entered play as a copy (Clone) is not unique and
is left out. Which choice is raised depends on where the copies are:

- **Any copy is a unit:** `selectUniqueUnitToDefeat`, a **board-target** selection, since the copies
  may differ in damage and upgrades. A copy attached as an upgrade has nothing of its own to click, so
  it rides along in `upgradeCandidates`, answered by index and shown as a button naming its host
  ("Defeat the copy on ...").
- **Every copy is an upgrade:** `selectUniqueToDefeat`; you pick one to defeat (mandatory, no cancel,
  centre-screen overlay).
- **On a base:** a second copy defeats the first without asking (`baseUniqueCheck`).

**The defeat is the next thing answered.** Every duplicated title raises its own choice, and they go to
the front of the queue, the active player's first. `settleChoiceControl` hands control to the front
one's controller, and `choiceMoves` gates that player's other choices behind it (after a payment in
progress, ahead of trigger ordering). The choices are rebuilt from the board each step, so a copy that
left play some other way drops out and three or more copies resolve down to one, an answer at a time.

Abilities that resolve without a choice in the same step as the arrival still see both copies: the
check runs as the step ends, not at the moment a copy arrives.
