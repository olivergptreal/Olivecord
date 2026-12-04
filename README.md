# OliveCord

A Discord-style chat website: make servers and channels, invite friends with a link, chat in real time, react to messages, and send private (encrypted) direct messages.

It's a plain static site (HTML, CSS, JavaScript) that runs free on **GitHub Pages**. Messages travel over the open [Nostr](https://nostr.com) relay network, so you don't need to run or pay for a server.

## Put it online with GitHub Pages

1. Create a new **public** repository on GitHub, for example `olivecord`.
2. Upload every file in this folder (`index.html`, `style.css`, `app.js`, `favicon.svg`, `.nojekyll`, `README.md`) to the repo's main branch. You can drag them onto **Add file → Upload files**.
3. In the repo, open **Settings → Pages**. Under **Build and deployment**, set **Source** to *Deploy from a branch*, choose branch `main` and folder `/ (root)`, then click **Save**.
4. After a minute your site is live at `https://YOUR-USERNAME.github.io/olivecord/`.

## Features

- **Accounts:** pick a display name and you're in. No email or password. Your account key is stored in your browser, and you can back it up in Settings to log in on another device.
- **Servers:** create a server with a name, icon and description. The owner can add or delete channels and delete the server.
- **Invites:** share an invite link (`…#invite=<server id>`). Anyone can also find servers in **Explore**.
- **Chat:** real-time messages with **bold**, *italic*, `code`, ```code blocks```, ~~strikethrough~~ and clickable links. You can react with emoji and delete your own messages.
- **Members list:** shows who's online and who's offline. The server owner gets a 👑.
- **Friends & DMs:** add friends by user ID, or click anyone's name to message them. DMs are end-to-end encrypted.
- **Unread markers:** shown on servers, channels and DMs.
- Works on phones too.

## Good to know

- Server channels are **public**: anyone can read them, like a public Discord server. DMs are encrypted, but who you messaged and when is visible.
- Clearing your browser data logs you out. Save your secret key from **Settings** first if you want to keep your account.
- To change relays, edit the `RELAYS` list at the top of `app.js`.
