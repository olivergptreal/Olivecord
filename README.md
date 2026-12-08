# OliveCord

A Discord-style chat website: make servers and channels, invite friends with a link, chat in real time, react to messages, and send private (encrypted) direct messages.

It's a plain static site (HTML, CSS, JavaScript) that runs free on **GitHub Pages**. Messages travel over the open [Nostr](https://nostr.com) relay network, so you don't need to run or pay for a server.

## Put it online with GitHub Pages

1. Create a new **public** repository on GitHub, for example `olivecord`.
2. Upload every file in this folder (`index.html`, `style.css`, `app.js`, `favicon.svg`, `.nojekyll`, `README.md`) to the repo's main branch. You can drag them onto **Add file → Upload files**.
3. In the repo, open **Settings → Pages**. Under **Build and deployment**, set **Source** to *Deploy from a branch*, choose branch `main` and folder `/ (root)`, then click **Save**.
4. After a minute your site is live at `https://YOUR-USERNAME.github.io/olivecord/`.

## Features

- **Accounts:** sign up with a username and password, then log in from any device. Usernames are unique. Your account key is encrypted with your password before it's stored. You can change your password in Settings, which also has a recovery key in case you forget it.
- **Friends:** send friend requests by username. There's a Pending tab to accept or ignore requests, plus Online and All lists, and you can remove friends.
- **Servers:** create a server with a name, icon and description. The owner can add or delete channels and delete the server. Servers you join are saved to your account, so they show up on every device.
- **Invites:** share an invite link (`…#invite=<server id>`). Anyone can also find servers in **Explore**.
- **Chat:** real-time messages with **bold**, *italic*, `code`, ```code blocks```, ~~strikethrough~~ and clickable links. You can react with emoji and delete your own messages.
- **Mentions:** type `@` and pick someone from the list, or type their username (like `@owenai`). They get a highlighted message and a red badge on the server and channel.
- **Images:** click ⊕ next to the message box, paste an image, or drag one into the chat. Photos are shrunk automatically so they send fast, and clicking one opens it full size. This works in DMs too.
- **Replies:** hover over a message and click ↩️ to reply. The reply shows what it's answering and pings the original sender.
- **@everyone:** server owners and the admin can ping the whole server.
- **Red dot on the tab:** if someone pings you or DMs you while you're on another tab or another server, a red dot appears on the OliveCord tab icon.
- **Ban polls:** any member can start a ban poll from someone's profile. It runs for 24 hours and passes with at least 3 yes votes and more yes than no, which bans that person from the server. Server owners and the admin can't be ban-polled.
- **Games:** type `/wordle` for the Daily Word (a new word every day at midnight, the same for everyone) or `/flappy` for Flappy Shades. You can share your result in chat.
- **Points:** new accounts get a 🪙 250 point welcome bonus, and you earn 🪙 5 points for every message you send in servers. Your balance and a progress meter show on your profile for everyone, and at the bottom left for you.
- **Shop:** 🛒 Shop (under Direct Messages) sells 14 original avatar decorations for 🪙 1,000 each: Kitty Ears, Skull Ring, Space Helmet, Ring of Fire, Royal Crown, Neon Hearts, Big Headphones, Halo & Wings, Galaxy Orbit (animated), Snowflakes, Lightning Storm, Cherry Blossoms, Devil Horns, and Party Hat. The older pixel decorations still need codes. The animated **OliverGPT** decoration is exclusive to @olivergptmain.
- **Blackjack:** type `/blackjack` to play against the dealer for points. 6-deck shoe, blackjack pays 3:2, the dealer stands on soft 17, and you can hit, stand, double down, split once, or take insurance when the dealer shows an ace.
- **Coinflip:** type `/coinflip`, pick heads or tails and bet. A win pays double, and win streaks add a bonus (+10% per win in a row, up to +50%). "Let it ride" re-bets your winnings, and your best streak is saved.
- **Disappearing messages:** server messages vanish after **10 days**, and DMs after **20 days**.
- **Profile pictures:** upload any image in **Settings**. It's cropped to a square and shrunk to 160 px.
- **Avatar decorations:** pixel frames that go around your avatar, unlocked with codes in **Settings**.
- **Anti-spam:** sending 5 messages within 5 seconds locks you out for 2 minutes. If you spam again within an hour of that ending, the wait doubles each time (4, 8, 16, 32 minutes), up to 1 hour. The cooldown is saved to your account, so refreshing or switching devices doesn't skip it.
- **Slowmode:** server owners can set a per-channel slowmode (5 seconds to 6 hours) with the 🐢 button. The site admin (**@olivergptmain**, marked 🛡️) can set it in any server. Owners and the admin don't have to wait.
- **Players:** the 🌐 Players page (under Direct Messages) lists every account on OliveCord, with search and online status.
- **Members list:** shows who's online and who's offline. The server owner gets a 👑.
- **DMs:** end-to-end encrypted direct messages.
- **Unread markers:** shown on servers, channels, DMs and friend requests.
- Works on phones too.

## Single-file version

`olivecord.html` is the whole site in one file, with the code, styles and decoration images built in. Anyone can download it, double-click it and use OliveCord in their browser. It still needs internet, and it talks to the same chat network as the website, so everyone sees the same servers, friends and messages. Invite links made from it point to the hosted site.

After changing the site, rebuild it with `python3 tools/build_single.py`.

## Adding a new avatar decoration

1. Add a 256×256 transparent PNG to `decorations/`, for example `decorations/star.png`. The ring should take up the middle ~77% of the image.
2. Pick a code, for example `STAR-ABCDE`, and get its hash. Codes aren't case-sensitive, so hash the UPPERCASE version:
   `printf 'STAR-ABCDE' | sha256sum`
3. Add a line to the `DECORATIONS` list near the top of `app.js`:
   `{ id: 'star', name: 'Shooting Star', hash: '<the hash>' },`
4. Bump `?v=` on the `app.js` and `style.css` links in `index.html` so browsers load the new files.

Only the hashes go in the code, so your codes stay secret even though the repo is public.

## Site admin

Admin powers belong to **@olivergptmain**, locked to that account's public key in `ADMIN_PUBKEYS` in `app.js`. The admin is the only one who can:
- delete anyone's message (🗑️ when hovering a message)
- ban or unban people from all of OliveCord, or lift a server ban (from their profile)
- delete servers (server menu)
- set slowmode in any server
- reset someone's points to 0 (from their profile)

@olivergptmain also has every decoration unlocked, unlimited points (shown as ∞), and no spam cooldown.

The admin can never be banned. `tools/whois.html?u=USERNAME` shows the public key behind any username.

## Good to know

- Points are play money with no real-world value, and they can't be bought. Like codes and cooldowns, they're enforced by the site itself, so someone who edits the page's code could change their own balance. The admin can reset anyone's points.

- Server channels are **public**: anyone can read them, like a public Discord server. DMs are encrypted, but who you messaged and when is visible.
- Message expiry uses NIP-40 expiration tags. Relays that support it delete expired messages, and OliveCord hides them everywhere either way.
- There's no "forgot password" email. If you lose your password, log in with the recovery key from **Settings**.
- To change relays, edit the `RELAYS` list at the top of `app.js`.
