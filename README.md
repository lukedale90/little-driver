# Little Driver 🚆🚂

A 3D train driving game for small people, played from the driver's cab. It runs in a web browser on a phone, tablet or computer.

There are two trains to pick on the start screen:

- **Modern**: an electric train with one big lever, push-buttons and switches.
- **Steam**: a big black steam engine with a tender and two coaches. It has moving pistons and rods, a firebox to stoke, and a whistle.

The start screen also asks where to begin:

- **At the station**: the train is ready at the platform with its coaches on.
- **In the engine shed**: the engine is on its own inside the shed, and the coaches are waiting in the coach park. Hints at the top show the way to fetch them: out on to the turntable, round to the shed road, back down to the coaches and **Hook up**, then set the points for the main line.
- **Mission: London**: a separate world. Drive from Grantham to London King's Cross (see below).

Open the doors at stations so passengers can get on, and sound the horn or whistle whenever you like. Each station stop earns a star.

Between Puddle Lane and the river bridge there's an engine shed yard. Set the points to go in, leave the coaches behind, fill the steam engine's tender at the water tower, and turn the engine round on the turntable.

## The London mission

A trip along a double-track main line from Grantham to London King's Cross, based loosely on the real route. Flat out it takes about six and a half minutes; with stops and dawdling, seven or eight. Only our line (the southbound one) can be driven. Trains go by on the other line: long white expresses, little local trains and container trains.

On the way there are two overbridges, three tunnels, two river bridges, a tall viaduct over a valley, wind turbines, a cathedral and three level crossings. Stop at Peterborough halfway to pick people up.

Just after Peterborough something is on the line. It's one of three, picked at random:

1. A tractor is stuck on a level crossing.
2. Sheep have got out on to the line.
3. A tree has blown down across the line.

A short cut scene shows what's ahead. Back in the cab, a big red **STOP** button appears: it only appears here. Press it and a second cut scene shows the train stopping just in time. Then the farmer gets the tractor going, or the sheepdog rounds the sheep up, or the workers drag the tree clear, and the line is clear to carry on. If the button isn't pressed, the train just carries on and the trouble never happens.

After one last tunnel the line comes out into London: tall buildings, red buses, black cabs, and King's Cross station with its clock tower and glass roof. Stop at the platform and the mission is complete. The time is kept, along with the best time so far. **Drive it again** starts over at Grantham, and 🏠 goes back to the start screen to pick the loop instead. The line only goes one way: it can't be driven back from London.

To see a particular emergency, add `?scenario=tractor`, `?scenario=sheep` or `?scenario=tree` to the address.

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

## The engine shed yard

Just after Puddle Lane, a set of points leads off the main line into the yard. Points are shown as a button at the top left, under 🏠 and the stars, whenever there's a set ahead. It shows which way they're set (⬆️ straight on, ↗️ or ↖️ off to the side), and you tap it to change them. There's an arrow sign beside the track at each set too. You can't change points with a train standing on them. Points you run through from the other end switch over by themselves, so the train never comes off the rails. The two sets on the main line go back to **Main line** by themselves once the train has gone through, so you only visit the yard when you choose to.

There are two engine sheds, one either side of the shed road, both reached from the turntable. When you watch an engine inside a shed from outside, the shed's roof comes off so you can see in.

Off the main line the trains are limited to 25 km/h, and they stop with a bump at buffers, at the edge of the turntable if it isn't lined up, or against the coaches.

More buttons appear at the top when you've stopped in the right place:

| Button | When | What it does |
|---|---|---|
| 🔗 Unhook | Stopped anywhere in the yard with the coaches on | Leaves the coaches where they are. The engine (steam engine and tender, or the modern train's front car) can drive off on its own. |
| 🔗 Hook up | Stopped close to the coaches | Creeps up to the coaches and couples on. You can hook on at either end. |
| 💧 Water | Steam engine stopped with the tender beside the water tower | Lines the tender up and switches to a close-up of the tower. |
| 🔄 Turntable | Engine on its own, right on the turntable or waiting just beside it | Switches to a view from above the turntable. From beside it you can turn the empty turntable to line it up with your track. |

**At the water tower**: tap ↔️ (or the spout itself) to swing the spout over the tender, then hold 💪 (or the pump handle) to pump. The gauge on the left fills up, and a full tank earns a star. Water only goes in when the spout is over the tender. The water never runs out and doesn't change how the engine drives. The tank stays full while you're in the yard and is ready to fill again next time you come back from the main line. Tap ✅ when you're done.

**On the turntable**: hold ↺ or ↻ to spin it. Let go and it settles on the nearest track, with a green lamp showing which one it's lined up with. Turning the engine right round earns a star. Tap ✅ when you're done. The far end of the turntable is a dead end, so to get on, drive slowly onto it until it stops.

A whole yard visit goes like this:

1. Leaving Puddle Lane, set the points to **Engine sheds**.
2. Stop by the **COACH PARK** board and **Unhook**.
3. Drive on, set the points to **Turntable**, and stop at the water tower to fill up.
4. Drive onto the turntable and turn the engine round.
5. Drive back down the shed road. At the next points choose **Run round**, which takes you past the coaches.
6. Stop once you're past the points at the far end, set them back to **Coach park**, and reverse gently onto the coaches. **Hook up**.
7. Drive out onto the main line. The train now goes round the other way, and every station has a stop board for that direction too.

## Buttons along the top

- 🏠 (top left) goes back to the start screen to pick a different train, colour or starting place. Stars are kept. Picking a different train or starting place starts the journey again from there.
- 🎥 switches views. The steam train has three: the cab, outside, and a close-up of the wheels and rods (⚙️).
- 🌙 day and night.
- 🌧️ / ❄️ / 🌤️ cycles the weather: sunshine, rain and snow. In the snow everything turns white and the lake freezes.

In the outside view, drag to fly the camera around the train, and pinch with two fingers (or use the mouse wheel) to zoom in and out. Big buttons along the bottom drive the train:

- Bottom left: the power slider, with green for go at the top and red for the brake at the bottom. Drag it, or tap where you want it. ▲ and ▼ beside it move it up and down one step at a time. It moves the same lever as in the cab (the regulator and brake on the steam train), so whichever you use, the other follows.
- The round arrow button next to the slider swaps between forwards (green arrow up) and backwards (orange arrow down), like the arrow knob in the cab.
- Bottom right: 🚪 opens and closes the doors (it has a yellow ring while they're open), 📢 plays a station announcement, 🔔 rings the bell, and the big yellow button is the horn or whistle.

When a hint at the top asks for the doors, the arrow, the lever or brake, or the horn or whistle, that button or the slider pulses.

A glowing ring shows which control to try next (open the doors, sound the whistle at the 📯 signs, add coal, turn the lights on at night, and so on). Nothing can go wrong: the train never crashes, and if you miss a station you can go backwards or carry on round.

On a laptop you can also use the keyboard:

| Key | Does |
|---|---|
| ↑ / ↓ | Lever (steam: brake off, then more steam; and the reverse) |
| ← / → | Look around. Q looks straight ahead again. |
| E | The emergency STOP button (on the London mission) |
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
- All the sounds are made with the Web Audio API: horn, whistle, chuffs, rail clickety-clack, door chimes, level crossing bells. There are no sound files either. The level crossing bell is quiet from far away, loudest right at the crossing, and drops in pitch as you go past (the Doppler effect).
- The railway is a small network of paths (the main loop, the yard roads and the turntable bridge) joined by points. A train's position is just "metres along" a chain of those paths, which keeps the physics simple and means it can't derail. When the coaches are unhooked they keep their own chain.
- The steam engine's rods are driven by real crank geometry from how far the wheels have turned, so the pistons, connecting rods and valve gear move just like the real thing.

| File | What's in it |
|---|---|
| `src/main.js` | Game loop, input, doors and stations logic, steam pressure, hints, yard buttons and close-ups |
| `src/cab.js` | The modern cab interior and its controls |
| `src/steamCab.js` | The steam cab: backhead, firebox, shovel, regulator, brake, cords |
| `src/look.js` | Limited look-around and leaning out of the window |
| `src/train.js` | Shared train physics, coupling and unhooking, and the modern train's outside |
| `src/steam.js` | The steam engine, tender and coaches, rods and valve gear, smoke and steam |
| `src/particles.js` | Smoke, steam and spark puffs |
| `src/world.js` | Terrain, track, tunnel, bridge, trees, houses, animals |
| `src/stations.js` | Platforms and passengers |
| `src/crossing.js` | The level crossing, its barriers and the cars |
| `src/env.js` | Sky, day/night, rain and snow |
| `src/audio.js` | Sounds |
| `src/track.js` | The track curves and helpers for placing things along them |
| `src/network.js` | Points, the turntable, and moving along the network |
| `src/yard.js` | The engine shed yard: its tracks, sheds, water tower, turntable and points signs |
| `src/mission.js` | The London mission's world: the route, ground, bridges, tunnels, viaduct, stations, towns and trees |
| `src/missionplay.js` | Runs the mission: the emergency, the cut scenes, the time and the finish |
| `src/scenario.js` | The three emergencies: the tractor, the sheep and the tree |
| `src/london.js` | London: King's Cross, the streets, buildings and landmarks |
| `src/aitrains.js` | The trains on the other line |
| `src/vehicles.js` | Cars, red buses, black cabs and tractors, and the traffic that drives them |
