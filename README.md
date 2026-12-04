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
- **Disappearing messages:** server messages vanish after **10 days**, and DMs after **20 days**.
- **Members list:** shows who's online and who's offline. The server owner gets a 👑.
- **DMs:** end-to-end encrypted direct messages.
- **Unread markers:** shown on servers, channels, DMs and friend requests.
- Works on phones too.

## Good to know

- Server channels are **public**: anyone can read them, like a public Discord server. DMs are encrypted, but who you messaged and when is visible.
- Message expiry uses NIP-40 expiration tags. Relays that support it delete expired messages, and OliveCord hides them everywhere either way.
- There's no "forgot password" email. If you lose your password, log in with the recovery key from **Settings**.
- To change relays, edit the `RELAYS` list at the top of `app.js`.
