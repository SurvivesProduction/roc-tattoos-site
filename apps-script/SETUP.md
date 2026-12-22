# Roc Tattoos booking backend — setup (about 2 minutes)

Do this signed in to the Google account that should own the request list (Noah's or the shop's).

1. Go to **sheets.new**. Name the sheet **Roc Tattoos — Booking Requests**.
2. **Extensions › Apps Script.** Delete what's in `Code.gs` and paste in this repo's `apps-script/Code.gs`.
3. **Project Settings** (gear) › tick **Show "appsscript.json" manifest file in editor**. Back in the editor, open `appsscript.json`, replace it with this repo's `apps-script/appsscript.json`, and save.
4. **Deploy › New deployment** › type **Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Click **Deploy**, then **Authorize access** and allow it (Google shows "unverified app" for your own script: Advanced › Go to project).
5. Copy the **Web app URL** (ends in `/exec`) and send it to Claude. Claude puts it in `config.js`, tests it, and pushes.
6. Share the Sheet with J-Rock (Share › his email › Viewer or Editor) so he sees the running list.

Check it works: open the `/exec` URL in a browser. It should say `Roc Tattoos form endpoint OK`.

## Notes
- Every request: one row in the **Requests** tab, photos in Drive folder **Roc Tattoos — Reference photos**, one email to the address stored in the **NOTIFY_TO** Script Property (the only address it ever emails; it is not in the code because the repo is public). Set it before deploying: **Project Settings (gear) > Script properties > Add script property**, name `NOTIFY_TO`, value = the notification address. If it is unset, requests are still saved but no email is sent and the row notes "Email not sent".
- Sending quota: MailApp allows about 100 emails a day on a free Google account (1,500 on Workspace). The script also caps itself at 30 emails an hour (`MAX_EMAILS_PER_HOUR`); requests past that, or any email that fails, are still saved and the row gets an "Email not sent" note.
- Updating the code later: paste the new `Code.gs`, then **Deploy › Manage deployments › (pencil) › Version: New version › Deploy**. The `/exec` URL stays the same.
- Changing the code later: paste the new `Code.gs`, then **Deploy › Manage deployments › edit (pencil) › Version: New version › Deploy**. The `/exec` URL stays the same.
- Hotmail may put the first one or two emails in Junk. Mark them "Not junk" once.

## clasp alternative (from Claude Code on the Mac)
```
npm i -g @google/clasp && clasp login
clasp create --type sheets --title "Roc Tattoos — Booking Requests" --rootDir apps-script
clasp push -f && clasp deploy -d "v1"
```
Then open the script once in the browser (`clasp open`), run any function to authorize, and set the web-app deployment to Execute as Me / Anyone (Deploy › Manage deployments). Copy the `/exec` URL.

## Daily caps (SEC-174)
- At most 60 accepted requests per New York calendar day (`MAX_REQUESTS_PER_DAY`). The 61st gets `{ok:false,error:"busy"}`; the site then shows its "call or text (860) 942-7925" message. Nothing is stored for a refused request.
- At most 150 MB of photos saved to Drive per day (`MAX_PHOTO_BYTES_PER_DAY`). Past that, requests are still logged and emailed, without photos, and the email says to ask the customer to text them.
- Counters live in script properties (`cap:YYYYMMDD`, old days are deleted) and are only touched inside the script lock. Honeypot, too-fast, invalid and duplicate requests are not counted.
- After merging, the change only takes effect once the script is redeployed (new version of the web app). Noah does the deploy.
