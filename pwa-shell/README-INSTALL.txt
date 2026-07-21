XTRACT UPLOAD — MAKE IT AN INSTALLABLE PHONE APP
=================================================
Why this folder exists: Google Apps Script pages cannot be installed from
Chrome directly (Google serves them inside its own wrapper). This tiny
4-file site shows your GAS app full-screen inside itself — and THIS site
Chrome happily installs, exactly like STOCK Mining.

ONE-TIME SETUP (you, at the office)
-----------------------------------
1. Open config.js in Notepad. Replace PASTE-YOUR-EXEC-URL-HERE with your
   app's link (the one ending in /exec). Save.
2. Go to https://app.netlify.com  ->  "Add new site"  ->  "Deploy manually"
   and drag this whole pwa-shell folder onto the page.
3. Netlify gives you a link like https://something.netlify.app
   (You can rename it: Site settings -> Change site name -> e.g. xtract-vksg)

ON EACH CREW PHONE (once)
-------------------------
1. Open the netlify.app link in Chrome.
2. Chrome shows "Add Xtract to Home screen" — tap Install.
   (If no prompt: Chrome menu ⋮ -> "Add to Home screen" -> Install.)
3. An Xtract icon appears like a real app — full screen, no address bar.

NOTES
-----
- The app inside still needs internet to send to the office sheet.
- If you later re-deploy the GAS app at the SAME /exec URL, nothing here
  needs to change. New URL = edit config.js and drag the folder to
  Netlify again.
