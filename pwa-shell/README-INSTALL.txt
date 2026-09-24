XTRACT UPLOAD — MAKE IT AN INSTALLABLE PHONE APP
=================================================
Why this folder exists: Google Apps Script pages cannot be installed from
Chrome directly (Google serves them inside its own wrapper). This tiny
4-file site shows your GAS app full-screen inside itself — and THIS site
Chrome happily installs, exactly like STOCK Mining.

ONE-TIME SETUP (you, at the office)
-----------------------------------
1. config.js must hold your app's link (the one ending in /exec).
   The copy on Tony's PC already does; the copy in git holds a placeholder.
2. Go to https://dash.cloudflare.com -> Workers & Pages -> Create ->
   Pages -> "Upload assets". Name it e.g. xtract-vksg, then drag this
   whole pwa-shell folder in and press Deploy.
   (Cloudflare Pages: free, no build step, unlimited re-uploads. Netlify's
   free plan caps manual deploys at 20 a month - that is why not Netlify.)
3. You get a link like https://xtract-vksg.pages.dev
   Re-uploading the folder later keeps the same link.
   NOTE: that page is PUBLIC - it carries the /exec link. The app itself
   still needs its Google access and the crew PIN.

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
