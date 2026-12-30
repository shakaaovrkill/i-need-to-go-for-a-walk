# I Need To Go For A Walk

A free, open source browser game: walk real streets (Mapillary photos) with a
character, with NPCs around you.

**Status:** playable prototype. A placeholder character walks a street, NPCs
wander the pavements, and quality adjusts itself to your computer.

**Try it with no token:** press **Try the demo street**. It is a made-up street
drawn by the game, so it also tells you how fast the game runs on your laptop.

**Controls:** hold **W** / **S** (or the on-screen buttons) to walk forward or
back. Drag to look around. If the character's feet look too high or low, change
**Camera height** (cars are about 2 to 2.5 m, walking photos about 1.6 m).

## Run it
There is nothing to install or build.

**Online (easiest):** on GitHub open Settings > Pages > "Deploy from a branch",
choose `main` and `/ (root)`, save, then open the link GitHub shows.

**On your laptop:** run `python -m http.server 8000` in this folder and open
http://localhost:8000 (double-clicking index.html will not work).

## Get a free token
1. Sign up at https://www.mapillary.com
2. Open https://www.mapillary.com/dashboard/developers and register an application.
3. Copy the **Client Token** and paste it into the game. Never paste a client
   secret, and never commit any token.

## Check coverage for your area
1. Open https://www.mapillary.com/app and search for your town.
2. Green lines and dots are photos. Zoom in until you can click a dot.
3. Prefer 360 photos (there is a panorama filter). Check that the dots are close
   together and go along the streets you want.
4. Put the latitude, longitude of a dot (or its photo ID, the `pKey` value in the
   address bar) into the game.

Imagery is from Mapillary contributors (CC BY-SA). Keep the on-screen credit.
