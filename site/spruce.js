// One shared cutout map for the entire tree. Red encodes needle brightness,
// green stores snow coverage, alpha preserves the gaps between shoots.
function createSpruceTexture(gl, random) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.lineCap = 'round';
  function stroke(x, y, dx, dy, width, light, snow) {
    ctx.strokeStyle = 'rgb(' + Math.round(light) + ',' + Math.round(snow) + ',0)';
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + dx, y + dy);
    ctx.stroke();
  }
  function shoot(x, y, dx, dy, size, frost) {
    const angle = Math.atan2(dy, dx);
    stroke(x, y, dx, dy, size * 5, 78, 0);
    const count = Math.ceil(Math.hypot(dx, dy) / 2);
    for (let i = 0; i < count; i++) {
      const t = i / count;
      const side = i % 2 ? 1 : -1;
      const a = angle + side * (0.48 + random() * 0.88) * (1 - t * 0.42);
      const len = (11 + random() * 17) * size * (1 - t * t * 0.45);
      const snow = frost && t > 0.27 && random() > 0.14 ? 130 + 125 * random() : 0;
      stroke(x + dx * t, y + dy * t, Math.cos(a) * len, Math.sin(a) * len,
        1.8 + random() * 2.7, 65 + 96 * t + 92 * random(), snow);
    }
  }
  for (let i = 0; i < 38; i++) {
    const x = 6 + i * 11.9;
    const dy = (i % 2 ? 1 : -1) * (65 + random() * 42) * (1 - Math.pow(x / 500, 2.5));
    const dx = (55 + random() * 50) * (1 - x / 920);
    shoot(x, 128, dx, dy, 1, random() > 0.48);
    shoot(x + 0.34 * dx, 128 + 0.34 * dy, dx * 0.81, dy * 0.28, 0.82, random() > 0.54);
  }
  shoot(6, 128, 487, 0, 1.3, false);

  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);
}

// Each whorl has a different rotation and staggered branch lengths. The
// bowed central shoots and their rolled lateral shoots share one vertex buffer.
function buildSpruceCrown(vertices, centerY, radiusAt, random) {
  const tau = Math.PI * 2;
  let shoots = 0;
  function spray(x, y, z, angle, length, drop, width, roll, bow, shade) {
    shoots++;
    const c = Math.cos(angle), s = Math.sin(angle);
    const w = width * Math.cos(roll), rise = width * Math.sin(roll);
    const snow = random() * 0.85 + 0.15;
    const tint = 0.84 + random() * 0.28;
    function vertex(t, side) {
      const light = shade * (0.36 + 0.83 * t) * (1 + side * Math.sin(roll) * 0.35);
      return [
        x + length * t * c - side * w * s,
        y - drop * t + side * rise - bow * 4 * t * (1 - t),
        z + length * t * s + side * w * c,
        c * 0.58 + s * Math.sin(roll), Math.cos(roll), s * 0.58 - c * Math.sin(roll),
        0.065 * light, 0.32 * light * tint, 0.22 * light,
        t, (1 + side) / 2, snow * light
      ];
    }
    const a = vertex(0, -1), b = vertex(0, 1), c1 = vertex(0.54, -1);
    const d = vertex(0.54, 1), e = vertex(1, -1), f = vertex(1, 1);
    vertices.push(...a, ...b, ...c1, ...c1, ...b, ...d, ...c1, ...d, ...e, ...e, ...d, ...f);
  }

  for (let layer = 0; layer < 14; layer++) {
    const t = layer / 13;
    const tipY = 75 + 277 * t;
    const branches = Math.round(7 + 11 * t);
    const size = 0.36 + 0.64 * t;
    for (let j = 0; j < branches; j++) {
      const angle = (j + random() * 0.44) * tau / branches + layer * 2.4;
      const radius = radiusAt(tipY) * (0.96 + random() * 0.16);
      const y = centerY - tipY + (random() - 0.5) * 17 * size;
      const drop = size * (31 + random() * 26);
      const roll = (random() - 0.5) * 1.65;
      const shade = 0.84 + random() * 0.42;
      const bow = size * (6 + random() * 6);
      spray(0, y + drop, 0, angle, radius, drop, 33 * size, roll, bow, shade);
      for (let k = 0; k < 2; k++) {
        for (const side of [-1, 1]) {
          const u = 0.28 + k * 0.27 + 0.07 * random();
          const x = radius * u * Math.cos(angle), z = radius * u * Math.sin(angle);
          const sy = y + drop * (1 - u) - bow * 4 * u * (1 - u);
          const yaw = side * (0.39 + random() * 0.53);
          spray(x, sy, z, angle + yaw, radius * (1 - u) * (0.8 + random() * 0.24),
            drop * (1 - u) * (0.38 + random() * 0.76), (22 + random() * 9) * size,
            side * (random() * 1.45 - 1.18), size * 7, shade);
        }
      }
      // A shorter, upright shoot breaks up the silhouette between tiers.
      const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius;
      spray(x * 0.57, y + 0.25 * drop, z * 0.57, angle + roll * 0.48, radius * 0.33,
        -size * (4 + random() * 15), 16 * size, roll + 1.28, size * 5, shade);
    }
  }
  return shoots;
}
