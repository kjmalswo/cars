(() => {
  'use strict';

  const db = window.GAME_DB;
  const {showroom: studio} = db.rules;
  const {clamp, mix, resolve} = window.ApexPhysics;
  const tau = Math.PI * 2;
  const smooth = (a, b, value) => {
    const u = clamp((value - a) / (b - a), 0, 1);
    return u * u * (3 - 2 * u);
  };
  const bell = (center, spread, x) => Math.exp(-(((x - center) / spread) ** 2));

  function spline(points, x) {
    const index = points.findIndex(point => point[0] >= x);
    if (index <= 0) return points[index === 0 ? 0 : points.length - 1][1];
    const [a, b, c, d] = [
      points[Math.max(0, index - 2)], points[index - 1], points[index], points[Math.min(points.length - 1, index + 1)],
    ];
    const width = c[0] - b[0];
    const t = (x - b[0]) / width;
    const r = (c[1] - a[1]) / (c[0] - a[0]) * width;
    const s = (d[1] - b[1]) / (d[0] - b[0]) * width;
    const delta = c[1] - b[1];
    return b[1] + r * t + (3 * delta - 2 * r - s) * t ** 2 + (r + s - 2 * delta) * t ** 3;
  }

  function skin(parent, material, sample, cols, rows) {
    const positions = [];
    const triangles = [];
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        positions.push(...sample(i / cols, j / rows));
        if (i < cols && j < rows) {
          const a = j * (cols + 1) + i;
          const b = a + cols + 1;
          triangles.push(a, b, a + 1, b, b + 1, a + 1);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(triangles);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    parent.add(mesh);
    return mesh;
  }

  function shape(parent, material, vertices, project) {
    const contour = vertices.map(([x, y]) => new THREE.Vector2(x, y));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices.flatMap(([x, y]) => project(x, y)), 3));
    geometry.setIndex(THREE.ShapeUtils.triangulateShape(contour, []).flat());
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    parent.add(mesh);
    return mesh;
  }

  function piping(parent, material, points, thickness, loop = false) {
    const curve = new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point)), loop, 'centripetal');
    parent.add(new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(points.length * 4, 20), thickness, 8, loop), material));
  }

  function box(parent, material, size, position, rotate = 0) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
    mesh.position.set(...position);
    mesh.rotation.y = rotate;
    parent.add(mesh);
    return mesh;
  }

  function cylinder(parent, material, radius, length, position, segments = 36) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, segments), material);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }

  function ellipse(count, map) {
    return Array.from({length: count}, (_, i) => map(i / count * tau));
  }

  function palette(paint) {
    const surface = (color, options = {}) => new THREE.MeshStandardMaterial({
      color, side: THREE.DoubleSide, ...options,
    });
    return {
      paint: new THREE.MeshPhysicalMaterial({
        color: paint.color, metalness: paint.metalness, roughness: paint.roughness,
        side: THREE.DoubleSide, clearcoat: 1, clearcoatRoughness: 0.18, envMapIntensity: 1.1,
      }),
      window: new THREE.MeshPhysicalMaterial({
        color: '#122231', metalness: 0.50, roughness: 0.17,
        side: THREE.DoubleSide, clearcoat: 0.94, clearcoatRoughness: 0.12, envMapIntensity: 0.66,
      }),
      lens: surface('#17212a', {metalness: 0.42, roughness: 0.23}),
      pale: surface('#ddf5ff', {emissive: '#8bdfff', emissiveIntensity: 2.5, roughness: 0.22}),
      red: surface('#f91434', {emissive: '#ff1739', emissiveIntensity: 2.1, roughness: 0.3}),
      carbon: surface('#192026', {metalness: 0.30, roughness: 0.40}),
      gap: surface('#080b10', {roughness: 0.85}),
      rubber: surface('#14181c', {roughness: 0.97}),
      tireSide: surface('#20252a', {roughness: 0.90}),
      rim: surface('#637486', {metalness: 0.85, roughness: 0.29}),
      metal: surface('#a4b1be', {metalness: 0.88, roughness: 0.24}),
      disk: surface('#4d535a', {metalness: 0.78, roughness: 0.49}),
      caliper: surface('#dc3c1c', {metalness: 0.36, roughness: 0.35}),
    };
  }

  function shell(parent, material, body, tireRadius) {
    const {platform, hood, roof, rearFender, frontFender, frontBumper, rearBumper, door, deck} = body;
    const width = platform.width / 2;
    const length = platform.length / 2;
    const wheelT = platform.wheelbase / platform.length;
    const ground = 0.17;
    const sideProfile = [
      [-1, 0.78 + rearBumper.profile * 0.012], [-0.85, 0.94], [-wheelT, 0.98 + rearFender.profile * 0.025],
      [-0.32, 0.98], [0.05, 0.91], [0.31, 0.96], [wheelT, 0.968 + frontFender.profile * 0.024],
      [0.81, 0.96], [1, 0.77 + frontBumper.profile * 0.025],
    ];
    const topProfile = [
      [-1, platform.tailHeight - 0.055], [-0.78, platform.tailHeight], [-0.44, platform.tailHeight + deck.profile * 0.009],
      [-0.14, 0.74], [0.26, platform.hoodHeight + 0.14], [0.48, platform.hoodHeight + 0.059],
      [0.68, platform.hoodHeight + 0.028], [0.85, platform.hoodHeight - 0.027], [1, platform.hoodHeight - 0.099],
    ];
    const halfWidth = t => width * spline(sideProfile, t);
    const sweep = (t, x) => t * length - Math.sign(t) * (0.115 + 0.019 * frontBumper.profile) *
      Math.abs(x) ** 3 * smooth(0.66, 1, Math.abs(t));
    const fenders = t => bell(wheelT, 0.21, t) * (0.174 + 0.019 * frontFender.profile) +
      bell(-wheelT, 0.24, t) * (0.084 + 0.023 * rearFender.profile);
    const top = (t, x, offset = 0) => {
      const absoluteX = Math.abs(x);
      const ridge = hood.profile * 0.020 * bell(0.71, 0.25, t) *
        (1 - Math.abs(0.24 - absoluteX)) ** 16;
      const y = spline(topProfile, t) + fenders(t) * absoluteX ** 2 -
        (0.052 + fenders(t) * 0.17) * absoluteX ** 10 + ridge;
      return [halfWidth(t) * x, y + offset, sweep(t, x)];
    };
    const archBottom = t => {
      const distance = Math.abs(Math.abs(t) - wheelT) * length;
      const radius = tireRadius + 0.022;
      const edgeBlend = 1 - smooth(radius - 0.013, radius + 0.028, distance);
      return mix(ground, tireRadius + Math.sqrt(Math.max(0, radius ** 2 - distance ** 2)), edgeBlend);
    };
    const side = (t, u, sign, offset = 0) => {
      const edge = top(t, sign);
      const lip = bell(wheelT, 0.18, t) + bell(-wheelT, 0.20, t);
      const sideCut = (0.046 + 0.017 * door.profile) * bell(-0.03, 0.32, t) * Math.sin(Math.PI * u) ** 2;
      const x = Math.abs(edge[0]) * (0.89 + 0.11 * u ** 0.48) +
        (0.020 + lip * 0.022) * Math.sin(Math.PI * u) - sideCut;
      return [sign * (x + offset), mix(Math.min(edge[1] - 0.016, archBottom(t)), edge[1], u), edge[2]];
    };
    const face = (direction, x, fraction, offset = 0) => {
      const point = top(direction, x);
      return [point[0] * mix(0.89, 1, fraction ** 0.48), mix(ground, point[1], fraction), point[2] + offset * direction];
    };
    const {panelSegments: longitudinal, crossSegments: transversal} = studio;
    skin(parent, material.paint, (u, v) => top(2 * v - 1, 2 * u - 1), transversal, longitudinal);
    for (const sign of [-1, 1]) {
      skin(parent, material.paint, (u, v) => side(2 * v - 1, sign < 0 ? 1 - u : u, sign), transversal, longitudinal * 2);
      skin(parent, material.paint, (u, v) => face(sign, sign * (2 * u - 1), v), longitudinal, transversal);
    }
    skin(parent, material.carbon, (u, v) => [halfWidth(2 * v - 1) * (2 * u - 1) * 0.87, ground, length * (2 * v - 1) * 0.973], 8, longitudinal);
    const cabinFront = platform.cabin + platform.cabinLength / 2;
    const cabinZ = t => cabinFront - t * platform.cabinLength;
    const roofProfile = [
      [0, 0], [0.14, 0.52], [0.31, 0.94], [0.43, 1], [0.62, 0.98], [0.76, 0.73],
      [0.9, deck.profile === 0 ? 0.38 : 0.22], [1, 0],
    ];
    const cabinWidth = t => platform.cabinWidth * spline([[0, 0.91], [0.24, 0.97], [0.5, 1], [0.72, 0.94], [1, 0.84]], t);
    const cabin = (t, x, u, offset = 0) => {
      const z = cabinZ(t);
      const base = top(z / length, x * cabinWidth(t) / halfWidth(z / length));
      const height = spline(roofProfile, t);
      const canopyHeight = mix(base[1], platform.height, height);
      const curve = (0.055 + (roof.profile === 0 ? 0.031 : 0)) * Math.abs(x) ** 2;
      const bubble = roof.profile === 1 ? 0.028 * bell(0.50, 0.24, t) * bell(0.55, 0.24, Math.abs(x)) : 0;
      return [x * cabinWidth(t) * mix(1, 0.79, u * height), mix(base[1], canopyHeight - curve * height + bubble, u) + offset,
        z - 0.055 * Math.abs(x) ** 3 * bell(0.11, 0.15, t)];
    };
    const cabinCap = (front, rear, glass, trim = 0) => skin(parent, glass, (u, v) =>
      cabin(mix(front, rear, v), (u * 2 - 1) * (1 - trim), 1, 0.006), transversal, Math.ceil(longitudinal * (rear - front)));
    cabinCap(0, 0.31, material.window);
    cabinCap(0.31, 0.64, roof.profile === 2 ? material.window : roof.profile === 3 ? material.carbon : material.paint);
    cabinCap(0.64, 1, deck.profile === 3 || deck.profile === 2 ? material.carbon : material.window);
    if (roof.profile === 3) cabinCap(0.31, 0.64, material.paint, 0.88);

    for (const sign of [-1, 1]) {
      skin(parent, material.paint, (u, v) => cabin(sign > 0 ? v : 1 - v, sign, u), transversal, longitudinal);
      const windowContour = [
        [0.117, 0.89], [0.31, 0.95], [0.53, 0.94], [0.67, 0.91], [0.79, 0.82],
        [0.85, 0.46], [0.76, 0.21], [0.48, 0.16], [0.23, 0.17], [0.13, 0.32],
      ];
      const windowSides = (t, u) => {
        const p = cabin(t, sign, u);
        p[0] += sign * 0.013;
        return p;
      };
      const upper = [[0.117, 0.65], ...windowContour.slice(0, 6)];
      const lower = [[0.117, 0.65], [0.13, 0.32], ...windowContour.slice(6).reverse(), [0.85, 0.46]];
      for (const [a, b] of [[0.119, 0.56], [0.587, 0.847]]) {
        skin(parent, material.window, (u, v) => {
          const t = mix(a, b, sign > 0 ? v : 1 - v);
          return windowSides(t, mix(spline(lower, t), spline(upper, t), u));
        }, 10, 36);
      }
    }
    for (const edge of [0.31, 0.64]) {
      const trim = Array.from({length: 13}, (_, i) => cabin(edge, (i / 12) * 2 - 1, 1, 0.008));
      piping(parent, material.carbon, trim, 0.007);
    }

    if (deck.profile === 1 || deck.profile === 2) {
      const count = deck.profile === 2 ? 7 : 4;
      for (let i = 0; i < count; i++) {
        const t = 0.72 + i * (0.22 / count);
        const fin = Array.from({length: 9}, (_, n) => cabin(t, (n / 8 * 2 - 1) * (0.71 - i * 0.024), 1, 0.012));
        piping(parent, material.carbon, fin, deck.profile === 2 ? 0.014 : 0.009);
      }
    }
    return {top, side, face, width, length, wheelT, halfWidth, cabinZ};
  }

  function fascia(parent, mat, body, form) {
    const {face, top, length} = form;
    const {frontBumper, rearBumper, headlights, taillights, grille, hood} = body;
    const front = (x, y, offset = 0.012) => face(1, x, y, offset);
    const rear = (x, y, offset = 0.012) => face(-1, x, y, offset);
    const radius = 0.39 + frontBumper.profile * 0.075;
    const aperture = frontBumper.profile === 0
      ? ellipse(32, angle => [Math.cos(angle) * radius, 0.36 + Math.sin(angle) * 0.219])
      : [[-radius, 0.27], [-radius + 0.095, 0.55], [radius - 0.095, 0.55], [radius, 0.27], [radius * 0.76, 0.17], [-radius * 0.76, 0.17]];
    shape(parent, mat.gap, aperture, front);
    piping(parent, mat.carbon, aperture.map(([x, y]) => front(x, y, 0.015)), 0.013, true);
    const horizontal = grille.profile === 1 || grille.profile === 3;
    const slats = grille.profile === 3 ? 3 : grille.profile === 0 ? 13 : 7;
    for (let i = 0; i < slats; i++) {
      const s = (i + 1) / (slats + 1);
      const chrome = grille.profile === 3 ? mat.rim : mat.carbon;
      if (horizontal) {
        const y = mix(0.18, 0.54, s);
        const span = radius * (0.78 + Math.sin(s * Math.PI) * 0.14);
        piping(parent, chrome, [-span, 0, span].map(x => front(x, y, 0.018)), 0.006 + grille.profile * 0.002);
      } else {
        const x = mix(-radius * 0.84, radius * 0.84, s);
        const high = 0.53 - Math.abs(x / radius) ** 6 * 0.16;
        piping(parent, chrome, [0.20, 0.34, high].map(y => front(x, y, 0.018)), grille.profile === 2 ? 0.009 : 0.004);
      }
    }
    if (grille.profile === 0) {
      for (const y of [0.24, 0.34, 0.43, 0.50]) {
        const span = radius * Math.sqrt(1 - ((y - 0.36) / 0.219) ** 2) * 0.88;
        piping(parent, mat.carbon, [-span, 0, span].map(x => front(x, y, 0.021)), 0.004);
      }
    }

    const splitter = 0.041 + frontBumper.profile * 0.034;
    skin(parent, mat.carbon, (u, v) => {
      const x = u * 2 - 1;
      return front(x, 0.061 + 0.028 * Math.abs(x), mix(-0.066, splitter * (0.79 + 0.21 * Math.abs(x)), v));
    }, 36, 5);
    piping(parent, mat.paint, Array.from({length: 17}, (_, i) => front(i / 8 - 1, 0.07, splitter)), 0.010);

    for (const sign of [-1, 1]) {
      const outer = frontBumper.profile === 0
        ? ellipse(24, a => [0.73 + Math.cos(a) * 0.174, 0.35 + 0.179 * Math.sin(a)])
        : [[radius + 0.08, 0.24], [radius + 0.055, 0.58], [0.96, 0.74], [0.96, 0.36], [0.85, 0.23]];
      const atFront = (x, y, offset) => front(x * sign, y, offset);
      shape(parent, mat.gap, outer, atFront);
      piping(parent, mat.carbon, outer.map(([x, y]) => atFront(x, y, 0.020)), 0.012, true);
      if (frontBumper.profile >= 2) {
        piping(parent, mat.carbon, [[0.94, 0.48], [0.76, 0.45], [radius + 0.085, 0.35]].map(([x, y]) =>
          atFront(x, y, 0.049)), 0.015);
      }

      const lensAt = (x, t, offset = 0.014) => top(t, x * sign, offset);
      const head = [
        ellipse(26, angle => [0.76 + 0.157 * Math.cos(angle), 0.82 + 0.113 * Math.sin(angle) - 0.036 * Math.cos(angle)]),
        [[0.57, 0.899], [0.68, 0.77], [0.89, 0.674], [0.963, 0.683], [0.933, 0.793], [0.78, 0.932]],
        [[0.46, 0.912], [0.51, 0.858], [0.88, 0.797], [0.967, 0.81], [0.965, 0.885], [0.71, 0.922]],
        [[0.565, 0.934], [0.62, 0.824], [0.805, 0.763], [0.927, 0.753], [0.949, 0.835], [0.795, 0.944]],
      ][headlights.profile];
      // Each row conforms to the hood, preserving the lens edge on the curved fender.
      const center = head.reduce(([x, y], [a, b]) => [x + a / head.length, y + b / head.length], [0, 0]);
      const contour = new THREE.CatmullRomCurve3(head.map(([x, y]) => new THREE.Vector3(x, y, 0)), true,
        headlights.profile === 0 ? 'centripetal' : 'catmullrom', 0.16);
      skin(parent, mat.lens, (u, v) => {
        const edge = contour.getPoint(u);
        return lensAt(mix(center[0], edge.x, v), mix(center[1], edge.y, v), 0.018 + Math.sin(v * Math.PI) * 0.004);
      }, 48, 8);
      piping(parent, mat.carbon, head.map(([x, y]) => lensAt(x, y, 0.017)), 0.007, true);
      const script = [
        [[0.625, 0.837], [0.710, 0.910], [0.832, 0.889], [0.891, 0.804], [0.794, 0.735], [0.668, 0.759]],
        [[0.609, 0.895], [0.766, 0.895], [0.902, 0.774], [0.925, 0.716]],
        [[0.504, 0.886], [0.688, 0.893], [0.852, 0.859], [0.943, 0.841]],
        [[0.604, 0.911], [0.696, 0.899], [0.797, 0.872], [0.905, 0.825]],
      ][headlights.profile];
      if (headlights.profile === 3) {
        for (const [x, t] of script) box(parent, mat.pale, [0.057, 0.018, 0.039], lensAt(x, t, 0.029), sign * -0.32);
      } else {
        piping(parent, mat.pale, script.map(([x, t]) => lensAt(x, t, 0.033)), headlights.profile === 2 ? 0.008 : 0.010, headlights.profile === 0);
        if (headlights.profile === 1) piping(parent, mat.pale, [[0.667, 0.863], [0.788, 0.851], [0.861, 0.796]].map(([x, y]) =>
          lensAt(x, y, 0.036)), 0.006);
      }
      if (hood.profile > 0) {
        const atHood = (x, t, offset = 0.006) => top(t, sign * x, offset);
        const seam = [[0.22, 0.38], [0.34, 0.57], [0.37, 0.75], [0.28, 0.968]];
        piping(parent, mat.carbon, seam.map(([x, y]) => atHood(x, y)), 0.0033);
        if (hood.profile >= 2) {
          const vent = [[0.23, 0.47], [0.41, 0.49], [0.49, 0.64], [0.38, 0.69], [0.22, 0.58]];
          shape(parent, mat.gap, vent, (x, y) => atHood(x, y, 0.022));
          for (let i = 0; i < 4; i++) {
            const t = 0.51 + i * 0.046;
            piping(parent, hood.profile === 3 ? mat.carbon : mat.paint,
              [0.28, 0.35, 0.425].map(x => atHood(x, t, 0.028)), 0.006);
          }
        }
      }
    }
    const diffuser = [[-0.94, 0.11], [-0.80, 0.48], [-0.30, 0.37], [0.30, 0.37], [0.80, 0.48], [0.94, 0.11], [0.78, 0.021], [-0.78, 0.021]];
    shape(parent, mat.carbon, diffuser, rear);
    const finCount = [0, 3, 5, 6][rearBumper.profile];
    for (let i = 0; i < finCount; i++) {
      const x = (i + 1) / (finCount + 1) * 1.42 - 0.71;
      const pos = rear(x, 0.105, 0.044);
      box(parent, mat.carbon, [0.022, 0.122 + rearBumper.profile * 0.013, 0.19], pos);
    }
    const pipeOffsets = [[-0.72, 0.72], [-0.79, -0.66, 0.66, 0.79], [-0.15, 0.15], [-0.53, 0.53]][rearBumper.profile];
    for (const x of pipeOffsets) {
      const position = rear(x, Math.abs(x) > 0.5 ? 0.32 : 0.22, 0.036);
      cylinder(parent, mat.metal, 0.043, 0.072, position);
      cylinder(parent, mat.gap, 0.034, 0.075, [position[0], position[1], position[2] - 0.003]);
    }

    const lamp = (x, y) => rear(x, y, 0.032);
    for (const sign of [-1, 1]) {
      const atTail = (x, y) => rear(x * sign, y, 0.020);
      shape(parent, mat.lens, [[0.04, 0.69], [0.17, 0.86], [0.92, 0.86], [0.984, 0.70], [0.85, 0.56], [0.18, 0.57]], atTail);
      if (taillights.profile === 0) {
        for (const x of [0.49, 0.78]) {
          piping(parent, mat.red, ellipse(18, a => lamp(sign * (x + 0.112 * Math.cos(a)), 0.71 + 0.127 * Math.sin(a))), 0.009, true);
        }
      } else if (taillights.profile === 1) {
        piping(parent, mat.red, [0, 0.34, 0.67, 0.91, 0.98].map(x => lamp(x * sign, 0.755 - x ** 4 * 0.048)), 0.012);
      } else if (taillights.profile === 2) {
        for (const y of [0.65, 0.79]) {
          piping(parent, mat.red, [[0.36, y + 0.05], [0.64, y], [0.91, y - 0.043]].map(([x, b]) => lamp(sign * x, b)), 0.009);
        }
      } else {
        for (const x of [0.4, 0.54, 0.68, 0.82]) {
          for (const y of [0.65, 0.77]) box(parent, mat.red, [0.071, 0.040, 0.018], lamp(sign * x, y));
        }
      }
    }
    if (body.spoiler.profile) {
      const variant = body.spoiler.profile;
      const centerY = top(-0.95, 0)[1];
      const wingZ = -length + (variant === 1 ? 0.07 : 0.225);
      const wingY = centerY + [0, 0.028, 0.217, 0.344][variant];
      const span = form.width * (variant === 1 ? 0.91 : 0.96);
      skin(parent, variant === 1 ? mat.paint : mat.carbon, (u, v) => {
        const x = (u * 2 - 1) * span;
        const crown = Math.abs(x / span) ** 3 * (variant === 1 ? 0.019 : 0.049);
        return [x, wingY + crown + v * 0.043, wingZ + mix(0.14, -0.125 - variant * 0.017, v)];
      }, 48, 10);
      if (variant > 1) {
        for (const sign of [-1, 1]) {
          const x = span * sign * (variant === 2 ? 0.67 : 0.42);
          const stand = box(parent, mat.carbon, [0.047, wingY - centerY + 0.027, 0.090],
            [x, (wingY + centerY) / 2, wingZ + 0.012]);
          stand.rotation.x = variant === 2 ? -0.16 : 0.28;
          box(parent, mat.carbon, [0.026, 0.103 + variant * 0.012, 0.251], [span * sign, wingY + 0.041, wingZ]);
        }
      }
    }
  }

  function sideDetails(parent, mat, body, form) {
    const {door, mirror, skirt, frontFender, rearFender, platform} = body;
    const {side, top, wheelT, length} = form;
    for (const sign of [-1, 1]) {
      const at = (t, u, offset = 0.012) => side(t, u, sign, offset);
      const doorLine = [[-wheelT + 0.16, 0.88], [-0.375, 0.40], [-0.335, 0.11],
        [0.253, 0.12], [0.344, 0.43], [0.416, 0.89], [0.28, 0.964], [-0.209, 0.959]];
      piping(parent, mat.gap, doorLine.map(([t, u]) => at(t, u, 0.007)), 0.0037, true);
      const handleAt = -0.265 + door.profile * 0.022;
      piping(parent, mat.carbon, [[handleAt - 0.060, 0.82], [handleAt, 0.823], [handleAt + 0.045, 0.822]].map(([t, y]) =>
        at(t, y, 0.013)), 0.008);
      if (door.profile) {
        const scoop = [[-0.447, 0.76], [-0.383, 0.87 - door.profile * 0.018], [0.105 - 0.07 * door.profile, 0.45],
          [-0.221, 0.28], [-0.399, 0.31]];
        const funnel = (t, u) => at(t, u, door.profile === 3 ? 0.035 : 0.017);
        shape(parent, door.profile === 3 ? mat.carbon : mat.gap, scoop, funnel);
        piping(parent, mat.carbon, scoop.map(([t, u]) => funnel(t, u)), 0.008, true);
        if (door.profile >= 2) {
          for (const u of [0.42, 0.53, 0.66]) {
            piping(parent, mat.rim, [[-0.407, u], [-0.345, u - 0.043], [-0.290, u - 0.075]].map(([t, y]) =>
              at(t, y, 0.027)), 0.005);
          }
        }
      }
      const skirtEnd = wheelT - 0.165;
      skin(parent, skirt.profile === 0 ? mat.paint : mat.carbon, (u, v) => {
        const t = mix(-skirtEnd, skirtEnd, v);
        const offset = (0.015 + skirt.profile * 0.021) * Math.sin(v * Math.PI) * (1 - u);
        return at(t, mix(0.02, 0.09 + skirt.profile * 0.015, u), offset);
      }, 7, 42);
      if (skirt.profile === 3) {
        piping(parent, mat.carbon, [-0.32, -0.18, 0.05, 0.28].map(t => at(t, 0.106, 0.066)), 0.014);
      }

      for (const [fender, location] of [[frontFender, wheelT], [rearFender, -wheelT]]) {
        if (fender.profile === 0) continue;
        const seam = Array.from({length: 19}, (_, n) => at(location - 0.159 + n / 18 * 0.318, 0.053, 0.007));
        piping(parent, fender.profile === 2 ? mat.carbon : mat.paint, seam, fender.profile === 2 ? 0.012 : 0.008);
        if (fender.profile >= 2) {
          for (let i = 0; i < fender.profile + 1; i++) {
            const t = location - 0.10 + i * 0.043;
            piping(parent, mat.gap, [0.70, 0.82, 0.929].map((x, n) => top(t + n * 0.011, x * sign, 0.009)), 0.010);
          }
        }
      }

      const anchor = at((form.cabinZ(0.13) - 0.070) / length, 0.91);
      const bodyLift = mirror.profile === 2 ? 0.10 : 0.070;
      const reach = mirror.profile === 3 ? 0.105 : 0.198;
      const mount = [anchor[0] + sign * reach, anchor[1] + bodyLift, anchor[2] - 0.066];
      piping(parent, mat.carbon, [anchor, [mix(anchor[0], mount[0], 0.51), mount[1] - 0.022, anchor[2]], mount], 0.018);
      const housing = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 16), mirror.profile === 1 ? mat.paint : mat.carbon);
      housing.position.set(...mount);
      housing.scale.set(mirror.profile === 3 ? 0.063 : 0.108, mirror.profile === 0 ? 0.052 : 0.034, mirror.profile === 2 ? 0.118 : 0.082);
      housing.rotation.y = sign * 0.23;
      parent.add(housing);
      if (mirror.profile < 3) {
        const glass = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 12), mat.metal);
        glass.scale.set(0.086, 0.030, 0.015);
        glass.position.set(mount[0], mount[1], mount[2] - 0.071);
        glass.rotation.y = sign * 0.23;
        parent.add(glass);
      }
    }
    // Inset emblem and its small nose mounting plate.
    const logoT = Math.min(0.94, 0.92 * 4.52 / platform.length);
    shape(parent, mat.carbon, [[-0.056, logoT + 0.018], [0.056, logoT + 0.018], [0.028, logoT - 0.018], [0, logoT - 0.026], [-0.028, logoT - 0.018]],
      (x, t) => top(t, x, 0.009));
    piping(parent, mat.metal, [[-0.029, logoT + 0.006], [0, logoT - 0.013], [0.029, logoT + 0.006]].map(([x, t]) => top(t, x, 0.013)), 0.003);
  }

  function wheel(parent, material, car, axle, sign) {
    const {wheels, tires, brakes} = car.parts;
    const {platform} = car.body;
    const radius = tires.radius;
    const rim = wheels.diameter * 0.0254 / 2;
    const width = tires[axle] / 2000;
    const group = new THREE.Group();
    group.rotation.y = sign * Math.PI / 2;
    group.position.set(sign * (platform.trackWidth / 2), radius, platform.wheelbase / 2 * (axle === 'front' ? 1 : -1));
    parent.add(group);
    const rimFace = width * 0.87;
    const tire = [[rim, -width * 0.77], [rim + 0.021, -width * 0.91], [radius - 0.030, -width],
      [radius - 0.012, -width * 0.90], [radius, -width * 0.72], [radius + 0.002, 0], [radius, width * 0.72],
      [radius - 0.012, width * 0.90], [radius - 0.030, width], [rim + 0.022, width * 0.92], [rim, rimFace],
      [rim - 0.008, width * 0.79], [rim - 0.008, -width * 0.70], [rim, -width * 0.77]];
    const geometry = new THREE.LatheGeometry(tire.map(([x, y]) => new THREE.Vector2(x, y)), studio.wheelSegments);
    geometry.rotateX(Math.PI / 2);
    group.add(new THREE.Mesh(geometry, material.rubber));
    for (const r of [rim + 0.012, radius - 0.036]) {
      piping(group, material.tireSide, ellipse(28, a => [r * Math.cos(a), r * Math.sin(a), width * 0.962]), 0.004, true);
    }
    for (const offset of [-0.41, -0.13, 0.14, 0.42]) {
      piping(group, material.gap, ellipse(28, angle => [
        (radius + 0.001) * Math.cos(angle), (radius + 0.001) * Math.sin(angle), width * offset,
      ]), 0.0027, true);
    }

    const lip = new THREE.Mesh(new THREE.TorusGeometry(rim - 0.010, 0.010, 12, studio.wheelSegments), material.metal);
    lip.position.z = rimFace;
    group.add(lip);
    cylinder(group, material.carbon, rim - 0.009, width * 1.55, [0, 0, -width * 0.11]);
    const diskRadius = rim * clamp(0.77 + (brakes.force - 16700) * 0.000016, 0.76, 0.91);
    cylinder(group, material.disk, diskRadius, 0.017, [0, 0, rimFace - 0.030]);
    for (const [x, y] of ellipse(19, a => [Math.cos(a) * diskRadius * 0.84, Math.sin(a) * diskRadius * 0.84])) {
      cylinder(group, material.gap, 0.007, 0.002, [x, y, rimFace - 0.019], 6);
    }
    const caliper = box(group, material.caliper, [0.082, 0.101, 0.031], [diskRadius * 0.79, 0.058, rimFace - 0.014]);
    caliper.rotation.z = -0.32;
    const spokes = wheels.spokes;
    const mesh = wheels.style === 'mesh';
    const fork = wheels.style === 'split';
    const twist = wheels.style === 'turbine' ? 0.09 : mesh ? 0.027 : 0.008;
    for (let i = 0; i < spokes; i++) {
      const angle = i * tau / spokes;
      const thickness = rim * (wheels.style === 'aero' ? 0.135 : mesh ? 0.067 : 0.098);
      const renderSpoke = (outerTwist, span) => {
        const path = new THREE.Shape();
        path.moveTo(rim * 0.20, -thickness * 1.03);
        path.lineTo(rim * 0.59, span * 0.45 - thickness * 0.71);
        path.lineTo(rim * 0.971, span + outerTwist - thickness * 0.63);
        path.lineTo(rim * 0.967, span + outerTwist + thickness * 0.32);
        path.lineTo(rim * 0.55, span * 0.46 + thickness * 0.53);
        path.lineTo(rim * 0.21, thickness);
        path.closePath();
        const spoke = new THREE.Mesh(new THREE.ExtrudeGeometry(path, {
          depth: 0.009, bevelEnabled: true, bevelSize: 0.0037, bevelThickness: 0.0037, bevelSegments: 2,
        }), material.rim);
        spoke.rotation.z = angle;
        spoke.position.z = rimFace - 0.008;
        group.add(spoke);
      };
      renderSpoke(twist, fork ? -0.036 : 0);
      if (fork || mesh) renderSpoke(twist * -0.58, fork ? 0.043 : 0.026);
    }
    cylinder(group, material.rim, rim * 0.254, 0.019, [0, 0, rimFace + 0.003]);
    cylinder(group, material.carbon, rim * 0.123, 0.012, [0, 0, rimFace + 0.016]);
    for (const [x, y] of ellipse(5, a => [Math.cos(a) * rim * 0.187, Math.sin(a) * rim * 0.187])) {
      cylinder(group, material.metal, 0.007, 0.008, [x, y, rimFace + 0.014], 6);
    }
  }

  function model(build) {
    const car = resolve(build);
    const material = palette(db.paints.find(paint => paint.id === build.paint));
    const parent = new THREE.Group();
    const form = shell(parent, material, car.body, car.parts.tires.radius);
    fascia(parent, material, car.body, form);
    sideDetails(parent, material, car.body, form);
    for (const axle of ['front', 'rear']) {
      for (const sign of [-1, 1]) wheel(parent, material, car, axle, sign);
    }
    return parent;
  }

  function clearModel(item) {
    const geometries = new Set();
    const materials = new Set();
    item.traverse(object => {
      if (object.isMesh) {
        geometries.add(object.geometry);
        materials.add(object.material);
      }
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
  }

  function lighting(renderer) {
    const room = new THREE.Scene();
    room.background = new THREE.Color(studio.reflection);
    const rect = (w, h, color, power, pos, aim) => {
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide}));
      panel.position.set(...pos);
      panel.lookAt(...aim);
      room.add(panel);
    };
    rect(9.5, 3.5, '#e6f3ff', 8, [-2.3, 5.2, 1], [0, 0, 0]);
    rect(5.0, 1.15, '#d1e6ff', 6, [5.2, 2, 0], [0, 0, 0]);
    rect(6.0, 0.75, '#fff4df', 5, [-4.1, 2.6, 1.3], [0, 0, 0]);
    rect(3.2, 2.3, '#ffe8d6', 4.3, [1, 2.5, 5.5], [0, 0, 0]);
    rect(8.2, 0.78, '#9cb5d3', 4.5, [0, 2.7, -5.5], [0, 0, 0]);
    const generator = new THREE.PMREMGenerator(renderer);
    const result = generator.fromScene(room, 0.02, 0.1, 20);
    generator.dispose();
    clearModel(room);
    return result;
  }

  function floorShadow() {
    const image = document.createElement('canvas');
    image.width = image.height = 128;
    const context = image.getContext('2d');
    const gradient = context.createRadialGradient(64, 64, 11, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(0,0,0,.79)');
    gradient.addColorStop(0.55, 'rgba(0,0,0,.46)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
    const texture = new THREE.CanvasTexture(image);
    const material = new THREE.MeshBasicMaterial({map: texture, transparent: true, depthWrite: false});
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 6), material);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.003;
    return shadow;
  }

  function schematic(host) {
    const paper = document.createElement('canvas');
    const note = document.createElement('span');
    note.className = 'fallback-note';
    note.textContent = db.copy.fallback;
    host.classList.add('schematic');
    host.replaceChildren(paper, note);
    const canvas = paper.getContext('2d');
    let current;
    function draw() {
      if (!current) return;
      paper.width = host.clientWidth * 2;
      paper.height = host.clientHeight * 2;
      const {body: {platform, spoiler}} = resolve(current);
      const color = db.paints.find(paint => paint.id === current.paint).color;
      const w = paper.width;
      const h = paper.height;
      const scale = Math.min(w / (platform.length + 1), h / 2.2);
      const x = value => w / 2 + value * scale;
      const y = value => h * 0.65 - value * scale;
      const front = platform.length / 2;
      const wheelbase = platform.wheelbase / 2;
      const peak = platform.cabin;
      const gradient = canvas.createLinearGradient(0, y(platform.height), 0, y(0));
      gradient.addColorStop(0, '#eef2f6');
      gradient.addColorStop(0.38, color);
      gradient.addColorStop(1, '#131b24');
      canvas.fillStyle = gradient;
      canvas.beginPath();
      canvas.moveTo(x(-front), y(0.24));
      canvas.lineTo(x(-front + 0.08), y(platform.tailHeight));
      canvas.lineTo(x(peak - 1.0), y(0.76));
      canvas.quadraticCurveTo(x(peak - 0.65), y(platform.height), x(peak + 0.25), y(platform.height));
      canvas.quadraticCurveTo(x(peak + 0.70), y(platform.height - 0.01), x(peak + 1.0), y(platform.hoodHeight + 0.07));
      canvas.quadraticCurveTo(x(front - 0.05), y(platform.hoodHeight - 0.01), x(front), y(0.39));
      canvas.lineTo(x(front), y(0.22));
      canvas.closePath();
      canvas.fill();
      canvas.fillStyle = '#16222b';
      canvas.beginPath();
      canvas.moveTo(x(peak - 0.72), y(0.78));
      canvas.quadraticCurveTo(x(peak - 0.45), y(platform.height - 0.05), x(peak + 0.24), y(platform.height - 0.05));
      canvas.quadraticCurveTo(x(peak + 0.60), y(platform.height - 0.066), x(peak + 0.84), y(platform.hoodHeight + 0.084));
      canvas.closePath();
      canvas.fill();
      if (spoiler.profile > 1) canvas.fillRect(x(-front - 0.05), y(platform.tailHeight + 0.09 * spoiler.profile), scale * 0.49, scale * 0.047);
      for (const sign of [-1, 1]) {
        canvas.fillStyle = '#080c10';
        canvas.beginPath();
        canvas.arc(x(wheelbase * sign), y(0.32), scale * 0.34, 0, tau);
        canvas.fill();
        canvas.fillStyle = '#748088';
        canvas.beginPath();
        canvas.arc(x(wheelbase * sign), y(0.32), scale * 0.223, 0, tau);
        canvas.fill();
      }
    }
    new ResizeObserver(draw).observe(host);
    return {setBuild(build) { current = build; draw(); }, setView() {}};
  }

  function create(host) {
    let renderer;
    try {
      if (!window.THREE) return schematic(host);
      renderer = new THREE.WebGLRenderer({alpha: true, antialias: true, powerPreference: 'high-performance'});
    } catch {
      return schematic(host);
    }

    host.replaceChildren(renderer.domElement);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = studio.exposure;
    const scene = new THREE.Scene();
    try {
      scene.environment = lighting(renderer).texture;
    } catch {
      renderer.dispose();
      return schematic(host);
    }
    scene.add(new THREE.HemisphereLight('#e0edff', '#465668', 1.24));
    const key = new THREE.DirectionalLight('#fff2e2', 2.7);
    key.position.set(-3, 6, 5);
    scene.add(key);
    const edge = new THREE.DirectionalLight(studio.edge, 1.8);
    edge.position.set(4, 3, -4);
    scene.add(edge, floorShadow());
    const camera = new THREE.PerspectiveCamera(studio.fieldOfView, 1, 0.1, 38);
    let orbit = studio.orbit;
    let elevation = studio.elevation;
    let targetOrbit = orbit;
    let targetElevation = elevation;
    let frame;
    let car;
    let currentView;
    let current;
    let grab;
    let fallback;

    function draw() {
      frame = 0;
      orbit = mix(orbit, targetOrbit, 0.19);
      elevation = mix(elevation, targetElevation, 0.19);
      const distance = studio.distance * Math.max(1, 1.34 / camera.aspect);
      camera.position.set(Math.sin(orbit) * Math.cos(elevation) * distance, studio.focusHeight + Math.sin(elevation) * distance,
        Math.cos(orbit) * Math.cos(elevation) * distance);
      camera.lookAt(0, studio.focusHeight, 0);
      renderer.render(scene, camera);
      if (Math.abs(orbit - targetOrbit) + Math.abs(elevation - targetElevation) > 0.001) requestDraw();
    }
    function requestDraw() {
      if (!frame && !fallback) frame = requestAnimationFrame(draw);
    }
    const observer = new ResizeObserver(() => {
      const {clientWidth: width, clientHeight: height} = host;
      if (!width || !height) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      requestDraw();
    });
    observer.observe(host);

    const element = renderer.domElement;
    element.setAttribute('aria-hidden', 'true');
    element.addEventListener('pointerdown', event => {
      element.setPointerCapture(event.pointerId);
      grab = [event.clientX, event.clientY];
      host.classList.add('dragging');
    });
    element.addEventListener('pointermove', event => {
      if (!grab) return;
      targetOrbit += (event.clientX - grab[0]) * 0.009;
      targetElevation = clamp(targetElevation + (event.clientY - grab[1]) * 0.006, 0.06, 0.69);
      grab = [event.clientX, event.clientY];
      requestDraw();
    });
    element.addEventListener('lostpointercapture', () => {
      grab = null;
      host.classList.remove('dragging');
    });
    element.addEventListener('webglcontextlost', () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      if (car) clearModel(car);
      fallback = schematic(host);
      if (current) fallback.setBuild(current);
    });
    return {
      setBuild(build) {
        current = build;
        if (fallback) return fallback.setBuild(build);
        const view = JSON.stringify([build.body, build.parts.wheels, build.parts.tires, build.parts.brakes, build.paint]);
        if (view === currentView) return;
        currentView = view;
        if (car) {
          scene.remove(car);
          clearModel(car);
        }
        car = model(build);
        scene.add(car);
        requestDraw();
      },
      setView(view) {
        const angle = {front: 0, threeQuarter: studio.orbit, side: -Math.PI / 2, rear: -Math.PI + 0.31}[view];
        targetOrbit = orbit + Math.atan2(Math.sin(angle - orbit), Math.cos(angle - orbit));
        targetElevation = studio.elevation;
        requestDraw();
      },
    };
  }

  window.ApexShowroom = {create, model, clearModel};
})();
