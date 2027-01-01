# Set up your site

Setup has two parts. **Start writing** takes about 10 minutes and gives you a live site and its editor. **Add your domain and newsletter** takes about 15 more, whenever you're ready. It's all in the browser, with no terminal and nothing to copy between sites but one key.

**What you need to start**

- A free [GitHub](https://github.com/signup) account, which keeps your writing. Your site can't be made without one.
- A free [Cloudflare](https://dash.cloudflare.com/sign-up) account, which hosts the site.

**What you need only for the newsletter**

- A domain name, such as `yourname.com`. It's the only thing that costs money. Without a newsletter you don't need one: your site gets a free address.
- A free [Resend](https://resend.com) account, or a free [Kit](https://kit.com) account if you expect more than 1,000 subscribers.

## Start writing

### Step 1: Deploy

Sign in to [GitHub](https://github.com/login) first. Then, keeping this guide open, open **[Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/shinuchihq/shinuchi/tree/main/template)** in a new tab and sign in there. You land on a page called **Set up your application**. Fill it in from top to bottom. Only the fields in bold need you; leave the rest as they are.

| Field | What to do |
| --- | --- |
| **Git account** | Choose your GitHub account. If it isn't there, press **New GitHub connection** and approve Cloudflare on GitHub. If GitHub asks which repositories, choose **All repositories**; you can narrow it to your site's later. |
| **Create private Git repository** | ✅ Tick it. In a public repository, anyone can read your drafts. |
| **Project name** | A short name for your site, such as `field-notes`. It becomes part of your site's first address. |
| Select D1 database | Skip. It says **Create new**. |
| **Name your D1 Database** | The same name as your project. This database will hold your subscribers. |
| Database location hint | Skip |
| Enable read replication | Skip. Leave it unticked. |
| **ADMIN_LOGINS** | Your GitHub username, such as `octocat`, not your email address. Include any hyphens, and leave out the @. Capitals don't matter. The box hides what you type, like a password, so type it carefully. |
| Build command | Skip |
| Deploy command | Skip |
| Preview command | Skip |
| **Enable Preview builds** | ❌ Turn it off. Your editor has its own preview. |
| Protect with Cloudflare Access | Skip. Leave it off. |
| Advanced settings | Skip. You don't need to open it. |

Press **Deploy**. Cloudflare makes your own copy of the starter site in your GitHub account, then shows a page of technical messages while it builds. You can ignore them. After a minute or two, a green tick appears beside **Build**.

To find your site, choose **Overview** at the top of that page, reload the page, then press **Visit** at the top right. Your site opens with two starter posts, at an address such as `https://field-notes.yourname.workers.dev`. Keep that address: you need it in the next step.

> [!TIP]
> Cloudflare may have named the middle part of that address after your email address. To change it before you share the address, go to **Workers & Pages** and choose **Change** next to **Your subdomain**.

> [!TIP]
> Already deployed with a public repository? On GitHub, open it and go to **Settings** → **General** → **Danger Zone** → **Change visibility**, and make it private. Your site keeps working.

> [!NOTE]
> **If you connect the repository yourself** instead of using the button (Cloudflare → **Workers & Pages** → **Create** → **Continue with GitHub**):
> - Create the database first: **Storage & Databases** → **D1** → **Create**, named as in your `wrangler.jsonc`. The first deploy stops if it doesn't exist.
> - Cloudflare lists only repositories its GitHub app can see. For a new private repository, first open GitHub → **Settings** → **Applications** → **Cloudflare Workers and Pages** → **Configure**, and add it.
> - Set the **Deploy command** to `pnpm run deploy`, not the `npx wrangler deploy` Cloudflare fills in: yours also sets up the database and wakes the newsletter after each deploy.
> - Turn **Enable Preview builds** off.
> - After the first deploy, add `ADMIN_LOGINS`: your Worker's **Settings** → **Variables and secrets** → **Add**, with **Secret** ticked. A plain variable is removed by your site's next deploy.

### Step 2: Connect GitHub

Your editor saves your writing to your site's repository on GitHub. For that, your site makes its own small GitHub App, which can change this one repository and nothing else.

1. Sign in to [GitHub](https://github.com/login) in the same browser.
2. Open your site's address followed by `/admin`, such as `https://field-notes.yourname.workers.dev/admin`, and press **Connect GitHub**.
3. Press **Create the app**. GitHub may first ask you to confirm it's you. It then shows one name, already filled in: press **Create GitHub App for** your username. If it says the name is taken, change it and press the button again. If you see a long empty form instead, you weren't signed in: go back and press **Create the app** again.
4. Your site says **Your GitHub App is ready**. Press **Install on GitHub**, then **Install** on the app's page.
5. Choose **Only select repositories**, open **Select repositories**, pick your site's repository (it has your project's name), and press **Install**.
6. GitHub brings you back to your editor. If it doesn't, open your site's `/admin` again.
7. Press **Sign In with GitHub**. The first time, GitHub opens a page that says your app wants access to your account. It's the app you just made, so press **Authorize**. You land on your **Posts**, with the two starter posts.

Only your GitHub account can install this app.

### Step 3: Your settings

**Save** keeps each change, and **Publish Changes**, at the top of the editor, puts everything you've saved live together. Try both now:

1. In your editor, open **Contents** → **Site settings** → **Site**. Fill in these, from top to bottom, and leave the rest for later:
    - **Title**, and a **Tagline** if you like.
    - **Address**: leave `https://example.com` there, and your editor puts in your site's own address when you save. You can change it to your own domain later, in step 5.
    - **Time zone**: where you are, so publish times mean what you expect.
    - **Postal address**: only for the newsletter. The law in many countries asks for one in every email, so the site sends no email until it's filled in. A PO box works.
    - **Contact email**: where readers and the site can reach you. It appears on your privacy page.
2. Press **Save**, at the top right.
3. Open **Authors** and choose **Your name**. Put in your real name and a short bio, and press **Save**.
4. Press **Publish Changes** once. The line at the top of the editor tells you when your changes are live, usually within 2 minutes.

Your site is live, and you can write.

### Step 4: Keep unpublished changes private

Do this before you schedule a post. Until you do, a scheduled post going live takes everything you've saved with it, and so does an update to your site. One setting in Cloudflare stops that, by building your site from a branch named `live`, which only **Publish Changes** moves:

1. In Cloudflare, open **Workers & Pages**, choose your site, then **Settings**, and **Builds** in the list on the right.
2. Change **Production branch** from `main` to `live`, and press **Save** in the bar that appears at the bottom. If `live` isn't in the list, reload the page.
3. In your editor, open **Get started** and press **Check publishing**. This publishes what you've saved so far, and your site rebuilds from `live` in about 2 minutes. You don't have to wait there: the step is marked as done the next time you open Get started.

Did you leave **Enable Preview builds** on in step 1? In the same **Builds** settings, select **Previews Base** and turn off **Builds for Preview branches**.

**Get started**, in the editor's menu, lists what's left.

## Add your domain and newsletter

### Step 5: Your domain

Your site can use a whole domain, such as `yourname.com`, or a name in front of one you already own, such as `notes.yourname.com`. A name in front leaves whatever is on the main domain alone. The steps are the same: wherever you see `yourdomain.com` below, use the address you chose.

1. Buy a domain from any registrar if you don't have one.
2. If the domain isn't in your Cloudflare account yet, add it there: **Domains** → **Onboard a domain**. Enter the main domain, such as `yourname.com`, and follow the steps to change its nameservers at your registrar. Cloudflare emails you when the domain is active; it can take a few hours.
3. In **Workers & Pages**, open your Worker, then **Domains**. Under **Custom domains and routes**, add a **Custom Domain**: type the address you chose and press **Add Custom Domain**. If there's no **Domains** at the top, look in **Settings** → **Domains & Routes**.
4. Let your editor's sign-in work there too. In GitHub, open your profile picture → **Settings** → **Developer settings** → **GitHub Apps**, and choose **Edit** next to your site's app. Scroll to **Identifying and authorizing users** and add a second address, `https://yourdomain.com/oauth/callback`, in the box GitHub calls **Redirect URI** or **Callback URL**. Keep the first one, and leave wildcard matching off. Press **Save changes** at the end of that section, just above **Display information**.
5. In the editor, change **Site settings** → **Site** → **Address** to `https://yourdomain.com`. Press **Save**, then **Publish Changes**.

From now on, sign in at `https://yourdomain.com/admin`.

> [!TIP]
> **If Cloudflare says the address already has a DNS record,** something else used it before, often the registrar's "parked" page. Open your domain in Cloudflare, then **DNS** → **Records**, and delete the **A**, **AAAA** or **CNAME** record with exactly that name. Do this only if you no longer need what it pointed to, and leave **MX** and **TXT** records alone: your email may depend on them. Then try again.

> [!TIP]
> **Using a whole domain?** `www.yourdomain.com` is a separate address. To make it open your site too, add it as another Custom Domain in the same place.

### Step 6: Email

These steps use Resend, which is free for up to 1,000 subscribers and 100 other emails a day. For Kit, see [Using Kit instead](#using-kit-instead) below.

> [!IMPORTANT]
> Resend accepts contacts past 1,000 on its free plan, but then refuses every newsletter until you're back under the limit. When someone unsubscribes, your site deletes their contact at Resend so they stop counting. If your list is heading past 1,000, move to Kit or a paid Resend plan first. **Subscribers** warns you at 90%, and before an import that could take the list past 1,000.

1. Create a Resend account.
2. In the editor, open **Get started**, and under **Email provider** press **Connect Resend**. Resend asks you to sign in and approve. Its page names your site's address and marks it "unverified", because Resend can't yet verify small sites: approve only if the address is your own. Resend then sends you back, and your site sets Resend up: a list for your subscribers, the webhook that tells your site when someone unsubscribes through their mail app, and your domain. There's nothing to copy. You can also create an API key with full access in Resend and paste it instead.
3. Get started then shows the DNS records your domain needs. When your DNS provider supports it, a button such as **Add the records at Cloudflare** adds them with one approval there; then come back and press **Check again**. Otherwise, add them by hand: in Cloudflare, open your domain, then **DNS** → **Records**, and add each record with **Add record**: copy its Type, Name and Value, put an MX record's priority in its own box, set **Proxy status** to **DNS only**, and leave **TTL** on **Auto**. Resend's **Domains** page may also offer **Sign in to Cloudflare**, which adds Resend's records for you. Resend checks them within a few minutes; press **Check again** in Get started to see. Leave Resend's **Enable receiving** off: it would send all mail for your domain to Resend instead of your inbox.
4. In **Get started**, press **Turn on the newsletter**. It says first what it will set: emails from `newsletter@` your domain, signed with your site's title; tests to your contact address; and **Started at** now, so your old posts are never emailed, even if you turned the newsletter on before. Otherwise it fills in only what's empty, and saves the change, which goes live when you press **Publish Changes** at the top of the editor, like any save. To choose these yourself instead, fill in **Site settings** → **Newsletter**:
    - **Newsletter on**: on.
    - **Email provider**: Resend.
    - **From name**, and a **From address** on your domain, such as `hello@yourdomain.com`. It needs no mailbox.
    - **Reply-to address**: where replies should go, such as your usual inbox.
    - **Test address**: where test emails go. It never appears on the site.
    - **Started at**: now. Posts dated earlier are never emailed, so turning email on doesn't send your old posts.
5. Save.
6. Once the newsletter is on, press **Send me a test** in **Get started**. Resend sends one short email to your Test address, or your contact address, so you can see it arrive.

Your subscribe page and form are now live, and new posts with **Send as email** on go out by email.

When readers unsubscribe through the link in an email, they see Resend's page. You can give it your site's name and colours in Resend under **Settings** → **Unsubscribe page**.

#### Using Kit instead

Kit is free for up to 10,000 subscribers and sends its own confirmation emails. Past 10,000, Kit stops sending until you move to a paid plan, and **Subscribers** warns you before an import that could take the list there.

Use a Kit account for this site only. Every issue goes to everyone subscribed in the account, and removing a reader unsubscribes them from the whole account.

1. In Kit, open **Settings** → **Developer** → **Add a new key**. In the editor's **Get started**, choose **Kit**, paste the key, and press **Connect**.
2. In Kit's settings, enter your postal address. Kit asks for the street, city, state, postcode and country separately; use the same address as in **Site settings** → **Site**. Kit adds it, with its own unsubscribe link, to every email.
3. Let Kit send from your domain, or your newsletter is likely to land in spam. In Kit's email settings, add your **From address** as a sender (Kit confirms it by email, so the address must receive mail), and verify your domain there. Add the DNS records Kit shows in Cloudflare by hand: for a subdomain such as `news.yourdomain.com`, Kit's **Set this up for me** puts them in the wrong place. Once Kit lists your From address as verified, your site sends from it.
4. In Kit, choose **Landing pages & forms** → **Create a form** → **Inline**, and pick any template. Keep **Send confirmation email** on. In the form's settings, set the address readers go to after confirming to your site's `/subscribe/confirmed/` page, such as `https://yourdomain.com/subscribe/confirmed/`; otherwise they land on Kit's own page. Copy the form's ID from its address in your browser: it's the number in `/forms/designers/<ID>/edit`.
5. In the editor, fill in **Site settings** → **Newsletter** as described above for Resend, but choose **Kit** as the **Email provider**, and put the form's ID in **Provider details** → **Kit** → **Form ID**. Save.
6. Once the site has rebuilt, subscribe yourself on your site's `/subscribe/` page, and confirm from the email Kit sends. Kit's subscriber list shows only confirmed readers at first, so a new sign-up seems missing until you change the status filter.
7. In Kit's subscriber list, open yourself and add a tag named `test`. Kit offers tags only once the account has a subscriber. To find the tag's ID, filter the list by that tag: it's the number after `tag_ids=` in the address. Put it in **Provider details** → **Kit** → **Test tag ID**, and save. With Kit, tests go to everyone with the test tag; the **Test address** is not used.

The site sets up Kit's webhook when you press **Connect**. Kit can't send one-off emails, so the site's alerts to you and the monthly backup reminder appear at the top of the editor instead of in your inbox. In Gmail, Kit's emails usually arrive in the **Promotions** tab; readers can drag one to **Primary** to keep them there.

After you switch to Kit, don't delete contacts in your old Resend account. The site counts each deletion as an unsubscribe and removes that reader from Kit too.

### Step 7: Bring your posts from Substack

If you're moving from Substack, follow [Moving from Substack](substack.md) now. Otherwise skip this step.

### Step 8: Try it

1. In the editor, choose **Posts** → **New Post**. Give it a title and a line of text.
2. Turn on **Send me a test**, and leave **Draft** on.
3. **Save**, then **Publish Changes**. Within a few minutes of the site rebuilding, a test email reaches your test address, or with Kit everyone with the test tag. If neither is filled in, nothing is sent and the build log says so.

Check that it looks right, then delete the test post. The two starter posts show everything a post can hold and how to make each part in the editor: delete them too, or turn on **Draft** in each to take it off your site and keep it in the editor for reference. Your site is ready.

## Scheduled posts

A post you schedule goes live when your site rebuilds itself at its time. Your site does that through its GitHub App, so scheduling needs no setup. Get started says how your site rebuilds; if GitHub ever refuses, **Subscribers** shows a notice.

## If something goes wrong

- **The editor shows Connect GitHub again, or can't sign you in:** check that your app is installed on your repository (GitHub → **Settings** → **Applications**), and that one of its Callback URLs (GitHub may call them Redirect URIs) starts with the address you're signing in at.
- **A change doesn't go live:** the build may have failed. In Cloudflare, open your Worker's **Deployments** and read the build log, which names the file and what to change. Your site stays as it was until a build works.
- **No email arrives:** open **Get started**, which shows what's still missing, and **Subscribers**, which lists anything that needs your attention. Check the **Postal address** and the **Started at** time too.

## If your site is in a folder of a larger repository

This is for developers who keep a site beside other work. Each save goes live by itself until you've done step 4. The branch there has the folder's name in it, such as `live-sites-blog`, and **Check publishing** makes it. **Get started** shows the name: use it wherever this guide says `live`.

## If your repository belongs to an organisation

Connect GitHub makes apps for personal accounts. For a repository that belongs to an organisation, make the app by hand instead of step 2:

1. In GitHub, open the organisation's **Settings** → **Developer settings** → **GitHub Apps** → **New GitHub App**.
2. Fill in the form:

    | Setting | Value |
    | --- | --- |
    | GitHub App name | Your site's name and `CMS`, such as `Field Notes CMS`. GitHub needs a name nobody else uses |
    | Homepage URL | Your site's address from step 1 |
    | Callback URL | Your site's address followed by `/oauth/callback` |
    | Expire user authorization tokens | On |
    | Request user authorization (OAuth) during installation | Off |
    | Enable Device Flow | Off |
    | Webhook → Active | Off |
    | Repository permissions | **Contents:** Read and write. **Pull requests:** Read and write. **Metadata:** Read-only. Leave everything else at No access |
    | Where can this GitHub App be installed? | Only on this account |

3. Press **Create GitHub App**, copy the **Client ID**, then press **Generate a new client secret** and copy it straight away: GitHub shows it only once.
4. Install the app: **Install App**, the organisation, **Only select repositories**, your site's repository, **Install**.
5. In Cloudflare, open **Workers & Pages**, your Worker, then **Settings** → **Variables and Secrets**, and add two values of type **Secret**: `GITHUB_CLIENT_ID` with the Client ID, and `GITHUB_CLIENT_SECRET` with the client secret. Save and deploy.
6. For scheduled posts, in the Worker's **Settings** → **Builds** → **Deploy Hooks**, create a hook for the branch your site is built from (`live` after step 4), and add its address as the secret `DEPLOY_HOOK_URL`. Keep it private: anyone with it can make your site rebuild.

Next: [Writing](writer.md) covers everything you do day to day.
