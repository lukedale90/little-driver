# Little Driver 🚆🚂

A 3D train driving game for small people, played from the driver's cab. It runs in a web browser on a phone, tablet or computer.

There are two trains to pick on the start screen:

- **Modern**: an electric train with one big lever, push-buttons and switches.
- **Steam**: a big black steam engine with a tender and two coaches. It has moving pistons and rods, a firebox to stoke, and a whistle.

Open the doors at stations so passengers can get on, and sound the horn or whistle whenever you like. Each station stop earns a star.

## Running it

```bash
npm install
npm run dev
```

Vite prints a `Network:` address such as `http://192.168.x.x:5173`. Open that on a phone or tablet on the same Wi-Fi. Hold the device sideways.

## In the modern cab

| Control | What it does |
|---|---|
| Red lever | Push it up for **GO**, pull it down for **STOP**. You can drag it, or tap above or below the knob. |
| Arrow knob | Forwards or backwards. |
| 🚪 green button | Opens and closes the doors. They only open at a station when the train has stopped. |
| 🔔 blue button | Rings the bell. |
| 📢 orange button | Plays a station announcement (uses the device's speech voice). |
| 📯 yellow button | The horn. Animals and people waiting on the platform jump when they hear it! |
| Switches | 🔦 headlights, wipers, 💡 cab light. |

## In the steam cab

| Control | What it does |
|---|---|
| Green lever (**GO**) | The regulator. Pull it across to let steam into the cylinders. |
| Red lever (**STOP**) | The brake. |
| Firebox door | Tap the round door in the middle to open or close it and see the fire. |
| Shovel | With the firebox door open, tap the shovel to throw coal on the fire. |
| Pressure gauge | The left dial. When it drops into the red, the engine gets weak and a hint asks for more coal. Too much coal makes the safety valves blow off with a roar. |
| Ring cord (right) | The whistle. Hold it for a long blast. |
| Red ball cord (left) | Rings the bell on top of the boiler. |
| Left desk | 🔦 headlight and 💡 cab lamp switches. |
| Right desk | 🚪 doors and 📢 announcement. The guard blows their whistle and calls "All aboard!" when the doors close. |
| Arrow dial | Forwards or backwards. Watch the valve gear move when you change it. |

### Looking around

In either cab, drag on the window to look around. You can't turn far enough to get lost. In the steam engine, looking all the way left or right makes the driver lean out of the window to watch the wheels and rods. When you're looking away, a 👀 button appears at the top. Tap it, or double-tap the screen, to look straight ahead again.

## Buttons along the top

- 🏠 (top left) goes back to the start screen to pick a different train or colour. Stars are kept. Picking a different train starts it at the first station.
- 🎥 switches views. The steam train has three: the cab, outside, and a close-up of the wheels and rods (⚙️).
- 🌙 day and night.
- 🌧️ / ❄️ / 🌤️ cycles the weather: sunshine, rain and snow. In the snow everything turns white and the lake freezes.

In the outside view, drag to fly the camera around the train, and pinch with two fingers (or use the mouse wheel) to zoom in and out. Big buttons along the bottom drive the train: ▲ and ▼ to go faster and slower, 🔔 to ring the bell, and the big yellow button for the horn or whistle.

A glowing ring shows which control to try next (open the doors, sound the whistle at the 📯 signs, add coal, turn the lights on at night, and so on). Nothing can go wrong: the train never crashes, and if you miss a station you can go backwards or carry on round.

On a laptop you can also use the keyboard:

| Key | Does |
|---|---|
| ↑ / ↓ | Lever (steam: brake off, then more steam; and the reverse) |
| ← / → | Look around. Q looks straight ahead again. |
| Space | Horn or whistle |
| D / B / A | Doors, bell, announcement |
| H / J / L | Headlights, wipers, cab light |
| R | Forwards or backwards |
| F / C | Steam: firebox door, shovel coal |
| V / N / K | View, night, weather |

## Making it yours

Edit `src/config.js`:

- `driverName`: your child's name. It's used in the announcements ("This is Driver Sam speaking") and on the side of the trains.
- `stations`: rename the stations, e.g. after your street, nursery or Grandma's town.
- `trainColours`: the colours on the start screen. On the steam train they colour the stripes.
- `topSpeedKmh` and `steamTopSpeedKmh`: how fast each train can go.

## Putting it on the home screen

The game is published to GitHub Pages at **https://lukedale90.github.io/little-driver/**. Every push to `main` rebuilds it and puts it live, using `.github/workflows/deploy.yml`. A device that has it saved picks up the new version the next time the game is opened, or the time after.

Open it on the tablet and choose **Add to Home Screen** (Safari: Share button; Android Chrome: menu → **Install app**). It then opens full screen, with no browser bars, and works offline.

To host it somewhere else, run `npm run build` and upload the `dist` folder to any static host. The paths are relative, so any sub-folder works.

## How it's built

- [Three.js](https://threejs.org) for the 3D. Everything is made from simple shapes in code, so there are no model files.
- All the sounds are made with the Web Audio API: horn, whistle, chuffs, rail clickety-clack, door chimes, level crossing bells. There are no sound files either.
- The train runs along a single looping curve. Its position is just "metres along the track", which keeps the physics simple and means it can't derail.
- The steam engine's rods are driven by real crank geometry from how far the wheels have turned, so the pistons, connecting rods and valve gear move just like the real thing.

| File | What's in it |
|---|---|
| `src/main.js` | Game loop, input, doors and stations logic, steam pressure, hints |
| `src/cab.js` | The modern cab interior and its controls |
| `src/steamCab.js` | The steam cab: backhead, firebox, shovel, regulator, brake, cords |
| `src/look.js` | Limited look-around and leaning out of the window |
| `src/train.js` | Shared train physics, and the modern train's outside |
| `src/steam.js` | The steam engine, tender and coaches, rods and valve gear, smoke and steam |
| `src/particles.js` | Smoke, steam and spark puffs |
| `src/world.js` | Terrain, track, tunnel, bridge, trees, houses, animals |
| `src/stations.js` | Platforms and passengers |
| `src/crossing.js` | The level crossing, its barriers and the cars |
| `src/env.js` | Sky, day/night, rain and snow |
| `src/audio.js` | Sounds |
| `src/track.js` | The track curve and helpers for placing things along it |
