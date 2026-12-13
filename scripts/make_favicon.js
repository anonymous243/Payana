const sharp = require('sharp');
const path = require('path');
const fs = require('fs');

function createIco(pngBuffers) {
  const count = pngBuffers.length;
  const headerSize = 6;
  const dirEntrySize = 16;
  let offset = headerSize + dirEntrySize * count;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(count, 4); // count

  const dirEntries = [];
  for (const img of pngBuffers) {
    const entry = Buffer.alloc(dirEntrySize);
    entry.writeUInt8(img.width >= 256 ? 0 : img.width, 0);
    entry.writeUInt8(img.height >= 256 ? 0 : img.height, 1);
    entry.writeUInt8(0, 2); // color palette
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(img.buffer.length, 8); // image size
    entry.writeUInt32LE(offset, 12); // image offset

    dirEntries.push(entry);
    offset += img.buffer.length;
  }

  return Buffer.concat([header, ...dirEntries, ...pngBuffers.map(b => b.buffer)]);
}

async function run() {
  const srcPath = path.join(__dirname, '../public/icon.png');
  const { data, info } = await sharp(srcPath).raw().toBuffer({ resolveWithObject: true });
  const width = info.width;
  const height = info.height;
  const rgba = Buffer.alloc(width * height * 4);

  // Key out outer white background with smooth alpha blending
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const srcIdx = (y * width + x) * 3;
      const dstIdx = (y * width + x) * 4;
      const r = data[srcIdx];
      const g = data[srcIdx + 1];
      const b = data[srcIdx + 2];

      rgba[dstIdx] = r;
      rgba[dstIdx + 1] = g;
      rgba[dstIdx + 2] = b;

      const distFromCenter = Math.hypot(x - 512, y - 512);
      if (distFromCenter > 360 && r > 230 && g > 230 && b > 230) {
        const brightness = (r + g + b) / 3;
        if (brightness >= 248) {
          rgba[dstIdx + 3] = 0; // 100% transparent
        } else {
          rgba[dstIdx + 3] = Math.max(0, Math.min(255, Math.round((248 - brightness) / 18 * 255)));
        }
      } else {
        rgba[dstIdx + 3] = 255;
      }
    }
  }

  const transparentMaster = await sharp(rgba, {
    raw: { width, height, channels: 4 }
  })
  .png()
  .toBuffer();

  // Crop around the badge: extract { left: 110, top: 115, width: 800, height: 800 }
  // This preserves the full rounded corner curve of the green badge with generous optical clearance
  const cropped512 = await sharp(transparentMaster)
    .extract({ left: 110, top: 115, width: 800, height: 800 })
    .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

  const cropped192 = await sharp(cropped512).resize(192, 192).png().toBuffer();
  const cropped48 = await sharp(cropped512).resize(48, 48).png().toBuffer();
  const cropped32 = await sharp(cropped512).resize(32, 32).png().toBuffer();
  const cropped16 = await sharp(cropped512).resize(16, 16).png().toBuffer();

  const icoBuffer = createIco([
    { width: 16, height: 16, buffer: cropped16 },
    { width: 32, height: 32, buffer: cropped32 },
    { width: 48, height: 48, buffer: cropped48 },
  ]);

  // Write all favicon and icon files
  const targets = [
    { path: path.join(__dirname, '../public/icon.png'), buf: cropped512 },
    { path: path.join(__dirname, '../src/app/icon.png'), buf: cropped512 },
    { path: path.join(__dirname, '../public/apple-touch-icon.png'), buf: cropped512 },
    { path: path.join(__dirname, '../src/app/apple-icon.png'), buf: cropped512 },
    { path: path.join(__dirname, '../public/images/payana-icon.png'), buf: cropped512 },
    { path: path.join(__dirname, '../public/favicon.ico'), buf: icoBuffer },
    { path: path.join(__dirname, '../src/app/favicon.ico'), buf: icoBuffer },
  ];

  for (const t of targets) {
    fs.writeFileSync(t.path, t.buf);
    console.log(`Wrote ${t.path} (${t.buf.length} bytes)`);
  }

  // Also write public/images/payana-icon.jpg as a high-quality JPEG version of the cropped badge
  // on matching dark emerald background #0c2b24 so legacy references don't have white boxes
  const jpgBuffer = await sharp(cropped512)
    .flatten({ background: '#0c2b24' })
    .jpeg({ quality: 95 })
    .toBuffer();
  fs.writeFileSync(path.join(__dirname, '../public/images/payana-icon.jpg'), jpgBuffer);
  console.log(`Wrote public/images/payana-icon.jpg (${jpgBuffer.length} bytes)`);
}

run().catch(console.error);
