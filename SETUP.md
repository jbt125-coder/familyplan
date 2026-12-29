# Setting up the Family Checklist

**Want to try it alone first?** On [`index.html`](index.html), click **Download raw file**, then open the downloaded file on a computer.
It needs no Google setup, saves only in that browser, and can send your list to family as a link. What you enter there does not carry over to the family version.

For the family version, one person does this once, on a computer. It takes a free Google account and about 10 steps.
Everyone else only needs the link and the password.

## 1. Create the Google Sheet
1. Go to https://sheets.new and name the sheet **Family Checklist**.
2. In its menu, choose **Extensions > Apps Script**. A code page opens in a new tab.

## 2. Paste in the two files
1. Open [`google-app/Code.gs`](google-app/Code.gs) here on GitHub and click the **Copy raw file** button (two small squares, top right of the code).
2. On the Apps Script page, open **Code.gs**, delete everything in it, and paste.
3. Next to **Files**, click **+**, choose **HTML**, and name it exactly `Index` (capital I, without ".html").
4. Copy [`google-app/Index.html`](google-app/Index.html) the same way, delete what's in the new file, and paste.
5. Click the **Save** icon.

## 3. Choose the password
1. Return to the Google Sheet tab and **reload the page**. After a few seconds a **Family Checklist** menu appears.
2. Choose **Family Checklist > Set up the checklist**.
3. Google asks for permission. Choose your account. You will probably see "Google hasn't verified this app". That is expected, because this is your own private copy. Click **Advanced**, then **Go to (project name)**, then allow it. It asks only for access to this one sheet.
4. If nothing happens afterward, choose **Set up the checklist** again. Type a family password of at least 8 characters.

## 4. Get the link
1. On the Apps Script page, choose **Deploy > New deployment**.
2. Click the gear and choose **Web app**.
3. Set **Execute as** to **Me** and **Who has access** to **Anyone** (not "Anyone with Google account").
4. Click **Deploy** and copy the **Web app URL**, which ends in `/exec`. That is the family's link.
5. Open it, sign in, and add the date of death under **More**.

## 5. Share it
Send the link to the family. Send the password separately, for example by phone call.
**Don't share the Google Sheet itself**, because it needs no password once shared.

## If something goes wrong
- **"Unable to open the file" from Google:** this can happen when a browser is signed in to several Google accounts. Open the link in a private window.
- **Family is asked to sign in to Google:** in **Deploy > Manage deployments**, check that access is **Anyone**.
- **Someone shouldn't have access anymore:** choose **Family Checklist > Change the password** in the Sheet. This signs everyone out.
- **Updating the app later:** paste in the new code, save, then **Deploy > Manage deployments > pencil > Version: New version > Deploy**. This keeps the same link and all your data. "New deployment" would create a different link.
- **Undoing a serious mistake:** in the Sheet, use **File > Version history**.
