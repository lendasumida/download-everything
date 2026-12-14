// Regenerate the packaged Win32 icon from the same vector used by Firefox.
const { Resvg } = require("../.tools/node_modules/@resvg/resvg-js");
const fs = require("node:fs");
const source = fs.readFileSync("assets/icon.svg");
const images = [16, 24, 32, 48, 64, 128, 256].map(width => {
  const png = new Resvg(source, {fitTo: {mode:"width", value: width}}).render().asPng();
  return {width,png};
});
const header = Buffer.alloc(6 + 16 * images.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);
let offset = header.length;
images.forEach(({width,png}, index) => {
  const base = 6 + index * 16;
  header[base] = header[base+1] = width % 256;
  header.writeUInt16LE(1, base+4);
  header.writeUInt16LE(32, base+6);
  header.writeUInt32LE(png.length, base+8);
  header.writeUInt32LE(offset, base+12);
  offset += png.length;
});
fs.writeFileSync("assets/icon.ico",Buffer.concat([header,...images.map(i=>i.png)]));
fs.copyFileSync("assets/icon.svg", "firefox/icon.svg");
