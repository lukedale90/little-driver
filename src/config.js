// Things you might want to personalise. Change these and reload.
export const CONFIG = {
  title: 'Little Driver',

  // Put your driver's name here, e.g. 'Sam'. It's used in the announcements
  // ("This is Driver Sam speaking") and on the side of the train.
  driverName: '',

  // Station names, in the order the train reaches them.
  stations: ['Teddy Town', 'Puddle Lane', 'Daisy Hill'],

  // Train colours offered on the start screen.
  trainColours: [
    { name: 'Red', hex: 0xe63946 },
    { name: 'Blue', hex: 0x1e6fd9 },
    { name: 'Green', hex: 0x2a9d4b },
    { name: 'Yellow', hex: 0xf2b705 },
    { name: 'Purple', hex: 0x8e44ad },
  ],

  // Top speed in km/h. Real trains are slow to speed up; this one is a bit quicker.
  topSpeedKmh: 100,
  // The steam engine is a little slower.
  steamTopSpeedKmh: 90,
};
