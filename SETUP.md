# Setting up automatic saving

One person does this once, and a computer is easiest. Everyone else only needs the website and the passcode.
This is its own Google project. It doesn't touch any other project you have.

## 1. Make the project
1. Go to https://script.google.com and choose **New project**. Name it **Family Checklist**.
2. Delete what is there, paste in all of [`google-app/Code.gs`](google-app/Code.gs), and save.

## 2. Choose the passcode
1. Open **Project Settings** (the cog on the left). Under **Script properties**, add a property named `PASSCODE`.
2. Its value is the family passcode, at least 8 characters. Never put it in this repository, because anyone can read it.

## 3. Make the Google Sheet
1. Go back to the editor, choose `setup` in the menu at the top, and press **Run**.
2. Allow access when Google asks. Google may warn that the app is not verified. It is your own script, so choose **Advanced**, then continue.
3. A sheet named **Family Checklist** appears in your Google Drive. Don't share it, because it needs no passcode.

## 4. Get the link
1. Choose **Deploy > New deployment > Web app**.
2. Set **Execute as** to **Me** and **Who has access** to **Anyone**. Deploy.
3. Copy the link ending in `/exec` into `google-app/web-app-url.txt`, then run `node solo/build.js`.

## Later
- **New code:** paste it in, save, then **Deploy > Manage deployments > Edit > New version**. This keeps the same link.
- **Change the passcode:** edit `PASSCODE` under **Script properties**. Every phone asks for the new one.
- **Undo a serious mistake:** in the Google Sheet, use **File > Version history**. Phones that already have the mistake can send it back, so ask for help first.
