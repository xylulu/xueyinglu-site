# www.xueyinglu.org

The website of Xueying Lu's research group: one page that GitHub Pages serves for free, with an editor built in so the page can be changed in the browser.

## What is here

- `index.html`: the whole site.
- `style.css`: colors, fonts and layout.
- `editor.js`: the page editor. Visitors never load it.
- `images`: the group photos, the portrait and the browser-tab icon (`favicon.svg` and `favicon.png`).
- `files/CV_Lu.pdf`: the CV; the site links to that name.
- `home`, `people`, `research`, `teaching`, `external-links`, `cv`: one small page each that sends the old site's address to the right place. Leave them here so that old links keep working.
- `CNAME`: added by GitHub when the custom domain is set. Leave it here.
- `.nojekyll`: tells GitHub to publish the files as they are.

## Editing the site

Open **www.xueyinglu.org/?edit** (bookmark it). An editing bar appears at the bottom of the page.

- Click any text and type. Enter starts a new paragraph; in a list it adds a copy of the item below for you to change.
- Point at an item (a person, a paper, a paragraph) for buttons that add a copy below, move it, or delete it. For a whole research area, point at its title.
- Point at a photo to replace it. Replace CV swaps in a new PDF.
- Select words and press Link (Ctrl+K, or ⌘K on a Mac) to link them. Click a link to change or remove it.
- Undo reverses adds, moves, deletes and replacements; Ctrl+Z (⌘Z) undoes typing.
- **Publish** puts the changes online. The site shows them within a minute or two; wait that long before editing again.

### Setting up Publish (once on each computer)

1. Press **Publish**. A window asks for your GitHub user name, the repository name and a token.
2. In that window, click **Create the token on GitHub**. GitHub opens its token form with the name, a one-year expiry and the permission Contents: Read and write filled in. Under **Repository access**, choose **Only select repositories** and pick this repository, then press **Generate token**.
3. Copy the token, paste it into the window and press **Check and save**.

The token is kept only in that browser and is sent only to GitHub. On a shared computer, untick "Remember on this computer" (or use More → Publishing settings → Forget this computer afterwards). Once Publish is set up, an "Edit page" button appears at the bottom right of the site, in that browser only. When the token expires after a year, Publish says so: create a new one the same way.

Without a token: More → Download the page, then on github.com choose **Add file → Upload files** and upload the downloaded `index.html` (and a new photo to `images`, a new CV to `files`, keeping their names).

## Keeping it up to date

The page needs a change only when something changes, usually once a year:

- People: add new members and move graduates to Alumni.
- Teaching: add new semesters.
- CV: Replace CV, then Publish.

New papers appear through the Google Scholar link with no change here.

## Putting it online (once)

1. Create a **public** repository on GitHub named `xueyinglu-site` and upload all of these files, keeping the folders.
2. In the repository, open **Settings → Pages**. Under "Build and deployment", choose "Deploy from a branch", branch `main`, folder `/ (root)`, and save. A few minutes later the site is at `YOUR-GITHUB-USERNAME.github.io/xueyinglu-site/`. Check it there.
3. Verify the domain, so that nobody else can use it on GitHub: in your **profile** settings, open **Pages → Add a domain**, enter `xueyinglu.org`, and add the TXT record GitHub shows to the domain's DNS.
4. Back in the repository's **Settings → Pages**, enter `www.xueyinglu.org` as the custom domain and save. Do this before the next step.
5. Where the domain's DNS is managed, change the records:
   - `www`: a CNAME record pointing to `YOUR-GITHUB-USERNAME.github.io` (it pointed to Google Sites).
   - `xueyinglu.org` itself (`@`): four A records, `185.199.108.153`, `185.199.109.153`, `185.199.110.153` and `185.199.111.153`. Remove its old A record and any forwarding.
6. DNS changes can take up to 24 hours. When GitHub's check passes, tick "Enforce HTTPS" on the repository's Pages settings.
7. Then remove the custom domain from the Google Site. Keep the Google Site itself as a backup.

Visitors' browsers load only the Inter fonts from Google Fonts; there is no tracking. The editor talks to GitHub only when you publish.
