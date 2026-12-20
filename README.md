# Bricks World

A 3D browser game: build brick buildings from a picture-only instruction booklet, then walk around inside them and through your city.

- **Sets:** Castle gatehouse (173 bricks), Small castle (745), Kız Kulesi (318), Galata Kulesi (382), Belém Tower (555), Kinderdijk windmill (301, with turning sails), the Leaning Tower of Pisa (402, built straight, leaning in the city), a Fishing boat (54) that you build and then sail to the sea towers, and a Little car (42) that you build and then drive through the city. More plots are reserved.
- **How it plays:** look at the booklet page, find the brick in the box, put it in place. The box holds exactly the bricks the set needs.
- **City:** every finished building stands on its plot, and walk mode lets you stroll between them.

Photo mode (the camera button, or P) hides the interface, lets you move the camera freely and saves a picture in a tall, square or wide frame.

## Run it

No build step. Open `index.html` in a browser, or serve the folder with any static server.

With GitHub Pages (Settings → Pages → branch `main`, folder `/ (root)`), the game is served at
`https://burakkrttr.github.io/bricks-world/`.

## Tech

Plain HTML, CSS and JavaScript with three.js r128 (in `vendor/`). Progress is saved in the browser's local storage.
