# SWU help

## Setup

The **Star Wars: Unlimited** setup screen opens from game select, at dmgctrl.app/swu, or on its own when SWU is the game you played last. The first time, it shows a splash for a moment while it gets the card data from the internet; after that it keeps the data for playing offline. Opened offline before it has the data, it says so: **Try again**, or **Play X-Wing** instead.

Setup has four things: **Mode**, **Your base** (and **Their base** with 2 players, or the seating grid in Twin Suns), **Match**, and the button that starts play.

### Mode

Choose **1 player** to track your base alone, **2 players** to set up a base for each side, or **Twin Suns** for 3 or 4 players round one device. Your choice is kept for next time; the first time it is 1 player.

With 2 players, **Go to game** opens the two-player game: one phone flat on the table between you, with a half each (see Game).

### Your base

The first time, the card reads **Choose your base**. Tap it to open the base sheet.

Once chosen, your base is kept: it is there next game, and next time you open the app. The card shows its art, its aspect, name, set and HP. Tap **Change base** to pick another.

### Their base

With 2 players, a **Their base** card sits beside yours. The first time it reads **Choose their base**, and the start button waits with "Choose their base to start." Tap the card, or **Change base** once there is one, to open the same base sheet as yours. Their base has no Favourite, and it never joins your Recent bases.

Their base is kept from your last 2-player game, and the card says **Same as last game** while it is unchanged.

### Twin Suns

With Twin Suns, the bases sit in a 2×2 grid that is the seating round the table. **Your base** is always bottom right, nearest you as you hold the phone, with its Favourite star. Every other cell reads **Add base**: add each opponent's base in the cell where they sit. A base never moves once placed.

Tap any base to change it. An opponent's base sheet is titled **Opponent's base**: it lists the bases **Used for other players before** in place of your favourites and recent bases, and has **Remove base**, which empties that cell and moves nothing else. Opponents' bases have no Favourite and never join your Recent bases.

**Go to game** needs at least 3 bases, yours and two opponents'; a fourth is optional. The line under Match says how many are playing, or how many more bases are needed. The bases and their cells are kept for your next Twin Suns game. Go to game opens the Twin Suns game (see Game).

### Choosing a base

The base sheet lists:

- **Favourites** first, then **Recent**: the last 6 bases you played, without repeating a favourite. The first time, before you have either, every base is listed.
- A **search** box: type part of a base's name. Every base is searched.
- Four **aspect** buttons (Vigilance, Command, Aggression, Cunning): tap one to list only that aspect, with or without a search. Tap it again to clear it.

Each base shows its aspect, name, set and HP, and your current base has a tick. Tap a base to choose it; the sheet closes. Close the sheet with × to keep the base you had.

### From an SWUDB deck

If you have an unlisted or public deck on swudb.com, its base comes with the link:

1. In the base sheet, tap **Paste SWUDB link**
2. Paste your deck link (e.g. `https://swudb.com/deck/AbCdEfGhI`). Edit links are corrected to view links
3. Tap **Load**: the deck name appears with its base
4. Tap **Use this base**, or the base itself

A link that isn't a deck says **Invalid deck URL**; a private deck says **Deck not accessible**; a deck whose base the app doesn't know says **Base not recognised**. Tap **Search instead** to go back.

### Favourites

Tap **Favourite** on the Your base card to save your base as a favourite: the star fills. Tap it again to remove it. Favourites come first in the base sheet.

### Match

Choose **Casual** or **Tournament**; your choice is kept. With Casual, **Go to game** opens the game. With Tournament, **Start tournament** opens a sheet where you set the format, best of 1 or 3 and the rounds, then **Start round 1** goes straight to the game (see Tournament). While a tournament is under way the button reads **Go to tournament** and takes you back to it.

The button is disabled until you have chosen a base, with 2 players until you have chosen theirs too, and in Twin Suns until at least two opponents have a base.

### More

Tap ⋯ at the top right for **Help** and **Settings**. Tap <svg width="0.8em" height="0.8em" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style="vertical-align:middle;display:inline-block"><path d="M15.5 5L7 12L15.5 19Z"/></svg> at the top left to go back to game select.

### Troubleshooting

**Base art isn't loading:** check your connection and try restarting the app. The app needs an internet connection on first load to fetch card data; after that it is kept on your device and refreshed every 24 hours.

**Newly previewed bases not selectable:** a new base appears once it is published to starwarsunlimited.com and the card data next refreshes.

## Game

Your phone stands in for your base. The card fills the screen from top to bottom, and the controls sit in the narrow margins either side of it. Nothing covers the card's top band (HP, name, aspect); the damage goes in the open art below it, above the text box. Only the epic action and Force overlays cover the text box, as the physical tokens do. The 1-player screen is landscape only: held in portrait it stays landscape on the phone, turned on its side, so turn the phone to read it. Once the game is open it stays put on the phone: turning the phone round does not turn the screen round with it.

**Starting a game:** the card shows **Start**. Tap the card to begin round 1. Between games of a best of 3 it shows the last result and **Start game N**.

### Damage

The card is the damage control:

- **Tap the card** to add 1 damage
- **Drag up** on the card to add several, **drag down** to remove several. While you drag, the amount floats beside your finger, on the side nearer the middle of the screen, and the card's border turns red for damage or green for healing; the amount is applied when you let go. It grows by 1 for roughly every 16px you move, and stops at what your base can take (up) or the damage it has (down)

The big number is the damage taken; **HP left** under it is your base's HP minus that damage.

With **Damage −/+ buttons** on, **−** sits at the foot of the left margin and **+** at the foot of the right. Tap for 1, or press, hold and drag upward on either for several.

### Left margin

From the top:

- **Back** returns to setup (or to the tournament). In casual play the damage resets
- The **epic action** button, on a base with an epic action: greyed until the game starts, then gold. Tap it once you've used the epic action: it greys out with **USED**, and a gold **Epic Action Used** overlay, with the dmgCtrl mark behind it, covers the card's text box so your opponent can see it. The overlay takes no taps (a tap on it is a tap on the card); undo in the log takes the epic action back
- The **Force** button, on a base that creates the Force (see below)
- The **initiative bar**: **OPP** at the top, **YOU** at the bottom. Tap the side that has the initiative; it fills in. Before the game starts, tap either side freely to say who starts with it. Once the game is under way, taking it is once per round: when a side takes it (the holder tapping its own side again counts), the other side is greyed out until **Round**. Taking it is a log entry, so Undo takes it back. Initiative doesn't reset between rounds: if no one takes it, it stays with its holder

### Right margin

- **Log** opens the log drawer: everything that happened this game, newest first, under the round it happened in, each entry marked in the colour of what it logs (red for damage, green for a heal, gold for the epic action, blue for the Force). The newest entry has **Undo**, which takes it back; repeat to step further back. Close it with its close button or a tap outside it
- **More** holds **Help** and **Settings**, and between games of a Limited best of 3, **Change base**
- In a best of 1 or 3: the **timer**, and the **Games** chip with the score so far (you first)
- **Round** (once the game has started): the current round. Tap it for the next round
- **End game** (see below)

### Ending a game

Tap **End game**, choose **Won**, **Lost** or **Draw**, and tap **Record**. **Keep playing** closes the sheet without recording. When your base reaches 0 HP, End game opens by itself with Lost chosen.

**Undo** in the log takes back a recorded result, restoring the damage and round.

**Casual:** the result is shown with the round it ended in and the damage taken. **Rematch** starts again on the same base with the damage reset; **New setup** goes back to setup.

**Best of 1 or 3:** the result advances the Games chip and the damage resets. The next game starts from the card. When the match is decided it goes to the tournament.

**Draws**, including an intentional draw agreed before game 1, are recorded through End game, which is there before game 1 of a tournament match for that reason. A draw ends the match.

**Changing base (Limited best of 3):** between games, **More › Change base** lists the bases of your set. The next game is played on the one you choose.

### Timer

Casual games have no timer. In a best of 1 or 3 the timer starts with game 1 and runs until the match ends. It turns amber under five minutes and red under one.

Tap the timer to open **Round and timer**. Before game 1, it also sets the **game length**, in 5-minute steps from 5 to 90 minutes. The length is remembered separately for best of 1 (25 minutes at first) and best of 3 (55 minutes at first), and is fixed once game 1 starts.

When time is called and you record a win or a loss, the match ends there.

### The Force

The Force button appears according to the **Force tokens** setting (LOF bases at first): on Legends of the Force bases whose ability creates the Force, on every base with **Always**, and never with **Off**.

- It is greyed until the game starts
- Tap it to gain the Force: the button fills blue, and a blue **The Force is With You** overlay, with the Force token behind it, covers the card's text box so your opponent can see it
- Tap the button or the overlay when you use the Force

With both the epic action used and the Force, the two overlays share the text box, half each.

#### Mystic Monastery

**Mystic Monastery** (LOF-022) can create the Force up to three times a game. Its Force button shows the uses left (**3 LEFT** at the start). Each tap gains the Force and uses one; tap again when you use the Force. After the third use the button is disabled.

### Two players

With **2 players** chosen in setup, one phone lies flat on the table between you. The screen is portrait and split in two: the bottom half is yours, the top half is theirs, turned round to face them. It stays that way whichever way the phone thinks it is turned, since a phone lying flat flips unreliably.

Each half has its player's base as the damage control, exactly as in 1 player: tap for 1, drag up (from that player's side) to add several, drag down to remove. Each half counts its own damage, and both can be touched at once. At each player's edge sit their **epic action** or **Force** button and **Initiative**: tap **Take initiative** on your half to take it from the other player. As in 1 player, it is once per round once the game is under way: when one half takes it (the holder tapping it again counts), the other half's button is greyed out until **Round**. With **Damage −/+ buttons** on, each half has its own − and +.

The strip across the middle holds **Back**, **Log**, **Round**, **End game** and **More**, and in a best of 1 or 3 the timer with the games score. Before the game both cards say **Start**: tap either to begin. Round and End game wait for the game to start. The middle strip's text faces the bottom player.

Log entries name the base ("Their base: 3 damage"), and the log drawer faces you. Undo takes back the newest entry, on whichever half it was.

**Ending a game:** when either base reaches 0 HP, End game opens by itself, worded for the bottom player: Won when their base is destroyed, Lost when yours is. Results are recorded from your side, in casual play, best of 1 and 3 and tournaments alike. After a casual game each half shows its own result (**Game won** or **Game lost**), and the middle strip offers **New setup** and **Rematch** (both bases kept, damage reset).

### Twin Suns

With **Twin Suns** chosen in setup, one phone or tablet lies flat in landscape with two players along each long side. Each base sits in its setup cell: yours bottom right, facing you as you hold the device, and the top row turned round to face the players across. The bar faces you too. With 4 players the bar runs between the side-by-side bases; with 3 it sits between the two bases on one side and the single base is centred on the other, with **Back**, **Log**, **More** and **End game** at the right of it, in line with the base beside them. The screen is landscape only: held in portrait it stays landscape on the device, turned on its side, so turn the device to read it. Once the game is open it stays put on the device: turning the device round does not turn the screen round with it.

The screen opens asking **Who has the initiative?**: the bases light up, and tapping the base of the player who takes it starts the game at round 1. Undo takes the choice back and asks again. Each card is its player's damage control: tap for 1, drag up (from that player's side) to add several, drag down to remove. A base with an epic action has a round yellow button at the right of its text box: tap it when used, and the **Epic Action Used** overlay covers the text box, as in 1 and 2 players (undo in the log takes it back). A base with the Force (by the same **Force tokens** setting) has a round blue button at the left: tap it to gain the Force and show the Force overlay, and tap the overlay when the Force is used. On **Mystic Monastery** the button shows the uses left and is disabled after the third.

The three counters and **Round** sit together in the middle of the bar, with **Back**, **Log** and **More** at its top and **End game** at its foot (with 3 players, beside the single base instead). Each question the game asks (who claimed a counter, who destroyed a base, End game's confirmation, the result) shows in the bar's middle, with its answers. The counters are always shown in Twin Suns, whatever the Initiative setting (that setting applies to 1 and 2 players):

- **Plan** and **Blast**: tap one, then the base of the player who claimed it (the bases light up; **Cancel** backs out). Its token sits on that base and the button shows as taken until **Round**, which returns both and moves the round on. **Blast** also deals 1 damage to every other base still in the game.
- **Initiative**: tap **Initiative** in the bar, or the token on the base that holds it, then the base that takes it. It stays there across rounds. Choosing who has it when the game opens does not count, but after that taking it is once per round: once someone takes it (the holder taking it again counts), the button shows as taken and the token can't be tapped until **Round**.

Each player takes one counter a round: while a counter is being claimed, a base that has already taken one this round doesn't light up and can't be chosen. Holding the initiative from an earlier round doesn't count. **Round** appears only once Plan and Blast are claimed and the initiative has been taken this round.

**A base destroyed:** a base reaching 0 shows **Destroyed** over its card, and the bar asks who destroyed it. Tap that player's base to heal it 5 ("+5 healed"), or **No one** to skip the heal. **Undo the damage** takes back the last hit instead. A destroyed base is out: its card stays covered and takes no input. The bar then shows **Last phase**, and **Finish game** replaces Round; the counters still work until then.

**Game over:** **Finish game**, or **End game** then **End game now** at any point, ends the game. Each base shows its place over its card, facing its player: **1st · Won**, then 2nd and 3rd with their HP left. A tie for most HP left is a draw between those players (**1st · Draw**). The bar lists the result, with **Rematch** (same bases and seats, damage reset) and **New setup**. The result is recorded from your side, as in 1 and 2 players. A rematch asks who has the initiative again.

Log entries name the base, the log drawer faces you, and Undo takes back the newest entry, a whole Blast included. The choice of who has the initiative opens Round 1 in the log.

### Troubleshooting

**The wrong base is showing:** tap Back on the game screen to return to setup and choose again.

**Card art isn't loading:** the image server may be unavailable. The card shows the base name and game text instead, and the game still works.

## Tournament

The Tournament screen tracks your W–L–D record across the rounds of a structured event. Your progress is saved automatically: you can close the app between rounds, and opening it again brings you back to the tournament.

### Starting a tournament

On the setup screen, choose your base and **Tournament** under Match, then tap **Start tournament**. A sheet opens with:

- **Format**: **Premier**, **Eternal** or **Limited**. Premier the first time; your last choice is remembered.
- **Match**: **Best of 1** (a single game) or **Best of 3** (first to 2 wins), Best of 3 to begin with, to match your event.
- **Rounds**: the number of Swiss rounds in your event, 2 to 16 (5 to begin with).

All three are fixed once round 1 starts. Tap **Start round 1** to go straight to the game, or **Cancel** to go back to setup.

### Format

A casual game has no format: the base sheet lists every base, whatever its set. In a tournament your base must be legal in the format. While Tournament is chosen, the base sheet lists only bases legal in your last format, for both players, and a deck loaded from an SWUDB link says so if its base is not. If the base you have chosen isn't legal in the format picked on the sheet, the sheet says so, offers **Change base**, and **Start round 1** waits until it is.

| Format | Bases allowed |
|---|---|
| **Premier** | The two most recent rotations, plus sets that are always Premier legal |
| **Eternal** | Every set |
| **Limited** | Standard sets (Sealed, Draft and Chaos) |

### Between rounds

When a match ends, the game returns here. The header shows the game, format, match and number of rounds. On the left are your **record** (wins–losses–draws), your points, and your base. On the right is every round of the event:

- a played round shows **Won**, **Lost** or **Drawn** and the games score (yours–theirs);
- the next round is outlined and marked **Next** (or **In progress** if you left a match part way through);
- rounds still to come are dimmed. A long event scrolls within the list.

Tap **Start round N** to play the next round, or **Return to round N** to go back to a match you left. **Back** takes you to setup and keeps the tournament; **Go to tournament** there brings you back. Help and Settings are under **More** (the ⋯ button).

A win scores 3 points, a draw 1 and a loss 0.

### Dropping or finishing

**Drop** opens a sheet showing your record. **Keep playing** closes it; **Drop** leaves the tournament, clears your record and returns you to setup. This can't be undone.

Once every round is played the screen reads **Tournament complete**, with your final record. **Finish** clears the tournament and returns you to setup.

### Change base (Limited, best of 3)

In a Limited best of 3 tournament you may switch your base between games of a match. After a game of the match is played and you go back to the tournament, **Change base** appears beside your base: it opens the base sheet on the bases of your base's set, and your choice applies for the rest of the match. The next round goes back to your registered base.

### Player portal

The **Player portal** button opens your melee.gg profile page, where you can check pairings and submit results.

To set it up, tap **Enter player ID**: this opens Settings, where you enter your **Melee player ID** (the identifier shown in your melee.gg profile URL). Once entered, the button changes to **Player portal** and opens melee.gg directly in your browser. The ID is remembered, and you can change it at any time in Settings.

### Match timer

In a tournament the game screen has a match timer: 55 minutes at first for best of 3, 25 for best of 1. Set the length on the game's timer before the match starts; each is remembered for next time. It starts when you tap **Start** at the beginning of the first game and runs until the match ends (see Game › Timer).

## Rules

The full Comprehensive Rules for Star Wars: Unlimited are on the official website:

[starwarsunlimited.com/how-to-play](https://starwarsunlimited.com/how-to-play?chapter=rules)
