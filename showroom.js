(() => {
  'use strict';

  const db = window.GAME_DB;
  const {showroom: studio} = db.rules;
  const {clamp, mix, resolve, paintOf} = window.ApexPhysics;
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

  function curvedPanel(parent, material, contour, project, holes = [], steps = Math.max(2, Math.round(studio.crossSegments / 4))) {
    const outline = contour.map(([x, y]) => new THREE.Vector2(x, y));
    const cutouts = holes.map(hole => hole.map(([x, y]) => new THREE.Vector2(x, y)));
    const controls = [...contour, ...holes.flat()];
    const positions = [];
    const triangles = [];
    const welded = new Map();
    function vertex(x, y) {
      const key = Math.round(x * 1e8) + ':' + Math.round(y * 1e8);
      if (!welded.has(key)) {
        welded.set(key, positions.length / 3);
        positions.push(...project(x, y));
      }
      return welded.get(key);
    }
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(outline, cutouts)) {
      const [[x, y], [bx, by], [cx, cy]] = [controls[i], controls[j], controls[k]];
      const point = (u, v) => vertex(x + ((bx - x) * u + (cx - x) * v) / steps,
        y + ((by - y) * u + (cy - y) * v) / steps);
      for (let u = 0; u < steps; u++) {
        for (let v = 0; v < steps - u; v++) {
          triangles.push(point(u, v), point(u + 1, v), point(u, v + 1));
          if (u + v < steps - 1) triangles.push(point(u + 1, v), point(u + 1, v + 1), point(u, v + 1));
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(triangles);
    geometry.computeVertexNormals();
    parent.add(new THREE.Mesh(geometry, material));
  }

  function frontOpenings(fascia) {
    const corners = fascia.corners;
    return corners.length ? [...fascia.mouths, corners, corners.map(([x, y]) => [-x, y])] : fascia.mouths;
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
      lens: new THREE.MeshPhysicalMaterial({color: '#192632', metalness: 0.38, roughness: 0.20,
        side: THREE.DoubleSide, clearcoat: 1, clearcoatRoughness: 0.11}),
      reflector: surface('#668398', {metalness: 0.76, roughness: 0.17}),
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

  function roofIntake(parent, material, cabin, geometry, scoop) {
    const {start, end, width, height} = scoop;
    const arch = x => Math.cos(x * Math.PI / 2);
    skin(parent, material.paint, (u, v) => {
      const x = 2 * u - 1;
      const span = width * arch(v);
      return cabin(mix(start, end, v), x * span, 1, arch(x) * height * (1 - smooth(0, 1, v)));
    }, geometry.crossSegments, Math.ceil((end - start) * geometry.panelSegments));
    skin(parent, material.gap, (u, v) => {
      const x = (2 * u - 1) * 0.86;
      return cabin(mix(start, end, 0.03), x * width, 1, mix(geometry.windowSeal, arch(x) * height * 0.86, v));
    }, geometry.crossSegments, studio.detail.bevelSteps);
    const lip = Array.from({length: geometry.crossSegments + 1}, (_, i) => {
      const x = 2 * i / geometry.crossSegments - 1;
      return cabin(start, x * width, 1, arch(x) * height);
    });
    piping(parent, material.paint, lip, geometry.windowSeal);
  }

  function flyingButtresses(parent, material, top, cabin, geometry, braces) {
    for (const sign of [-1, 1]) {
      const start = cabin(braces.cabin[0], sign * braces.cabin[1], 1, -braces.depth / 3);
      const end = top(braces.deck[0], sign * braces.deck[1], -braces.depth / 3);
      skin(parent, material.paint, (u, v) => {
        const cross = v * tau;
        const arch = Math.sin(Math.PI * u);
        const taper = Math.sqrt(arch);
        return [mix(start[0], end[0], smooth(0, 1, u)) + Math.sin(cross) * braces.width * taper,
          mix(start[1], end[1], u) + braces.curve * arch + Math.cos(cross) * braces.depth * taper,
          mix(start[2], end[2], u)];
      }, geometry.panelSegments / 2, geometry.crossSegments);
    }
  }

  function shell(parent, material, body, tireRadius, rideHeight) {
    const {platform, hood, roof, rearFender, frontFender, frontBumper, rearBumper, door, deck} = body;
    const width = platform.width / 2;
    const length = platform.length / 2;
    const wheelT = platform.wheelbase / platform.length;
    const form = platform.form;
    const sculpt = form?.sculpt;
    const geometry = sculpt ? studio.sculptedBody : studio;
    const upperGrille = sculpt?.upperGrille ?? [];
    const lowerIntakeScale = upperGrille.length ? geometry.lowerIntakeScale : 1;
    const lowerOpening = outline => outline.map(([x, y]) => [x, y * lowerIntakeScale]);
    const frontContours = [...frontOpenings(frontBumper.fascia).map(lowerOpening), ...upperGrille];
    const frontBlades = frontBumper.fascia.blades.map(lowerOpening);
    const ground = form?.ground ?? 0.17;
    const stations = [-1, -0.85, -wheelT, -0.32, 0.05, 0.31, wheelT, 0.81, 1];
    const widths = form?.widths ?? [0.78, 0.94, 0.98, 0.98, 0.91, 0.96, 0.968, 0.96, 0.77];
    const offsets = [0.012, 0, 0.025, 0, 0, 0, 0.024, 0, 0.025];
    const panels = [rearBumper, null, rearFender, null, null, null, frontFender, null, frontBumper];
    const flare = [0, 1, 2, 3, 2.8, 0.8, 3.3];
    const sideProfile = stations.map((t, i) => {
      const panel = panels[i];
      const widening = panel?.fascia ? panel.fascia.flare * 0.30 : offsets[i] * flare[panel?.profile ?? 0];
      return [t, widths[i] + widening];
    });
    const height = index => form?.bodyHeights[index] ?? 0;
    const topProfile = [
      [-1, platform.tailHeight - 0.055 + height(0) + (deck.design?.edgeLift ?? (deck.profile === 4 ? 0.049 : 0))],
      [-0.78, platform.tailHeight + height(1)], [-0.44, platform.tailHeight + Math.min(deck.profile, 3) * 0.009 + height(2)],
      [-0.14, 0.74 + height(3)], [0.26, platform.hoodHeight + 0.14], [0.48, platform.hoodHeight + 0.059],
      [0.68, platform.hoodHeight + 0.028 + (form?.hoodKnee ?? 0)], [0.85, platform.hoodHeight - 0.027],
      [1, platform.hoodHeight - 0.099 + height(4)],
    ];
    const halfWidth = t => width * spline(sideProfile, t);
    const noseSweep = frontBumper.fascia?.sweep ?? [0, 0.019, 0.038, 0.057, 0.047, 0.017, -0.010][frontBumper.profile];
    const tailSweep = rearBumper.fascia?.sweep ?? ([0.002, -0.024, 0.038][rearBumper.profile - 4] ?? 0);
    const sweep = (t, x) => t * length - Math.sign(t) *
      (t > 0 ? (form?.frontSweep ?? 0.115) + noseSweep : (form?.rearSweep ?? (0.115 + noseSweep)) + tailSweep) *
      Math.abs(x) ** (form?.sweepPower ?? 3) * smooth(0.66, 1, Math.abs(t));
    const shoulder = (t, center, span, raise, fender) => {
      const {profile, design} = fender;
      span *= design?.spread ?? 1;
      raise += design?.raise ?? 0;
      const distance = (t - center) / span;
      if (profile === 4) return Math.exp(-(distance ** 4)) * (raise + 0.051);
      if (profile === 5) return bell(center, span * 0.77, t) * (raise + 0.075);
      if (profile === 6) return bell(center, span * 1.22, t) * (raise + 0.061) - 0.034 * bell(center + 0.09, 0.072, t);
      return bell(center, span, t) * (raise + (center > 0 ? 0.019 : 0.023) * profile);
    };
    const fenders = t =>
      shoulder(t, wheelT, form?.fenderSpread[0] ?? 0.21, form?.shoulder[0] ?? 0.174, frontFender) +
      shoulder(t, -wheelT, form?.fenderSpread[1] ?? 0.24, form?.shoulder[1] ?? 0.084, rearFender);
    const top = (t, x, offset = 0) => {
      const absoluteX = Math.abs(x);
      const roll = sculpt ? clamp((absoluteX - sculpt.rollStart) / (1 - sculpt.rollStart), 0, 1) : 0;
      const across = absoluteX + (sculpt ? (1 - sculpt.rollStart) * roll ** 2 * (1 - roll) : 0);
      let ridge = Math.min(hood.profile, 3) * 0.020 * bell(0.71, 0.25, t) *
        (1 - Math.abs(0.24 - absoluteX)) ** 16;
      if (hood.profile === 4) ridge = 0.105 * bell(0.60, 0.21, t) * bell(0, 0.33, absoluteX);
      if (hood.profile === 5) ridge = 0.043 * bell(0.73, 0.17, t) * (bell(0.38, 0.12, absoluteX) - bell(0, 0.17, absoluteX));
      if (hood.profile === 6) ridge = 0.085 * bell(0.69, 0.23, t) * bell(0.32, 0.09, absoluteX);
      if (hood.design) ridge = hood.design.rise * bell(0.65, 0.24, t) * bell(0.08, hood.design.ridgeWidth, absoluteX);
      const rise = fenders(t);
      const edgeDrop = sculpt ? mix(across ** 9, roll ** 2, 0.69) : absoluteX ** 10;
      let y = spline(topProfile, t) + rise * across ** 2 - ((form?.edgeRound ?? 0.052) + rise * 0.17) * edgeDrop + ridge;
      if (sculpt) {
        const [center, spread, crown] = sculpt.bonnetCrown;
        const tip = clamp((Math.abs(t) - geometry.tipStart) / (1 - geometry.tipStart), 0, 1);
        const taper = (1 - across ** 2) ** 2;
        y += crown * bell(center, spread, t) * taper - sculpt.tipRound[t > 0 ? 1 : 0] * tip ** 2;
        if (sculpt.deckCrown) {
          const [deckCenter, deckSpan, deckLift] = sculpt.deckCrown;
          y += deckLift * bell(deckCenter, deckSpan, t) * taper;
        }
      }
      const signed = Math.sign(x) * across;
      return [halfWidth(t) * signed, y + offset, sweep(t, signed)];
    };
    const archBottom = t => {
      const distance = Math.abs(Math.abs(t) - wheelT) * length;
      const radius = tireRadius + 0.022;
      const span = sculpt ? radius * geometry.archSpan : radius;
      const [cutIn, cutOut] = sculpt ? geometry.archBlend.map(fraction => fraction * span) : [radius - 0.013, radius + 0.028];
      const edgeBlend = 1 - smooth(cutIn, cutOut, distance);
      const arch = Math.sqrt(Math.max(0, 1 - (distance / span) ** 2));
      return mix(ground, tireRadius - rideHeight + radius * arch, edgeBlend);
    };
    const side = (t, u, sign, offset = 0) => {
      const edge = top(t, sign);
      const lip = bell(wheelT, 0.18, t) + bell(-wheelT, 0.20, t);
      const slot = door.design?.cut ?? [0.046, 0.063, 0.080, 0.097, 0.077, 0.109, 0.136][door.profile];
      const sideCut = slot * (form?.pinch ?? 1) * bell(-0.03, 0.32, t) * Math.sin(Math.PI * u) ** 2;
      const crease = (form?.waistCrease ?? 0) * bell(-0.06, 0.53, t) * bell(0.60 + t * 0.31, 0.081, u);
      const lateral = Math.sin(Math.PI * u);
      let channel = 0;
      if (sculpt?.sideChannel) {
        const [center, length, belt, height, slope, depth] = sculpt.sideChannel;
        channel = depth * bell(center, length, t) * bell(belt + slope * (t - center), height, u);
      }
      const x = sculpt ? Math.abs(edge[0]) * mix(sculpt.sillWidth, 1, smooth(0, 1, u)) +
          (sculpt.flankCrown + lip * 0.022 - crease - channel) * lateral ** 2 - sideCut
        : Math.abs(edge[0]) * (0.89 + 0.11 * u ** 0.48) + (0.020 + lip * 0.022) * lateral - sideCut - crease;
      return [sign * (x + offset), mix(Math.min(edge[1] - 0.016, archBottom(t)), edge[1], u), edge[2]];
    };
    const face = (direction, x, fraction, offset = 0) => {
      const point = top(direction, x);
      const height = clamp(fraction, 0, 1);
      const fascia = direction > 0 ? frontBumper.fascia : rearBumper.fascia;
      const round = sculpt ? sculpt.tipRound[direction > 0 ? 1 : 0] : 0;
      let bow = fascia.curve + round;
      if (direction < 0 && sculpt?.tailKnee) {
        const [center, span, depth] = sculpt.tailKnee;
        bow += depth * bell(center, span, height);
      }
      const curve = bow * Math.sin(height * Math.PI) * (1 - x ** 4);
      const edge = side(direction, height, Math.sign(x) || 1);
      const section = sculpt ? mix(sculpt.sillWidth, 1, smooth(0, 1, height)) : mix(0.89, 1, height ** 0.48);
      const taper = mix(point[0] * section, edge[0] * Math.abs(x), Math.abs(x) ** 6);
      return [taper, mix(ground, point[1], height), point[2] + (curve + offset) * direction];
    };
    const {panelSegments: longitudinal, crossSegments: transversal, fasciaSegments = transversal} = geometry;
    skin(parent, material.paint, (u, v) => top(2 * v - 1, 2 * u - 1), transversal, longitudinal);
    for (const sign of [-1, 1]) {
      skin(parent, material.paint, (u, v) => side(2 * v - 1, sign < 0 ? 1 - u : u, sign), transversal, longitudinal * 2);
      const openings = sign > 0 ? frontContours : rearBumper.fascia.diffusers;
      curvedPanel(parent, material.paint, [[-1,0],[1,0],[1,1],[-1,1]],
        (x, v) => face(sign, x, v), openings, fasciaSegments);
    }
    skin(parent, material.carbon, (u, v) => [halfWidth(2 * v - 1) * (2 * u - 1) * 0.87, ground, length * (2 * v - 1) * 0.973], 8, longitudinal);
    const [roofStart, roofEnd] = sculpt?.roofBounds ?? [0.31, 0.64];
    const hoopEnd = sculpt ? mix(roofStart, roofEnd, 0.73) : 0.55;
    const cabinFront = platform.cabin + platform.cabinLength / 2;
    const cabinZ = t => cabinFront - t * platform.cabinLength -
      (deck.profile === 5 ? 0.19 : deck.profile === 4 ? -0.10 : 0) * smooth(Math.max(0.67, roofEnd), 1, t);
    const roofProfile = form?.roofLine ?? [
      [0, 0], [0.14, 0.52], [0.31, 0.94], [0.43, 1], [0.62, 0.98], [0.76, 0.73],
      [0.9, deck.profile === 0 ? 0.38 : 0.22], [1, 0],
    ];
    const canopy = form?.canopy ?? [0.91, 0.97, 1, 0.94, 0.84];
    const cabinWidthProfile = [0, 0.24, 0.5, 0.72, 1].map((t, i) => [t, canopy[i]]);
    const cabinWidth = t => platform.cabinWidth * spline(cabinWidthProfile, t);
    const cabin = (t, x, u, offset = 0) => {
      const z = cabinZ(t);
      const base = top(z / length, x * cabinWidth(t) / halfWidth(z / length));
      const height = clamp(spline(roofProfile, t) - (roof.design?.rearSlope ?? 0) * bell(0.74, 0.15, t), 0, 1);
      const canopyHeight = mix(base[1], platform.height, height);
      const curve = ((form?.roofFall ?? 0.055) + (roof.profile === 0 || roof.profile === 5 ? 0.031 : 0)) * Math.abs(x) ** 2;
      const bubble = roof.profile === 1 ? (roof.design?.bubbles ?? 0.028) * bell(0.50, 0.24, t) * bell(0.55, 0.24, Math.abs(x)) : 0;
      const hoop = roof.profile === 4 ? 0.020 * bell(mix(hoopEnd, roofEnd, 2 / 3), 0.04, t) : 0;
      const baseX = sculpt ? base[0] : x * cabinWidth(t);
      return [baseX * mix(1, form?.shoulderTaper ?? 0.79, u * height),
        mix(base[1], canopyHeight - curve * height + bubble + hoop, u) + offset,
        z - 0.055 * Math.abs(x) ** 3 * bell(0.11, 0.15, t)];
    };
    const cabinCap = (front, rear, glass, trim = 0) => skin(parent, glass, (u, v) =>
      cabin(mix(front, rear, v), (u * 2 - 1) * (1 - trim), 1, 0.006), transversal, Math.ceil(longitudinal * (rear - front)));
    cabinCap(0, roofStart, material.window);
    if (roof.profile === 4) {
      cabinCap(roofStart, hoopEnd, material.carbon);
      cabinCap(hoopEnd, roofEnd, material.paint);
    } else {
      const roofMaterial = roof.profile === 2 || roof.profile === 5 ? material.window
        : roof.profile === 3 || roof.profile === 6 || roof.design?.carbon ? material.carbon : material.paint;
      cabinCap(roofStart, roofEnd, roofMaterial);
    }
    cabinCap(roofEnd, 1, [2, 3, 6].includes(deck.profile) ? material.carbon
      : [4, 5].includes(deck.profile) ? material.paint : material.window);
    if (roof.profile === 3) cabinCap(roofStart, roofEnd, material.paint, 0.88);
    if (sculpt?.roofScoop) roofIntake(parent, material, cabin, geometry, sculpt.roofScoop);
    if (sculpt?.buttresses) flyingButtresses(parent, material, top, cabin, geometry, sculpt.buttresses);
    if (roof.profile === 6) {
      for (const sign of [-1, 1]) skin(parent, material.paint, (u, v) => {
        const t = mix(roofStart + 0.02, roofEnd + 0.05, v);
        return cabin(t, sign * mix(0.51, 0.60, u), 1, 0.010 + 0.058 * Math.sin(v * Math.PI) * Math.sin(u * Math.PI));
      }, 10, 36);
    }
    if (deck.profile === 5) {
      skin(parent, material.window, (u, v) => {
        const t = mix(roofEnd, 0.987, v);
        const span = mix(0.91, 0.07, smooth(0.18, 1, v));
        return cabin(t, (2 * u - 1) * span, 1, 0.012);
      }, transversal, 36);
    }
    if (deck.profile === 6) {
      for (const sign of [-1, 1]) skin(parent, material.paint, (u, v) => {
        const t = mix(roofEnd, 0.982, v);
        return cabin(t, sign * mix(0.48, 0.98, u), 1, 0.010 + 0.12 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI));
      }, transversal, 36);
    }

    const upper = sculpt?.glass.map(([t, , hi]) => [t, hi]) ??
      [[0.117, 0.65], [0.117, 0.89], [0.31, 0.95], [0.53, 0.94], [0.67, 0.91], [0.79, 0.82], [0.85, 0.46]];
    const lower = sculpt?.glass.map(([t, lo]) => [t, lo]) ??
      [[0.117, 0.65], [0.13, 0.32], [0.23, 0.17], [0.48, 0.16], [0.76, 0.21], [0.85, 0.46]];
    let sideWindows = roof.profile === 5 ? [[0.119, 0.847]] : [[0.119, 0.56], [0.587, 0.847]];
    if (sculpt) {
      const pillars = roof.profile === 5 ? [] : sculpt.pillars;
      const ends = [upper[0][0], ...pillars, upper.at(-1)[0]];
      const gap = geometry.windowPillar / 2;
      sideWindows = ends.slice(1).map((end, i) => [ends[i] + (i === 0 ? 0 : gap), end - (i < pillars.length ? gap : 0)]);
    }
    for (const sign of [-1, 1]) {
      skin(parent, material.paint, (u, v) => cabin(sign > 0 ? v : 1 - v, sign, u), transversal, longitudinal);
      const windowSides = (t, u) => {
        const p = cabin(t, sign, u);
        p[0] += sign * 0.013;
        return p;
      };
      for (const [a, b] of sideWindows) {
        const rows = sculpt ? Math.ceil(longitudinal * (b - a)) : 36;
        skin(parent, material.window, (u, v) => {
          const t = mix(a, b, sign > 0 ? v : 1 - v);
          return windowSides(t, mix(spline(lower, t), spline(upper, t), u));
        }, 10, rows);
        if (sculpt) {
          const segments = Math.ceil(rows / 4);
          const samples = Array.from({length: segments + 1}, (_, i) => mix(a, b, i / segments));
          const topEdge = samples.map(t => windowSides(t, spline(upper, t)));
          const bottomEdge = samples.reverse().map(t => windowSides(t, spline(lower, t)));
          if (spline(lower, b) === spline(upper, b)) bottomEdge.shift();
          if (spline(lower, a) === spline(upper, a)) bottomEdge.pop();
          piping(parent, material.carbon, [...topEdge, ...bottomEdge], geometry.windowSeal, true);
        }
      }
    }
    const roofEdges = roof.profile === 4 ? [roofStart, hoopEnd, roofEnd] : roof.profile === 5 ? [roofEnd] : [roofStart, roofEnd];
    for (const edge of roofEdges) {
      const trim = Array.from({length: 13}, (_, i) => cabin(edge, (i / 12) * 2 - 1, 1, 0.008));
      piping(parent, material.carbon, trim, 0.007);
    }

    if (deck.profile === 1 || deck.profile === 2) {
      const count = deck.design?.vents ?? (deck.profile === 2 ? 7 : 4);
      for (let i = 0; i < count; i++) {
        const t = mix(Math.max(roofEnd, 0.72), 0.94, i / count);
        const fin = Array.from({length: 9}, (_, n) => cabin(t, (n / 8 * 2 - 1) * ((deck.design?.width ?? .71) - i * 0.024), 1, 0.012));
        piping(parent, material.carbon, fin, deck.profile === 2 ? 0.014 : 0.009);
      }
    }
    return {top, side, face, width, length, wheelT, halfWidth, cabinZ, frontContours, frontBlades};
  }

  function ovalContour([x, y, rx, ry, shear = 0]) {
    return ellipse(studio.detail.ringSegments, a => [x + rx * Math.cos(a), y + ry * Math.sin(a) + shear * Math.cos(a)]);
  }

  function roundedContour(outline, mirrorSeam = false) {
    const {cornerSteps, cornerRound} = studio.detail;
    return outline.flatMap((point, index) => {
      if (mirrorSeam && point[0] === 0) return [point];
      const neighbors = [outline.at(index - 1), outline[(index + 1) % outline.length]];
      const [a, b] = neighbors.map(neighbor => point.map((value, axis) => mix(value, neighbor[axis], cornerRound)));
      return Array.from({length: cornerSteps + 1}, (_, step) => {
        const t = step / cornerSteps;
        return point.map((value, axis) => mix(mix(a[axis], value, t), mix(value, b[axis], t), t));
      });
    });
  }

  function insetContour(outline, scale, mirrorSeam = false) {
    const center = outline.reduce(([x, y], [u, v]) => [x + u / outline.length, y + v / outline.length], [0, 0]);
    return outline.map(([x, y]) => [mirrorSeam && x === 0 ? 0 : mix(center[0], x, scale), mix(center[1], y, scale)]);
  }

  function bevelBand(parent, material, outer, inner, project, foot, crown) {
    skin(parent, material, (u, v) => {
      const distance = u * outer.length;
      const edge = Math.floor(distance) % outer.length;
      const next = (edge + 1) % outer.length;
      const along = distance % 1;
      const angle = v * Math.PI / 2;
      const radius = 1 - Math.cos(angle);
      const [x, y] = outer[edge].map((value, axis) => mix(
        mix(value, outer[next][axis], along), mix(inner[edge][axis], inner[next][axis], along), radius));
      return project(x, y, mix(foot, crown, Math.sin(angle)));
    }, outer.length * 2, studio.detail.bevelSteps);
  }

  function profiledPanel(parent, surface, edge, outline, project, [foot, crown, inset], mirrorSeam = false) {
    const inner = insetContour(outline, inset, mirrorSeam);
    bevelBand(parent, edge, outline, inner, project, foot, crown);
    curvedPanel(parent, surface, inner, (x, y) => project(x, y, crown), [], studio.detail.panelSteps);
    return inner;
  }

  function profiledRail(parent, material, path, project, [width, height, depth], loop = false, segments = studio.detail.railSegments) {
    const curve = new THREE.CatmullRomCurve3(path.map(([x, y]) => new THREE.Vector3(x, y, 0)), loop, 'centripetal');
    const steps = Math.max(segments, path.length * 2);
    const cross = Array.from({length: steps + 1}, (_, i) => {
      const t = i / steps;
      const {x, y} = curve.getPoint(t);
      const tangent = curve.getTangent(t);
      const [dx, dy] = [-tangent.y, tangent.x];
      const nearby = 0.002;
      const base = project(x, y, depth);
      const side = project(x + dx * nearby, y + dy * nearby, depth);
      const metres = Math.hypot(...side.map((value, axis) => value - base[axis]));
      const span = nearby * width / Math.max(metres, nearby / 8);
      return [x, y, dx * span, dy * span];
    });
    skin(parent, material, (u, v) => {
      const [x, y, dx, dy] = cross[Math.round(u * steps)];
      const angle = v * tau;
      const crossWidth = Math.cos(angle);
      const section = Math.sign(crossWidth) * Math.sqrt(Math.abs(crossWidth));
      return project(x + dx * section, y + dy * section, depth + height * Math.sin(angle));
    }, steps, studio.detail.railSides);
  }

  function fittedOptics(parent, mat, optics, light, surface) {
    const {lamp} = studio.detail;
    for (const item of optics) {
      const project = surface(item.surface);
      const bias = (item.surface === 'face' ? lamp.faceOffset : 0) + (item.offset ?? 0);
      const at = (x, y, depth) => project(x, y, depth + bias);
      const rail = item.thin ? lamp.thinRail : lamp.rail;
      const mirrorSeam = item.surface === 'face';
      const outline = item.oval ? ovalContour(item.oval) : roundedContour(item.housing, mirrorSeam);
      const gasket = insetContour(outline, lamp.case[2], mirrorSeam);
      bevelBand(parent, mat.carbon, outline, gasket, at, lamp.case[0], lamp.case[1]);
      const glass = profiledPanel(parent, mat.lens, mat.rim, gasket, at, lamp.glass, mirrorSeam);
      if (item.prism) {
        const projector = insetContour(glass, lamp.projectorInset);
        const rim = profiledPanel(parent, mat.reflector, mat.metal, projector, at, lamp.projector);
        profiledRail(parent, light, rim, at, lamp.prismLight, true);
      }
      for (const trace of item.traces ?? []) {
        const first = trace[0];
        const last = trace.at(-1);
        const loop = first[0] === last[0] && first[1] === last[1];
        profiledRail(parent, light, loop ? trace.slice(0, -1) : trace, at, rail, loop);
      }
      for (const ring of item.rings ?? []) {
        const contour = ovalContour(ring);
        profiledRail(parent, mat.rim, contour, at, lamp.ringSeat, true);
        profiledRail(parent, light, contour, at, lamp.ringLight, true);
      }
      for (const [x, y, w, h] of item.tiles ?? []) {
        const tile = [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]];
        profiledPanel(parent, light, mat.rim, roundedContour(tile), at, lamp.tile);
      }
      for (const emitter of item.emitters ?? []) {
        profiledPanel(parent, light, mat.reflector, roundedContour(emitter), at, lamp.emitter);
      }
      for (const lens of item.lenses ?? []) {
        const rim = ovalContour(lens);
        const {inset, seat, rise, segments} = lamp.dome;
        bevelBand(parent, mat.rim, rim, insetContour(rim, inset), at, lamp.glass[1], seat);
        skin(parent, mat.reflector, (u, v) => {
          const [x, y, rx, ry, shear = 0] = lens;
          const angle = u * tau;
          const tilt = v * Math.PI / 2;
          const radius = Math.sin(tilt) * inset;
          return at(x + rx * radius * Math.cos(angle), y + radius * (ry * Math.sin(angle) + shear * Math.cos(angle)),
            seat + rise * Math.cos(tilt));
        }, studio.detail.ringSegments, segments);
        profiledRail(parent, light, rim, at, lamp.ringLight, true);
      }
    }
  }

  function sectionCuts(outline, height) {
    const intersections = [];
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i];
      const b = outline[(i + 1) % outline.length];
      if ((a[1] <= height) === (b[1] <= height)) continue;
      intersections.push(mix(a[0], b[0], (height - a[1]) / (b[1] - a[1])));
    }
    return intersections.sort((a, b) => a - b);
  }

  function recess(parent, mat, outline, face, depth) {
    const center = outline.reduce(([x, y], [u, v]) => [x + u / outline.length, y + v / outline.length], [0, 0]);
    const back = outline.map(([x, y]) => [mix(center[0], x, 0.92), mix(center[1], y, 0.81)]);
    curvedPanel(parent, mat.gap, back, (x, y) => face(x, y, -depth), [], 12);
    for (let i = 0; i < outline.length; i++) {
      const next = (i + 1) % outline.length;
      skin(parent, mat.carbon, (u, v) => {
        const x = mix(mix(outline[i][0], outline[next][0], u), mix(back[i][0], back[next][0], u), v);
        const y = mix(mix(outline[i][1], outline[next][1], u), mix(back[i][1], back[next][1], u), v);
        return face(x, y, 0.001 - depth * v);
      }, studio.crossSegments, 5);
    }
    return back;
  }

  function intake(parent, mat, outline, face, profile, depth) {
    const back = recess(parent, mat, outline, face, depth);
    bevelBand(parent, mat.carbon, outline, insetContour(outline, 0.95), face, 0.002, -depth * 0.24);
    const design = studio.detail.grilles[profile];
    if (design.cells) {
      const [columns, rows, openness] = design.cells;
      const xs = back.map(([x]) => x);
      const ys = back.map(([, y]) => y);
      const left = Math.min(...xs);
      const bottom = Math.min(...ys);
      const width = (Math.max(...xs) - left) / columns;
      const height = (Math.max(...ys) - bottom) / rows;
      const holes = [];
      const inside = ([x, y]) => {
        const ranges = sectionCuts(back, y);
        return ranges.some((start, i) => i % 2 === 0 && x > start + width * 0.04 && x < ranges[i + 1] - width * 0.04);
      };
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          const x = left + (column + 0.5 + row % 2 * 0.5) * width;
          const y = bottom + (row + 0.5) * height;
          const hex = ellipse(6, a => [x + Math.cos(a) * width * openness * 0.54, y + Math.sin(a) * height * openness * 0.60]);
          if (hex.every(inside)) holes.push(roundedContour(hex));
        }
      }
      const surface = (x, y) => face(x, y, -depth * 0.50);
      curvedPanel(parent, profile === 4 ? mat.rim : mat.carbon, back, surface, holes, studio.detail.cornerSteps);
      for (const hole of holes) bevelBand(parent, mat.carbon, hole, insetContour(hole, 0.86), face, -depth * 0.50, -depth * 0.81);
      return;
    }
    for (const [count, vertical, rake] of design.bars) {
      const points = vertical ? back.map(([x,y]) => [y, x - y * rake]) : back;
      const bounds = points.map(point => point[1]);
      for (let i = 1; i <= count; i++) {
        const row = mix(Math.min(...bounds), Math.max(...bounds), i / (count + 1));
        const cuts = sectionCuts(points, row);
        for (let j = 0; j + 1 < cuts.length; j += 2) {
          const span = cuts[j + 1] - cuts[j];
          if (span < 0.028) continue;
          const bar = [0.04, 0.50, 0.96].map(t => {
            const along = cuts[j] + t * span;
            return vertical ? [row + along * rake, along] : [along, row];
          });
          const offset = -depth * (rake < 0 ? 0.69 : 0.57);
          profiledRail(parent, profile === 8 ? mat.rim : mat.carbon, bar, face, [...design.rail, offset],
            false, studio.detail.railSegments / 2);
        }
      }
    }
  }

  function frontDetails(parent, mat, fascia, face, grille, {frontContours, frontBlades}) {
    for (const outline of frontContours) {
      intake(parent, mat, outline, face, grille.profile, .067);
    }
    for (const blade of frontBlades) {
      piping(parent, mat.carbon, blade.map(([x, y]) => face(x, y, -.022)), .008);
    }
    skin(parent, mat.carbon, (u, v) => {
      const x = u * 2 - 1;
      const taper = Math.max(0, 1 - Math.abs(x) ** 4);
      const extension = fascia.lip * taper;
      return face(x, .018 + .040 * (1 - taper) + (1 - v) * .012, mix(-.060, extension, v));
    }, 70, 10);
  }

  function rearDetails(parent, mat, fascia, face) {
    const depth = .061;
    for (const outline of fascia.diffusers) {
      const back = recess(parent, mat, outline, face, depth);
      const points = back.map(([x, y]) => [y, x]);
      const widths = back.map(point => point[0]);
      const count = Math.round(fascia.fins / fascia.diffusers.length);
      for (let i = 1; i <= count; i++) {
        const x = mix(Math.min(...widths), Math.max(...widths), i / (count + 1));
        const cuts = sectionCuts(points, x);
        if (cuts.length < 2) continue;
        const low = cuts[0];
        const high = cuts[1];
        skin(parent, mat.carbon, (u, v) => face(x + (u - .5) * .010,
          mix(low + .008, mix(high, low, .34 * u), v), mix(.009, -depth * .95, v)), 6, 10);
      }
    }
    for (const [x, y, width, height, kind] of fascia.outlets) {
      const position = face(x, y, .009);
      const opening = [position[0], position[1], position[2] - .008];
      if (kind === 'box') {
        box(parent, mat.metal, [width, height, .052], position);
        box(parent, mat.gap, [width - .023, height - .019, .053], opening);
      } else {
        cylinder(parent, mat.metal, width / 2, .053, position);
        cylinder(parent, mat.gap, width / 2 - .007, .055, opening);
      }
    }
  }

  function fascia(parent, mat, body, form) {
    const {face, top} = form;
    const {frontBumper, rearBumper, headlights, taillights, grille, hood} = body;
    const front = (x, y, offset = 0.012) => face(1, x, y, offset);
    const rear = (x, y, offset = 0.012) => face(-1, x, y, offset);
    frontDetails(parent, mat, frontBumper.fascia, front, grille, form);

    if (hood.profile === 5 && !hood.design) {
      const duct = [[-0.24, 0.79], [-0.17, 0.65], [0.075, 0.62], [0.18, 0.53], [0.27, 0.56],
        [0.24, 0.67], [0.10, 0.72], [-0.10, 0.75], [-0.15, 0.82]];
      shape(parent, mat.gap, duct, (x, t) => top(t, x, 0.030));
      piping(parent, mat.rim, duct.map(([x, t]) => top(t, x, 0.032)), 0.007, true);
    }
    for (const sign of [-1, 1]) {
      const atFront = (x, y, offset) => front(x * sign, y, offset);
      const lensAt = (x, t, offset = 0.014) => top(t, x * sign, offset);
      fittedOptics(parent, mat, headlights.optics, mat.pale, name => name === 'face' ? atFront : lensAt);
      if (hood.profile > 0) {
        const atHood = (x, t, offset = 0.006) => top(t, sign * x, offset);
        const seam = [[0.22, 0.38], [0.34, 0.57], [0.37, 0.75], [0.28, 0.968]];
        piping(parent, mat.carbon, seam.map(([x, y]) => atHood(x, y)), 0.0033);
        if (hood.design?.duct) {
          curvedPanel(parent, mat.gap, hood.design.duct, (x, t) => atHood(x, t, 0.010));
          piping(parent, mat.carbon, hood.design.duct.map(([x,t]) => atHood(x,t, 0.013)), 0.006, true);
        } else if (hood.profile === 2 || hood.profile === 3) {
          const vent = [[0.23, 0.47], [0.41, 0.49], [0.49, 0.64], [0.38, 0.69], [0.22, 0.58]];
          shape(parent, mat.gap, vent, (x, y) => atHood(x, y, 0.022));
          for (let i = 0; i < 4; i++) {
            const t = 0.51 + i * 0.046;
            piping(parent, hood.profile === 3 ? mat.carbon : mat.paint,
              [0.28, 0.35, 0.425].map(x => atHood(x, t, 0.028)), 0.006);
          }
        } else if (hood.profile === 6) {
          piping(parent, mat.gap, [[0.32, 0.58], [0.30, 0.67], [0.33, 0.77], [0.36, 0.87]].map(([x, t]) => atHood(x, t, 0.010)), 0.011);
        }
      }
    }
    rearDetails(parent, mat, rearBumper.fascia, rear);

    for (const sign of [-1, 1]) {
      fittedOptics(parent, mat, taillights.optics, mat.red, () => (x, y, offset) => rear(x * sign, y, offset));
    }
    spoilerDetails(parent, mat, body.spoiler, form);
  }

  function closedFoil(parent, material, thickness, sample, spanSegments = studio.detail.wingSpanSegments) {
    skin(parent, material, (span, angle) => {
      const chord = (1 - Math.cos(angle * tau)) / 2;
      // A closed trailing-edge airfoil section with a rounded leading edge.
      const section = 5 * (0.2969 * Math.sqrt(chord) - 0.1260 * chord - 0.3516 * chord ** 2 +
        0.2843 * chord ** 3 - 0.1036 * chord ** 4);
      const tip = smooth(0, 0.08, Math.min(span, 1 - span));
      const offset = Math.sign(0.5 - angle) * section * thickness * tip;
      return sample(span, chord, offset);
    }, spanSegments, studio.detail.wingChordSegments);
  }

  function spoilerDetails(parent, mat, spoiler, form) {
    const {profile, design} = spoiler;
    if (!profile) return;
    const {top, width, length, halfWidth} = form;
    const details = studio.detail.spoiler;
    if (profile === 1) {
      closedFoil(parent, mat.paint, details.duckThickness, (u, v, h) => {
        const [x, y, z] = top(mix(-0.878, -0.994, v), (u * 2 - 1) * 0.91);
        return [x, y + v * 0.051 + 0.010 + h, z - v * 0.011];
      });
      return;
    }
    if (profile === 4) {
      closedFoil(parent, mat.carbon, details.lipThickness, (u, v, h) => {
        const x = (u * 2 - 1) * (design?.span ?? 0.92);
        const [tx, y, z] = top(-0.966, x);
        return [tx, y + v * ((design?.lift ?? 0.054) + 0.031 * Math.abs(x)), z - v * 0.048 + h];
      });
      return;
    }
    if (profile === 6) {
      for (const sign of [-1, 1]) {
        closedFoil(parent, mat.carbon, details.podThickness, (u, v, h) => {
          const [x, y, z] = top(-0.921, sign * mix(0.28, 0.98, u));
          return [x, y + 0.021 + 0.096 * u * v + h, z + mix(0.056, -0.150 - u * 0.043, v)];
        }, studio.detail.wingSpanSegments / 2);
      }
      return;
    }

    const wingZ = -length + 0.225;
    const wingY = top(-0.95, 0)[1] + (design?.lift ?? [0, 0, 0.217, 0.344, 0, 0.275][profile]);
    const span = width * (design?.span ?? 0.96);
    const crownAt = u => Math.abs(u * 2 - 1) ** 3 * 0.049;
    closedFoil(parent, mat.carbon, details.wingThickness, (u, v, h) => {
      const tip = smooth(0.79, 1, Math.abs(u * 2 - 1));
      return [(u * 2 - 1) * span, wingY + crownAt(u) + v * 0.043 + h,
        wingZ + mix(0.14, -0.125 - Math.min(profile, 3) * 0.017, v) * (1 - tip * 0.13)];
    });
    if (profile === 5) {
      closedFoil(parent, mat.carbon, details.wingThickness * 0.72, (u, v, h) =>
        [(u * 2 - 1) * span * 0.99, wingY + crownAt(u) + 0.097 + v * 0.049 + h, wingZ - 0.10 - v * 0.132]);
    }

    for (const sign of [-1, 1]) {
      const supportX = span * sign * (profile === 2 ? 0.67 : 0.42);
      const [, deckY, deckZ] = top(-0.905, supportX / halfWidth(-0.905));
      const swan = profile !== 2;
      closedFoil(parent, mat.carbon, details.standThickness, (u, v, h) => {
        const sweep = Math.sin(u * Math.PI) * (swan ? 0.078 : 0.026);
        return [supportX + h, mix(deckY - 0.016, wingY + (swan ? 0.041 : 0.016), u),
          mix(deckZ, wingZ + (swan ? 0.065 : 0.019), u) + sweep + (0.5 - v) * 0.107];
      }, studio.detail.wingSpanSegments / 2);

      const tall = profile === 5 ? 0.209 : 0.133;
      const aft = profile === 5 ? -0.242 : -0.140;
      const plate = roundedContour([[aft, 0.032], [aft + 0.012, tall - 0.024], [0.026, tall],
        [0.136, tall * 0.56], [0.098, 0.026], [-0.024, 0.012]]);
      for (const side of [-1, 1]) {
        profiledPanel(parent, mat.carbon, mat.carbon, plate,
          (z, height, h) => [span * sign * 0.987 + h * side, wingY + height, wingZ + z], [0, 0.013, 0.93]);
      }
    }
  }

  function sideDetails(parent, mat, body, form) {
    const {door, mirror, skirt, frontFender, rearFender, platform} = body;
    const {side, top, wheelT, length} = form;
    const doorStyle = studio.detail.door;
    const doorEdges = platform.form?.sculpt?.doorStations?.map(t => form.cabinZ(t) / length);
    const doorLine = roundedContour([[-wheelT + 0.16, 0.88], [-0.375, 0.40], [-0.335, 0.11],
      [0.253, 0.12], [0.344, 0.43], [0.416, 0.89], [0.28, 0.964], [-0.209, 0.959]]);
    const [hemFoot, hemCrown, hemInset] = doorStyle.hem;
    const handleAt = -0.265 + door.profile * 0.022;
    const handle = roundedContour([[handleAt - 0.061, 0.802], [handleAt + 0.038, 0.806],
      [handleAt + 0.047, 0.839], [handleAt - 0.047, 0.844]]);
    for (const sign of [-1, 1]) {
      const at = (t, u, offset = 0.012) => side(t, u, sign, offset);
      const doors = doorEdges ? doorEdges.slice(1).map((edge, index) => (t, u, offset) =>
        at(mix(doorEdges[index], edge, (t + 0.48) / 0.922), u, offset)) : [at];
      for (const panel of doors) {
        bevelBand(parent, mat.paint, doorLine, insetContour(doorLine, hemInset), panel, hemFoot, hemCrown);
        profiledRail(parent, mat.gap, doorLine, panel, doorStyle.seam, true);
        profiledPanel(parent, door.design?.lineShift > 0 ? mat.paint : mat.rim, mat.gap, handle, panel, doorStyle.handle);
      }
      const frontDoor = doors.at(-1);
      if (door.profile > 0 && door.profile < 4) {
        const scoop = [[-0.447, 0.76], [-0.383, 0.87 - door.profile * 0.018], [0.105 - 0.07 * door.profile, 0.45],
          [-0.221, 0.28], [-0.399, 0.31]];
        const place = (t, u, z) => frontDoor(t, u, z + (door.profile === 3 ? 0.015 : 0));
        profiledPanel(parent, door.profile === 3 ? mat.carbon : mat.gap, mat.carbon, roundedContour(scoop), place, doorStyle.scoop);
        if (door.profile >= 2) {
          for (const u of [0.42, 0.53, 0.66]) {
            profiledRail(parent, mat.rim, [[-0.398, u], [-0.345, u - 0.043], [-0.290, u - 0.075]], place, [0.005, 0.003, 0.021]);
          }
        }
      }
      if (door.profile === 4) {
        for (const line of [
          [[-0.43, 0.77], [-0.19, 0.69], [0.01, 0.46], [0.29, 0.52]],
          [[-0.36, 0.28], [-0.03, 0.34], [0.24, 0.39], [0.32, 0.48]],
        ]) {
          const place = (t, u, z) => frontDoor(t + (door.design?.lineShift ?? 0), u, z);
          profiledRail(parent, mat.carbon, line, place, [0.0038, 0.0021, 0.008]);
          const highlight = (t, u, z) => place(t, u + 0.012, z);
          profiledRail(parent, mat.paint, line, highlight, [0.0061, 0.0031, 0.010]);
        }
      }
      if (door.profile === 5) {
        for (const y of [0.56, 0.70, 0.84]) {
          const gill = [[-0.452, y - 0.136], [-0.402, y], [-0.30, y + 0.028], [-0.18, y - 0.065], [-0.329, y - 0.10]];
          const place = (t, u, z) => frontDoor(t + (door.design?.lineShift ?? 0), u, z);
          profiledPanel(parent, mat.gap, mat.carbon, roundedContour(gill), place, doorStyle.gill);
          profiledRail(parent, mat.rim, gill.slice(0, 4), place, [0.0038, 0.0024, 0.034]);
        }
      }
      if (door.profile === 6) {
        const cut = roundedContour([[-0.459, 0.40], [-0.402, 0.89], [-0.22, 0.76], [0.13, 0.56], [-0.22, 0.20]]);
        profiledPanel(parent, mat.gap, mat.carbon, cut, frontDoor, doorStyle.scoop);
        closedFoil(parent, mat.paint, doorStyle.bladeThickness, (u, v, h) => {
          const t = mix(-0.457, 0.181, u);
          const center = mix(0.73, 0.36, smooth(0, 0.74, u));
          return frontDoor(t, center + (v - 0.5) * 0.124, 0.017 + 0.10 * Math.sin(Math.PI * u) + h);
        });
      }
      const skirtEnd = wheelT - 0.165;
      const skirtRanges = skirt.profile === 6 ? [[0, 0.19], [0.27, 0.42], [0.50, 0.65], [0.73, 1]] : [[0, 1]];
      for (const [from, to] of skirtRanges) skin(parent, skirt.profile === 0 ? mat.paint : mat.carbon, (u, v) => {
        const ratio = mix(from, to, v);
        const t = mix(-skirtEnd, skirtEnd, ratio);
        const reach = skirt.design?.reach ?? (0.015 + Math.min(skirt.profile, 4) * 0.021);
        const offset = reach * Math.sin(ratio * Math.PI) * (1 - u);
        const rise = (skirt.design?.rise ?? (skirt.profile === 5 ? 0.23 : 0)) * bell(0.13, 0.20, ratio);
        return at(t, mix(0.02, 0.09 + Math.min(skirt.profile, 4) * 0.015 + rise, u), offset);
      }, 7, Math.ceil(42 * (to - from)));
      if (skirt.profile === 3) {
        piping(parent, mat.carbon, [-0.32, -0.18, 0.05, 0.28].map(t => at(t, 0.106, 0.066)), 0.014);
      } else if (skirt.profile === 4) {
        for (const y of [0.06, 0.10, 0.14]) {
          piping(parent, mat.rim, [-0.38, -0.20, 0.12, 0.38].map(t => at(t, y, 0.013 + 0.054 * bell(0, 0.35, t))), 0.004);
        }
      } else if (skirt.profile === 6) {
        piping(parent, mat.carbon, [-0.38, -0.22, 0.03, 0.25, 0.38].map(t => at(t, 0.18, 0.042 + 0.018 * bell(0, 0.31, t))), 0.009);
      }

      for (const [fender, location] of [[frontFender, wheelT], [rearFender, -wheelT]]) {
        if (fender.profile === 0) continue;
        const seam = Array.from({length: 19}, (_, n) => {
          const spread = fender.profile === 4 ? 0.176 : fender.profile === 5 ? 0.147 : 0.159;
          return at(location + (n / 9 - 1) * spread, fender.design?.trim ?? (fender.profile === 4 ? 0.13 : 0.053), 0.008);
        });
        const trim = [2, 4, 6].includes(fender.profile);
        piping(parent, trim ? mat.carbon : mat.paint, seam, trim ? 0.012 : 0.008);
        if (fender.profile === 2 || fender.profile === 3) {
          for (let i = 0; i < fender.profile + 1; i++) {
            const t = location - 0.10 + i * 0.043;
            piping(parent, mat.gap, [0.70, 0.82, 0.929].map((x, n) => top(t + n * 0.011, x * sign, 0.009)), 0.010);
          }
        }
        if (fender.profile === 6) {
          const vent = [[0.66, location - 0.116], [0.91, location - 0.097], [0.961, location + 0.094], [0.69, location + 0.148]];
          shape(parent, mat.gap, vent, (x, t) => top(t, x * sign, 0.022));
          skin(parent, mat.paint, (u, v) => {
            const t = location + mix(-0.115, 0.155, v);
            return top(t, sign * mix(0.73, 0.865, u), 0.022 + 0.067 * Math.sin(Math.PI * v));
          }, 12, 32);
        }
      }

      const anchor = at((form.cabinZ(0.13) - 0.070) / length, 0.91);
      const variant = mirror.profile;
      const bodyLift = mirror.design?.lift ?? [0.070, 0.070, 0.10, 0.070, 0.147, 0.095, 0.025][variant];
      const reach = mirror.design?.reach ?? [0.198, 0.198, 0.198, 0.105, 0.221, 0.231, 0.129][variant];
      const mount = [anchor[0] + sign * reach, anchor[1] + bodyLift, anchor[2] - 0.066];
      piping(parent, mat.carbon, [anchor, [mix(anchor[0], mount[0], 0.51), mount[1] - 0.022, anchor[2]], mount], 0.018);
      if (variant === 5) {
        const second = [anchor[0], anchor[1] + 0.032, anchor[2] - 0.082];
        piping(parent, mat.rim, [second, [mix(anchor[0], mount[0], 0.57), mount[1] - 0.014, mount[2] - 0.040], mount], 0.008);
      }
      const housing = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 16), [1, 4, 6].includes(variant) ? mat.paint : mat.carbon);
      const scales = [[0.108, 0.052, 0.082], [0.108, 0.034, 0.082], [0.108, 0.034, 0.118], [0.063, 0.034, 0.082],
        [0.061, 0.060, 0.057], [0.161, 0.024, 0.093], [0.089, 0.018, 0.056]];
      housing.position.set(...mount);
      const scale = mirror.design?.scale ?? scales[variant];
      housing.scale.set(...scale);
      housing.rotation.y = sign * 0.23;
      parent.add(housing);
      if (![3, 6].includes(variant)) {
        const glass = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 12), mat.metal);
        glass.scale.set(scale[0] * 0.80, scale[1] * 0.83, 0.015);
        glass.position.set(mount[0], mount[1], mount[2] - scale[2] + 0.010);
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
    const material = palette(paintOf(build.paint));
    const parent = new THREE.Group();
    parent.userData.platform = car.body.platform;
    parent.userData.fasciaProjectors = car.body.headlights.focusFascia || car.body.headlights.optics[0].prism;
    parent.userData.coat = material.paint;
    const body = new THREE.Group();
    const rise = car.tuning.rideHeight.offset;
    body.position.y = rise;
    parent.add(body);
    const form = shell(body, material, car.body, car.parts.tires.radius, rise);
    fascia(body, material, car.body, form);
    sideDetails(body, material, car.body, form);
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
      const {body: {platform, spoiler}, tuning: {rideHeight}} = resolve(current);
      const {color} = paintOf(current.paint);
      const w = paper.width;
      const h = paper.height;
      const scale = Math.min(w / (platform.length + 1), h / 2.2);
      const x = value => w / 2 + value * scale;
      const y = value => h * 0.65 - (value + rideHeight.offset) * scale;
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
        canvas.arc(x(wheelbase * sign), y(0.32 - rideHeight.offset), scale * 0.34, 0, tau);
        canvas.fill();
        canvas.fillStyle = '#748088';
        canvas.beginPath();
        canvas.arc(x(wheelbase * sign), y(0.32 - rideHeight.offset), scale * 0.223, 0, tau);
        canvas.fill();
      }
    }
    new ResizeObserver(draw).observe(host);
    return {setBuild(build) { current = build; draw(); }, setView() {}, setPartView() {}};
  }

  function studioRenderer() {
    let renderer;
    try {
      if (!window.THREE) return null;
      renderer = new THREE.WebGLRenderer({alpha: true, antialias: true, powerPreference: 'high-performance'});
    } catch {
      return null;
    }
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = studio.exposure;
    const scene = new THREE.Scene();
    try {
      scene.environment = lighting(renderer).texture;
    } catch {
      renderer.dispose();
      return null;
    }
    scene.add(new THREE.HemisphereLight('#e0edff', '#465668', 1.24));
    const key = new THREE.DirectionalLight('#fff2e2', 2.7);
    key.position.set(-3, 6, 5);
    scene.add(key);
    const edge = new THREE.DirectionalLight(studio.edge, 1.8);
    edge.position.set(4, 3, -4);
    scene.add(edge, floorShadow());
    const camera = new THREE.PerspectiveCamera(studio.fieldOfView, 1, 0.1, 38);
    return {renderer, scene, camera};
  }

  const defaultPlatform = resolve(db.defaultBuild).body.platform;
  const studioFocus = [0, studio.focusHeight, 0];

  function frameCamera(camera, platform, orbit, elevation, distance, focus) {
    const radius = distance * Math.max(1, 1.34 / camera.aspect) * Math.max(1, platform.length / defaultPlatform.length);
    const [x, y, z] = focus;
    camera.position.set(x + Math.sin(orbit) * Math.cos(elevation) * radius, y + Math.sin(elevation) * radius,
      z + Math.cos(orbit) * Math.cos(elevation) * radius);
    camera.lookAt(x, y, z);
  }

  function geometryKey(build) {
    return JSON.stringify([build.body, build.parts.wheels, build.parts.tires, build.parts.brakes, build.tuning.rideHeight]);
  }

  function photoKey(build) {
    return geometryKey(build) + ':' + build.paint;
  }

  let photoStudio;
  function capture(build) {
    if (photoStudio === undefined) photoStudio = studioRenderer();
    if (!photoStudio) return null;
    const {renderer, scene, camera} = photoStudio;
    if (renderer.getContext().isContextLost()) return null;
    const car = model(build);
    try {
      renderer.setSize(studio.captureWidth, studio.captureHeight, false);
      camera.aspect = studio.captureWidth / studio.captureHeight;
      camera.updateProjectionMatrix();
      frameCamera(camera, car.userData.platform, studio.orbit, studio.elevation, studio.distance, studioFocus);
      scene.add(car);
      renderer.render(scene, camera);
      const image = renderer.domElement.toDataURL('image/webp');
      return image === 'data:,' ? null : image;
    } finally {
      scene.remove(car);
      clearModel(car);
    }
  }

  function create(host) {
    const context = studioRenderer();
    if (!context) return schematic(host);
    const {renderer, scene, camera} = context;
    host.replaceChildren(renderer.domElement);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    let orbit = studio.orbit;
    let elevation = studio.elevation;
    let distance = studio.distance;
    let focus = studioFocus;
    let targetOrbit = orbit;
    let targetElevation = elevation;
    let targetDistance = distance;
    let targetFocus = focus;
    let frame;
    let car;
    let currentView;
    let current;
    let currentPaint;
    let grab;
    let fallback;

    function draw() {
      frame = 0;
      orbit = mix(orbit, targetOrbit, 0.19);
      elevation = mix(elevation, targetElevation, 0.19);
      distance = mix(distance, targetDistance, 0.19);
      focus = focus.map((component, i) => mix(component, targetFocus[i], 0.19));
      frameCamera(camera, car?.userData.platform ?? defaultPlatform, orbit, elevation, distance, focus);
      renderer.render(scene, camera);
      const remaining = Math.abs(orbit - targetOrbit) + Math.abs(elevation - targetElevation) +
        Math.abs(distance - targetDistance) + Math.hypot(...focus.map((component, i) => component - targetFocus[i]));
      if (remaining > 0.001) requestDraw();
    }
    function requestDraw() {
      if (!frame && !fallback) frame = requestAnimationFrame(draw);
    }
    function aim(angle, tilt, range, center) {
      targetOrbit = orbit + Math.atan2(Math.sin(angle - orbit), Math.cos(angle - orbit));
      targetElevation = tilt;
      targetDistance = range;
      targetFocus = center;
      requestDraw();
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
      targetOrbit -= (event.clientX - grab[0]) * 0.009;
      targetElevation = clamp(targetElevation + (event.clientY - grab[1]) * 0.006, 0.06, Math.max(0.69, targetElevation));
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
        const view = geometryKey(build);
        if (view === currentView) {
          if (build.paint !== currentPaint) {
            const coat = car.userData.coat;
            const paint = paintOf(build.paint);
            coat.color.set(paint.color);
            coat.metalness = paint.metalness;
            coat.roughness = paint.roughness;
            currentPaint = build.paint;
            requestDraw();
          }
          return;
        }
        currentView = view;
        currentPaint = build.paint;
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
        aim(angle, studio.elevation, studio.distance, studioFocus);
      },
      setPartView(slot) {
        const shot = slot === 'headlights' && car?.userData.fasciaProjectors ? studio.detail.lamp.projectorView : studio.partViews[slot];
        const platform = car?.userData.platform ?? defaultPlatform;
        const [x, y, z] = shot.focus;
        aim(shot.orbit, shot.elevation, shot.distance, [x * platform.width / 2, y,
          z * platform.length / 2 + (shot.followCabin ? platform.cabin : 0)]);
      },
    };
  }

  window.ApexShowroom = {create, model, clearModel, capture, photoKey};
})();
