# Deploy RESILIO (no coding needed)

You need 3 free accounts: **GitHub**, **Neon** (database), **Resend** (emails), plus **Render** (hosting).
Everything runs as ONE web address (website + backend together).

## 1. Database (Neon), 5 min
1. neon.tech > sign up > create a project (any name, pick the region nearest you).
2. On the dashboard click **Connect**, copy the connection string (starts with `postgresql://`).
   Keep it, you paste it into Render in step 4. Do NOT run any SQL: RESILIO creates its tables and demo data on first start.

## 2. Emails (Resend), 5 min
1. resend.com > sign up > **API Keys** > Create (full access) > copy the key (`re_...`).
2. IMPORTANT limit of free Resend without your own domain: it can only send **to the email you signed up with**.
   - For a demo/judging: sign up with the email you will use to log in as a citizen. That works.
   - To email ANY citizen: in Resend > Domains, add and verify a domain you own, then in Render set
     `EMAIL_FROM` to e.g. `RESILIO Alerts <alerts@yourdomain.com>`.

## 3. Put the code on GitHub, 5 min
Create a new GitHub repo, upload everything in this folder (drag and drop the files on the "uploading an existing file" page).

## 4. Hosting (Render), 10 min
1. render.com > New > **Blueprint** > connect your GitHub repo. Render reads `render.yaml`.
2. It asks for 4 values:
   - `DATABASE_URL` = the Neon string from step 1
   - `RESEND_API_KEY` = key from step 2
   - `ADMIN_PASSWORD` = a password you choose (8+ characters)
   - `ADMIN_ACCESS_CODE` = a 6-digit number you choose
3. Click Apply. First build takes ~5-10 minutes. When it says Live, open the `https://....onrender.com` link.

## How people sign in
- **Citizens:** type email > receive a 6-digit code by email > enter it.
- **Admins (give these to everyone who needs command-centre access):**
  - Badge ID: `ADM-1001` (or `ADM-1002`)
  - Password: your `ADMIN_PASSWORD`
  - Access code: your `ADMIN_ACCESS_CODE`
  Five wrong tries locks that badge for 15 minutes.
  Change them any time: Render > your service > Environment > edit > save (it restarts).

## Good to know
- Free Render sleeps after 15 min of no visits; the first visit then takes ~30-50 seconds. Before a demo, open the site once to wake it. (A free monitor like UptimeRobot pinging `/health` every 5 min keeps it awake.)
- Everyone sharing one admin login means the audit log can't tell admins apart. Fine for a demo; for real use, give each person their own badge.
- If sign-in emails fail: Render > Logs. A "403" from Resend almost always means you are emailing an address other than your Resend account email (see step 2).

## Camera / incident reports
- Signed-in citizens tap **Report Incident**, take a photo, allow location, pick a category and submit. The GPS coordinates, accuracy and time are stamped visibly on the bottom of the photo itself.
- Admins see everything under the **Citizen Reports** tab, with the photo, the map location, and Verify / Reject / Resolve buttons.
- Photos are stored in your Neon database (max 8 MB each), so they survive restarts. Neon's free plan has 0.5 GB, roughly 150+ phone photos.
- The camera needs https, which Render provides automatically.
