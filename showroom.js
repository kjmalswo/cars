(() => {
  'use strict';

  const db = window.GAME_DB;
  const {showroom: studio} = db.rules;
  const {clamp, mix, resolve, paintOf, axlePositions} = window.ApexPhysics;
  const tau = Math.PI * 2;
  const smooth = (a, b, value) => {
    const u = clamp((value - a) / (b - a), 0, 1);
    return u * u * (3 - 2 * u);
  };
  const bell = (center, spread, x) => Math.exp(-(((x - center) / spread) ** 2));
  const largestTire = Object.fromEntries(['front', 'rear'].map(axle => [axle,
    Math.max(...db.parts.tires.options.map(tire => tire[axle])) / 2000]));
  const largestTireRadius = Math.max(...db.parts.tires.options.map(tire => tire.radius));

  function spline(points, x) {
    const index = points.findIndex(point => point[0] >= x);
    if (index <= 0) return points[index === 0 ? 0 : points.length - 1][1];
    const b = points[index - 1];
    const c = points[index];
    const width = c[0] - b[0];
    const t = (x - b[0]) / width;
    const delta = c[1] - b[1];
    // Preserve each panel's slope without creating an extra peak between stations.
    const slope = (a, b) => (b[1] - a[1]) / (b[0] - a[0]);
    const tangent = (a, b) => a * b > 0 ? 2 * a * b / (a + b) : 0;
    const secant = delta / width;
    const r = index > 1 ? tangent(slope(points[index - 2], b), secant) * width : delta;
    const s = index + 1 < points.length ? tangent(secant, slope(c, points[index + 1])) * width : delta;
    return b[1] + r * t + (3 * delta - 2 * r - s) * t ** 2 + (r + s - 2 * delta) * t ** 3;
  }

  // Blend neighboring tangents over a fixed span so reflections also flow through the knots.
  function fairCurve(points, station, span) {
    return (spline(points, station - span) + 4 * spline(points, station) + spline(points, station + span)) / 6;
  }

  function quarterRound(t) {
    return 1 - Math.sqrt(Math.max(0, 1 - t * t));
  }

  function skin(parent, material, sample, cols, rows) {
    const stations = Array.isArray(rows) ? rows : null;
    const length = stations ? stations.length - 1 : Math.ceil(rows);
    const columns = Math.ceil(cols);
    const vertexCount = (columns + 1) * (length + 1);
    const positions = new Float32Array(vertexCount * 3);
    const Index = vertexCount > 65535 ? Uint32Array : Uint16Array;
    const triangles = new Index(columns * length * 6);
    let triangle = 0;
    for (let j = 0; j <= length; j++) {
      const v = stations ? stations[j] : j / length;
      for (let i = 0; i <= columns; i++) {
        const a = j * (columns + 1) + i;
        positions.set(sample(i / columns, v), a * 3);
        if (i < columns && j < length) {
          const b = a + columns + 1;
          triangles[triangle++] = a;
          triangles[triangle++] = b;
          triangles[triangle++] = a + 1;
          triangles[triangle++] = b;
          triangles[triangle++] = b + 1;
          triangles[triangle++] = a + 1;
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(triangles, 1));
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

  function curvedPanel(parent, material, contour, project, holes = [], steps = Math.max(2, Math.round(studio.crossSegments / 4)), joinNormals) {
    const outline = contour.map(([x, y]) => new THREE.Vector2(x, y));
    const cutouts = holes.map(hole => hole.map(([x, y]) => new THREE.Vector2(x, y)));
    const controls = [...contour, ...holes.flat()];
    const positions = [];
    const parameters = joinNormals ? [] : null;
    const triangles = [];
    const welded = new Map();
    function vertex(x, y) {
      const key = Math.round(x * 1e8) + ':' + Math.round(y * 1e8);
      if (!welded.has(key)) {
        welded.set(key, positions.length / 3);
        positions.push(...project(x, y));
        parameters?.push(x, y);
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
    if (joinNormals) {
      const normals = geometry.getAttribute('normal');
      const normal = new THREE.Vector3();
      for (let i = 0; i < normals.count; i++) {
        normal.fromBufferAttribute(normals, i);
        joinNormals(parameters[2 * i], parameters[2 * i + 1], normal);
        normals.setXYZ(i, normal.x, normal.y, normal.z);
      }
    }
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
      archLiner: surface('#252a31', {roughness: 0.92}),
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

  function wheelhouseLayout(platform, tires, rideHeight) {
    const {coachwork, ground} = platform.form;
    const clearance = studio.sculptedBody.wheelhouse;
    const axles = axlePositions(platform);
    const lift = coachwork.lift + rideHeight;
    const tireRadius = tires.radius + clearance.tireAllowance;
    const wheels = Object.fromEntries(Object.entries(axles).map(([axle, z]) => {
      const gap = axle === 'front' ? coachwork.frontGap : coachwork.rearGap;
      const opening = tireRadius + Math.max(clearance.minGap, gap + rideHeight);
      const width = tires[axle] / 2000;
      const x = Math.min(platform.tracks[axle] / 2, platform.width / 2 - width - clearance.flareClearance);
      const shoulder = tireRadius + clearance.edgeClearance;
      const foot = shoulder + clearance.footLength;
      const hub = tires.radius - lift;
      const yAtShoulder = Math.sqrt(opening ** 2 - shoulder ** 2);
      const rise = Math.max(0, hub + yAtShoulder - ground);
      const tangent = Math.max(-3 * rise, -shoulder / yAtShoulder * clearance.footLength);
      const edgeAt = distance => {
        if (distance >= foot) return ground;
        if (distance <= shoulder) return hub + Math.sqrt(opening ** 2 - distance ** 2);
        const u = (distance - shoulder) / clearance.footLength;
        return ground + (1 - u) ** 2 * ((1 + 2 * u) * rise + u * tangent);
      };
      return [axle, {z, x, hub, width, radius:tires.radius, shoulder, foot, opening, edgeAt}];
    }));
    return {lift, wheels};
  }

  function shell(parent, material, body, wheels) {
    const {platform, hood, roof, rearFender, frontFender, frontBumper, rearBumper, door, deck, headlights} = body;
    const width = platform.width / 2;
    const length = platform.length / 2;
    const form = platform.form;
    const {sculpt, coachwork, ground, widths} = form;
    const geometry = studio.sculptedBody;
    const clearance = geometry.wheelhouse;
    const {front, rear} = wheels;
    const axleT = {front: front.z / length, rear: rear.z / length};
    const wheelAt = z => z > (front.z + rear.z) / 2 ? front : rear;
    const archHeight = z => {
      const wheel = wheelAt(z);
      return wheel.edgeAt(Math.abs(z - wheel.z));
    };
    const upperGrille = sculpt.upperGrille ?? [];
    const lowerIntakeScale = upperGrille.length ? geometry.lowerIntakeScale : 1;
    const lowerOpening = outline => outline.map(([x, y]) => [x, y * lowerIntakeScale]);
    const frontContours = [...frontOpenings(frontBumper.fascia).map(lowerOpening), ...upperGrille];
    const frontBlades = frontBumper.fascia.blades.map(lowerOpening);
    const stations = [-1, mix(-1, axleT.rear, 0.52), axleT.rear, -0.32, 0.02, 0.31, axleT.front, mix(axleT.front, 1, 0.52), 1];
    const offsets = [0.012, 0, 0.025, 0, 0, 0, 0.024, 0, 0.025];
    const panels = [rearBumper, null, rearFender, null, null, null, frontFender, null, frontBumper];
    const flare = [0, 1, 2, 3, 2.8, 0.8, 3.3];
    const tireEnvelope = {
      front: Math.min(width, platform.tracks.front / 2 + largestTire.front + clearance.flareClearance),
      rear: Math.min(width, platform.tracks.rear / 2 + largestTire.rear + clearance.flareClearance),
    };
    const sideProfile = stations.map((t, i) => {
      const panel = panels[i];
      const widening = panel?.fascia ? panel.fascia.flare * 0.30 : offsets[i] * flare[panel?.profile ?? 0];
      const normalized = width * (widths[i] + widening);
      const envelope = i === 2 ? tireEnvelope.rear : i === 6 ? tireEnvelope.front : 0;
      return [t, Math.max(normalized, envelope)];
    });
    const topProfile = stations.map((t, i) => [t, form.crown[i]]);
    const beltProfile = stations.map((t, i) => [t, form.belt[i]]);

    const clip = (direction, wheel, end, sweep, bumper) => {
      const start = Math.abs(wheel.z) + largestTireRadius + clearance.tireAllowance + clearance.edgeClearance + clearance.footLength;
      const limit = (length - start) * geometry.clipRetreatShare;
      return {direction, start, end, setback: clamp(sweep + bumper.fascia.sweep * geometry.bumperSweepShare, 0, Math.max(0, limit - end.inset))};
    };
    const nose = clip(1, front, coachwork.nose, form.frontSweep, frontBumper);
    const tail = clip(-1, rear, coachwork.tail, form.rearSweep, rearBumper);
    const sweep = (t, x, height = 1) => {
      const {direction, start, end, setback} = t > 0 ? nose : tail;
      const ratio = clamp((Math.abs(t * length) - start) / (length - start), 0, 1);
      const across = Math.abs(x);
      const around = clamp((across - end.corner) / (1 - end.corner), 0, 1);
      const round = (1 - Math.sqrt(1 - (around * geometry.cornerRoundness) ** 2)) /
        (1 - Math.sqrt(1 - geometry.cornerRoundness ** 2));
      const corner = mix(across ** 2, round, geometry.cornerBlend);
      const inset = end.inset * (1 - height) ** 3;
      return t * length - direction * ratio ** 1.5 * (setback * corner + inset);
    };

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
      shoulder(t, axleT.front, form.fenderSpread[0], form.shoulder[0], frontFender) +
      shoulder(t, axleT.rear, form.fenderSpread[1], form.shoulder[1], rearFender);
    const sections = new Map();
    const sectionAt = t => {
      let section = sections.get(t);
      if (!section) {
        const {fairing} = geometry.shoulder;
        section = {
          width: fairCurve(sideProfile, t, fairing),
          spine: fairCurve(topProfile, t, fairing),
          belt: fairCurve(beltProfile, t, fairing),
          flare: fenders(t),
        };
        sections.set(t, section);
      }
      return section;
    };
    const halfWidth = t => sectionAt(t).width;
    const cabinFront = platform.cabin + platform.cabinLength / 2;
    const {glazing, floor} = form;
    const {glass, undertray} = geometry;
    const [roofStart, roofEnd] = sculpt.roofBounds;
    const cabinCenter = t => cabinFront - t * platform.cabinLength;
    const screenSweep = t => glazing.rearWrap * smooth(roofStart, 1, t) - glazing.wrap * smooth(roofEnd, 0, t);
    const cabinZ = t => cabinCenter(t) + screenSweep(t);
    const bonnetStart = (cabinFront + geometry.bonnet.hingeOffset) / length;
    const hoodStation = t => mix(bonnetStart, 1, clamp((t - 0.38) / (1 - 0.38), 0, 1));
    const pod = headlights.factory && form.headlightFender
      ? headlights.optics.find(light => light.surface === 'hood' && light.oval)?.oval
      : null;
    const top = (t, x, offset = 0) => {
      const absoluteX = Math.abs(x);
      const roll = quarterRound(clamp((absoluteX - sculpt.rollStart) / (1 - sculpt.rollStart), 0, 1));
      const onBonnet = smooth(bonnetStart, hoodStation(0.55), t) * (1 - smooth(0.90, 1, t));
      let ridge = Math.min(hood.profile, 3) * 0.020 * bell(hoodStation(0.71), 0.25, t) *
        (1 - Math.abs(0.24 - absoluteX)) ** 16;
      if (hood.profile === 4) ridge = 0.105 * bell(hoodStation(0.60), 0.21, t) * bell(0, 0.33, absoluteX);
      if (hood.profile === 5) ridge = 0.043 * bell(hoodStation(0.73), 0.17, t) * (bell(0.38, 0.12, absoluteX) - bell(0, 0.17, absoluteX));
      if (hood.profile === 6) ridge = 0.085 * bell(hoodStation(0.69), 0.23, t) * bell(0.32, 0.09, absoluteX);
      if (hood.design) ridge = hood.design.rise * bell(hoodStation(0.65), 0.24, t) * bell(0.08, hood.design.ridgeWidth, absoluteX);
      const {width, spine, belt, flare} = sectionAt(t);
      const across = smooth(...geometry.shoulder.blend, absoluteX);
      const lip = (deck.design?.edgeLift ?? 0) * smooth(-0.77, -1, t);
      let lightArch = 0;
      if (pod) {
        const [raise, spread, span] = form.headlightFender;
        lightArch = raise * bell(pod[0], spread, absoluteX) * bell(pod[1], span, t);
      }
      const {endRadius, crown, fenderShare} = geometry.shoulder;
      const edge = quarterRound(clamp(1 - (1 - Math.abs(t)) * length / endRadius, 0, 1));
      const y = mix(spine, belt + flare * fenderShare, across) - form.edgeRound * roll -
        endRadius * edge + crown * Math.sin(Math.PI * absoluteX) ** 2 + ridge * onBonnet + lip + lightArch;
      return [width * x, y + offset, sweep(t, x)];
    };
    const rockerRise = t => {
      const {end, start} = t > 0 ? nose : tail;
      const progress = clamp((Math.abs(t) * length - start) / (length - start), 0, 1);
      return end.rise * progress ** 2;
    };
    const side = (t, u, sign, offset = 0) => {
      const edge = top(t, 1);
      const y = mix(archHeight(edge[2]) + rockerRise(t), edge[1], u);
      // Trim the bottom of the same side surface, so the wheel cutout cannot bend the panel above it.
      const base = ground + rockerRise(t);
      const elevation = clamp((y - base) / (edge[1] - base), 0, 1);
      const slot = door.design?.cut ?? [0.046, 0.063, 0.080, 0.097, 0.077, 0.109, 0.136][door.profile];
      const lateral = Math.sin(Math.PI * elevation);
      const sideCut = slot * form.pinch * geometry.shoulder.doorDepthShare * bell(-0.03, 0.32, t) * lateral ** 2;
      const crease = (form.waistCrease ?? 0) * bell(-0.06, 0.53, t) * bell(0.60 + t * 0.31, 0.081, elevation);
      let channel = 0;
      if (sculpt.sideChannel) {
        const [center, span, belt, height, slope, depth] = sculpt.sideChannel;
        channel = depth * bell(center, span, t) * bell(belt + slope * (t - center), height, elevation);
      }
      const rocker = (1 - sculpt.sillWidth) * quarterRound(1 - elevation);
      const wheel = wheelAt(edge[2]);
      const distance = Math.hypot(edge[2] - wheel.z, Math.max(0, y - wheel.hub));
      const bead = clearance.bead * bell(wheel.opening, clearance.beadWidth, distance) *
        smooth(ground, wheel.hub, y) * smooth(edge[1], edge[1] - clearance.beadWidth, y);
      const {creaseDepth, creaseDrop, creaseBlend} = geometry.shoulder;
      const beltLine = creaseDepth * bell(edge[1] - creaseDrop, creaseBlend, y) * lateral;
      const x = edge[0] * (1 - rocker) + (sculpt.flankCrown - crease - channel) * lateral ** 2 - sideCut + bead + beltLine;
      return [sign * (x + offset), y, sweep(t, sign, elevation)];
    };
    // The diffuser begins behind the rear axle and rises continuously into the bumper.
    const exitRun = (length + rear.z - rear.foot) * undertray.run;
    const diffuserRise = exitRun * Math.tan(floor.angle * Math.PI / 180);
    const floorHeight = (t, x) => {
      const ramp = clamp(1 - (1 + t) * length / exitRun, 0, 1);
      const taper = 1 - smooth(floor.span - undertray.edgeBlend, 1, Math.abs(x));
      const rise = diffuserRise * ramp ** 2 * (2 - ramp);
      return ground + mix(rockerRise(t), rise, taper);
    };
    const face = (direction, x, fraction, offset = 0) => {
      const point = top(direction, x);
      const height = clamp(fraction, 0, 1);
      const fascia = direction > 0 ? frontBumper.fascia : rearBumper.fascia;
      const {end} = direction > 0 ? nose : tail;
      const bow = end.roll + fascia.curve * geometry.bumperBowShare;
      const curve = bow * Math.sin(Math.PI * height) * (1 - x ** 4);
      const edge = side(direction, height, Math.sign(x) || 1);
      const section = 1 - (1 - sculpt.sillWidth) * quarterRound(1 - height);
      const taper = mix(point[0] * section, edge[0] * Math.abs(x), Math.abs(x) ** 6);
      return [taper, mix(floorHeight(direction, x), point[1], height), sweep(direction, x, height) + (curve + offset) * direction];
    };
    const {tangentSample: delta, seamBlend: [sideBand, topBand]} = geometry;
    const edgeNormal = new THREE.Vector3();
    const along = new THREE.Vector3();
    const across = new THREE.Vector3();
    const vertex = new THREE.Vector3();
    const tangent = (output, from, to) => output.fromArray(to).sub(vertex.fromArray(from));
    const blendNormal = (normal, weight) => {
      edgeNormal.crossVectors(along, across).normalize();
      if (edgeNormal.dot(normal) < 0) edgeNormal.negate();
      normal.lerp(edgeNormal, weight).normalize();
    };
    const capNormals = end => (x, y, normal) => {
      const inward = end * (1 - delta);
      const sideWeight = smooth(1 - sideBand, 1, Math.abs(x));
      if (sideWeight > 0) {
        const sign = Math.sign(x);
        tangent(along, side(inward, y, sign), side(end, y, sign));
        tangent(across, side(end, Math.max(0, y - delta), sign), side(end, Math.min(1, y + delta), sign));
        blendNormal(normal, sideWeight);
      }
      const topWeight = smooth(1 - topBand, 1, y) * (1 - sideWeight);
      if (topWeight > 0) {
        tangent(along, top(inward, x), top(end, x));
        tangent(across, top(end, Math.max(-1, x - delta)), top(end, Math.min(1, x + delta)));
        blendNormal(normal, topWeight);
      }
    };

    const {panelSegments: longitudinal, crossSegments: transversal, fasciaSegments} = geometry;
    const wheelStations = Object.values(wheels).flatMap(w =>
      [-w.foot, -w.shoulder, 0, w.shoulder, w.foot].map(offset => (1 + (w.z + offset) / length) / 2));
    const {cornerSamples, endRadius} = geometry.shoulder;
    const endRows = Array.from({length:cornerSamples}, (_, i) => {
      const gap = quarterRound(i / cornerSamples) * endRadius / platform.length;
      return [gap, 1 - gap];
    }).flat();
    const uniformRows = Array.from({length:2 * longitudinal + 1}, (_, i) => i / (2 * longitudinal));
    const rows = [...new Set([...uniformRows, ...wheelStations, ...endRows])]
      .sort((a, b) => a - b);
    skin(parent, material.paint, (u, v) => {
      const t = 2 * v - 1;
      const section = 3 * u;
      if (section < 1) return side(t, section, -1);
      if (section > 2) return side(t, 3 - section, 1);
      return top(t, Math.sin(Math.PI * (section - 1.5)));
    }, 3 * transversal, rows);
    for (const sign of [-1, 1]) {
      const openings = sign > 0 ? frontContours : rearBumper.fascia.diffusers;
      curvedPanel(parent, material.paint, [[-1,0],[1,0],[1,1],[-1,1]],
        (x, v) => face(sign, x, v), openings, fasciaSegments, capNormals(sign));
    }

    skin(parent, material.carbon, (u, v) => {
      const t = 2 * v - 1;
      const z = t * length;
      const wheel = wheelAt(z);
      const inset = wheel.x - wheel.width - clearance.floorTrim;
      const open = 1 - smooth(wheel.shoulder, wheel.foot, Math.abs(z - wheel.z));
      const base = halfWidth(t) * sculpt.sillWidth;
      const x = 2 * u - 1;
      const bottom = mix(base, Math.min(base, inset), open);
      return [bottom * x, floorHeight(t, x), sweep(t, x, 0)];
    }, transversal / 2, rows);

    const strakeSpan = floor.span - undertray.edgeBlend;
    for (let i = 0; i < undertray.strakes; i++) {
      const center = strakeSpan * (2 * i / (undertray.strakes - 1) - 1);
      skin(parent, material.carbon, (u, v) => {
        const t = -1 + (1 - v) * exitRun / length;
        const x = center + Math.sin(tau * u) * undertray.strakeWidth;
        const height = (1 - Math.cos(tau * u)) / 2;
        const depth = Math.min(undertray.strakeHeight, floorHeight(t, x) - ground) * smooth(0, 1, v);
        const span = halfWidth(t) * sculpt.sillWidth;
        return [span * x, floorHeight(t, x) - depth * height, sweep(t, x, 0)];
      }, studio.detail.railSides, transversal);
    }

    for (const wheel of Object.values(wheels)) {
      const from = (wheel.z - wheel.foot) / length;
      const to = (wheel.z + wheel.foot) / length;
      const archRows = rows.filter(v => v >= (1 + from) / 2 && v <= (1 + to) / 2);
      for (const sign of [-1, 1]) {
        skin(parent, material.paint, (u, v) => {
          const [x, y, z] = side(2 * v - 1, 0, sign);
          return [x - sign * clearance.edgeDepth * u, y + clearance.edgeRoll * Math.sin(Math.PI * u / 2), z];
        }, clearance.lipSegments, archRows);
        skin(parent, material.archLiner, (u, v) => {
          const [x, y, z] = side(2 * v - 1, 0, sign);
          const inner = sign * (wheel.x - wheel.width - clearance.linerDepth);
          const arch = smooth(wheel.foot, wheel.shoulder, Math.abs(z - wheel.z));
          return [mix(x - sign * clearance.edgeDepth, inner, u), y + clearance.edgeRoll + clearance.linerBend * u * arch, z];
        }, clearance.linerSegments, archRows);
        skin(parent, material.archLiner, (u, v) => {
          const [, y, z] = side(2 * v - 1, 0, sign);
          const x = sign * (wheel.x - wheel.width - clearance.linerDepth);
          const arch = smooth(wheel.foot, wheel.shoulder, Math.abs(z - wheel.z));
          return [x, mix(ground, y + clearance.edgeRoll + clearance.linerBend * arch, u), z];
        }, clearance.linerSegments, archRows);
      }
    }

    const {bonnet} = geometry;
    const [startWidth, tipWidth] = [coachwork.nose.hoodWidth, coachwork.nose.hoodTipWidth];
    const lamps = headlights.optics.filter(light => light.surface === 'hood').map(light => {
      const lens = light.oval ? ovalContour(light.oval) : light.housing;
      return {start: Math.min(...lens.map(([, t]) => t)), end: Math.max(...lens.map(([, t]) => t)),
        inner: Math.min(...lens.map(([x]) => x)) - bonnet.lampMargin};
    });
    const lidWidth = t => {
      const progress = clamp((t - bonnetStart) / (bonnet.frontStation - bonnetStart), 0, 1);
      const width = mix(startWidth, tipWidth, smooth(0.18, 1, progress));
      return lamps.reduce((edge, lamp) => {
        const fade = smooth(lamp.start - bonnet.edgeBlend, lamp.start, t) * (1 - smooth(lamp.end, lamp.end + bonnet.edgeBlend, t));
        return Math.min(edge, mix(width, lamp.inner, fade));
      }, width);
    };
    const hoodEdges = Array.from({length:bonnet.edgeSamples + 1}, (_, i) => {
      const t = mix(bonnetStart, bonnet.frontStation, i / bonnet.edgeSamples);
      const progress = i / bonnet.edgeSamples;
      const back = glazing.wrap / length * (1 - progress) ** 2;
      const station = t - back - bonnet.tipSweep * progress ** 2;
      return [lidWidth(station), station];
    });
    const lidArc = (edge, center) => Array.from({length:bonnet.edgeSamples - 1}, (_, i) => {
      const u = 1 - 2 * (i + 1) / bonnet.edgeSamples;
      return [u * edge[0], mix(center, edge[1], u * u)];
    });
    const hoodOutline = [...hoodEdges, ...lidArc(hoodEdges.at(-1), bonnet.frontStation),
      ...hoodEdges.slice().reverse().map(([x, t]) => [-x, t]), ...lidArc(hoodEdges[0], bonnetStart).reverse()];
    profiledRail(parent, material.gap, hoodOutline, (x, t, offset) => top(t, x, offset),
      [bonnet.gapRadius, bonnet.gapRadius, bonnet.clearance], true);
    const hoopEnd = mix(roofStart, roofEnd, 0.73);
    const cabinWidthProfile = [0, 0.24, 0.5, 0.72, 1].map((t, i) => [t, form.canopy[i]]);
    const cowlHeight = top(cabinCenter(0) / length, 0)[1];
    const deckHeight = top(cabinCenter(1) / length, 0)[1];
    // The roof spine has its own datum. Only its endpoints follow the hood and deck.
    const summit = form.roofLine.find(([, rise]) => rise === 1)[0];
    const roofProfile = form.roofLine.map(([t, rise]) => [
      t, mix(t <= summit ? cowlHeight : deckHeight, platform.height, rise),
    ]);
    const cabinSections = new Map();
    function cabinSection(t) {
      let section = cabinSections.get(t);
      if (section) return section;
      const station = cabinZ(t) / length;
      const rawWidth = platform.cabinWidth * spline(cabinWidthProfile, t);
      const shellWidth = halfWidth(station);
      const available = shellWidth * geometry.cabinInset;
      const soften = Math.max(0, geometry.cabinWidthBlend - Math.abs(rawWidth - available));
      const width = Math.min(rawWidth, available) - soften ** 2 / (4 * geometry.cabinWidthBlend);
      const rise = spline(form.roofLine, t);
      const height = spline(roofProfile, t) - (roof.design?.rearSlope ?? 0) * bell(0.74, 0.15, t) * geometry.roofRelief * rise;
      const sweep = screenSweep(t);
      const base = top(station, width / shellWidth)[1];
      section = {width, height, rise, sweep, base};
      cabinSections.set(t, section);
      return section;
    }
    const screenFoot = (end, x) => {
      const section = cabinSection(end);
      if (x === 1) return section.base;
      const station = (cabinCenter(end) + section.sweep * x * x) / length;
      return top(station, x * section.width / halfWidth(station))[1];
    };
    const cabin = (t, x, u, offset = 0) => {
      const section = cabinSection(t);
      const across = Math.abs(x);
      const z = cabinCenter(t) + section.sweep * x * x;
      const end = t <= summit ? 0 : 1;
      const foot = screenFoot(end, across);
      const base = u === 1 || across === 1 ? section.base :
        top(z / length, x * section.width / halfWidth(z / length))[1];
      const camber = form.roofFall * (glass.roofCrown * x ** 2 +
        (1 - glass.roofCrown) * quarterRound(clamp((across - 1 + glass.fillet) / glass.fillet, 0, 1)));
      const wrap = (foot - (end ? deckHeight : cowlHeight)) * (1 - section.rise);
      const bubble = roof.profile === 1
        ? (roof.design?.bubbles ?? 0.028) * bell(0.50, 0.24, t) * bell(0.55, 0.24, across) * geometry.roofRelief * section.rise
        : 0;
      const crown = section.height + wrap - camber * section.rise + bubble;
      const tumble = mix(1, form.shoulderTaper, section.rise);
      const bow = glass.paneCurve * section.rise * Math.sin(Math.PI * u);
      return [x * (section.width * mix(1, tumble, u) + bow), mix(base, crown, u) + offset, z];
    };

    const cabinCap = (front, rear, surface, span = () => 1, offset = 0) =>
      skin(parent, surface, (u, v) => cabin(mix(front, rear, v), (u * 2 - 1) * span(v), 1, offset),
        transversal, Math.ceil(longitudinal * (rear - front)));
    const glazedCap = (front, rear, widthAtBase, widthAtRoof, surface) => {
      const span = v => mix(widthAtBase, widthAtRoof, v) +
        glass.pillarWrap * Math.sin(Math.PI * v) / 2;
      cabinCap(front, rear, surface, span);
      for (const sign of [-1, 1]) {
        skin(parent, material.paint, (u, v) => cabin(mix(front, rear, v), sign * mix(span(v), 1, u), 1),
          transversal / 4, Math.ceil(longitudinal * (rear - front)));
        const rail = Array.from({length: transversal + 1}, (_, i) => {
          const v = i / transversal;
          return cabin(mix(front, rear, v), sign * span(v), 1, geometry.glassOffset);
        });
        piping(parent, material.carbon, rail, geometry.windowSeal);
      }
    };
    const [windscreenBase, windscreenTop, backlightTop, backlightBase] = sculpt.glassWidths;
    glazedCap(0, roofStart, windscreenBase, windscreenTop, material.window);
    if (roof.profile === 4) {
      cabinCap(roofStart, hoopEnd, material.carbon);
      cabinCap(hoopEnd, roofEnd, material.paint);
    } else if ([2, 5].includes(roof.profile)) {
      glazedCap(roofStart, roofEnd, windscreenTop, backlightTop, material.window);
    } else {
      const surface = roof.fabric ? material.archLiner : [3, 6].includes(roof.profile) || roof.design?.carbon ? material.carbon : material.paint;
      cabinCap(roofStart, roofEnd, surface);
      if (roof.profile === 3) cabinCap(roofStart, roofEnd, material.paint, () => 0.88, geometry.glassOffset);
    }
    glazedCap(roofEnd, 1, backlightTop, backlightBase, material.window);
    if (sculpt.roofScoop) roofIntake(parent, material, cabin, geometry, sculpt.roofScoop);
    if (sculpt.buttresses) flyingButtresses(parent, material, top, cabin, geometry, sculpt.buttresses);
    if (roof.profile === 6) {
      for (const sign of [-1, 1]) skin(parent, material.paint, (u, v) => {
        const t = mix(roofStart + 0.02, roofEnd + 0.05, v);
        return cabin(t, sign * mix(0.51, 0.60, u), 1, 0.010 + 0.058 * geometry.roofRelief * Math.sin(v * Math.PI) * Math.sin(u * Math.PI));
      }, 10, 36);
    }

    const glassFront = sculpt.glass[0][0];
    const glassRear = sculpt.glass.at(-1)[0];
    const posts = [[glassFront, glassFront, 0], ...sculpt.pillars, [glassRear, glassRear, 0]];
    for (const sign of [-1, 1]) {
      skin(parent, material.paint, (u, v) => cabin(sign > 0 ? v : 1 - v, sign, u), transversal, longitudinal);
      const windowPoint = (t, height) => {
        const base = cabinSection(t).base;
        const top = cabin(t, sign, 1)[1];
        const depth = Math.max(top - base, geometry.glassOffset);
        const run = (t - glassFront) / (glassRear - glassFront);
        const sill = mix(...glazing.belt, run) + glazing.kick * smooth(roofEnd, glassRear, t);
        const rail = mix(glass.railDepth, glass.quarterDepth, smooth(roofEnd, glassRear, t));
        const upper = Math.max(base, top - rail);
        const lower = Math.max(sill, base + glass.strutGap);
        const radius = glass.sillRadius / platform.cabinLength;
        const fade = smooth(0, radius, Math.min(t - glassFront, glassRear - t));
        const low = Math.min(upper, lower);
        const y = mix(low, upper, mix(0.5, height, fade));
        const point = cabin(t, sign, clamp((y - base) / depth, 0, 1));
        point[0] += sign * geometry.glassOffset;
        return point;
      };
      for (const [foot, head, width] of sculpt.pillars) {
        skin(parent, material.carbon, (u, v) => {
          const t = mix(foot, head, u) + (v - 0.5) * width;
          const point = windowPoint(t, u);
          point[0] -= sign * glass.postInset;
          return point;
        }, transversal / 2, studio.detail.bevelSteps);
      }
      for (const [i, [rearBase, rearTop, rearWidth]] of posts.slice(1).entries()) {
        const [frontBase, frontTop, frontWidth] = posts[i];
        const point = (u, v) => windowPoint(
          mix(mix(frontBase, frontTop, u) + frontWidth / 2, mix(rearBase, rearTop, u) - rearWidth / 2, v), u);
        const rows = Math.ceil(longitudinal * (rearBase - frontBase));
        skin(parent, material.window, (u, v) => point(u, sign > 0 ? v : 1 - v), transversal / 2, rows);
        const trimSamples = Math.ceil(rows / 2);
        const edge = Array.from({length: trimSamples + 1}, (_, j) => j / trimSamples);
        const postSamples = edge.slice(1, -1);
        const topEdge = edge.map(v => point(1, v));
        const bottomEdge = edge.reverse().map(v => point(0, v));
        if (rearWidth === 0) bottomEdge.shift();
        if (frontWidth === 0) bottomEdge.pop();
        const backEdge = rearWidth ? postSamples.map(u => point(1 - u, 1)) : [];
        const frontEdge = frontWidth ? postSamples.map(u => point(u, 0)) : [];
        piping(parent, material.carbon, [...topEdge, ...backEdge, ...bottomEdge, ...frontEdge], geometry.windowSeal, true);
      }
    }
    const roofEdges = roof.profile === 4 ? [roofStart, hoopEnd, roofEnd] : [roofStart, roofEnd];
    for (const edge of roofEdges) {
      const trim = Array.from({length: transversal + 1}, (_, i) => cabin(edge, 2 * i / transversal - 1, 1, geometry.glassOffset));
      piping(parent, material.carbon, trim, geometry.windowSeal);
    }

    const {deckSeam} = geometry;
    const [forwardWidth, backWidth] = deckSeam.widths[form.closure];
    const [start, end] = deckSeam.run.map(ratio => mix(cabinCenter(1) / length, -1, ratio));
    const outline = roundedContour([[-forwardWidth, start], [forwardWidth, start], [backWidth, end], [-backWidth, end]]);
    const deckTop = (x, t, offset = geometry.glassOffset) => top(t, x, offset);
    const exposedEngineDeck = form.closure === 'engineDeck';
    if (deck.profile === 3) curvedPanel(parent, material.carbon, outline, deckTop);
    if (deck.profile === 1 && exposedEngineDeck) {
      const glazedPanel = insetContour(outline, 0.75);
      curvedPanel(parent, material.window, glazedPanel, (x, t) => deckTop(x, t, geometry.glassOffset * 2));
    }
    profiledRail(parent, material.gap, outline, deckTop,
      [deckSeam.radius, deckSeam.radius, geometry.glassOffset], true);
    if (deck.profile === 2) {
      const count = deck.design?.vents ?? (deck.profile === 2 ? 7 : 4);
      for (let i = 0; i < count; i++) {
        const t = mix(start, end, (i + 1) / (count + 1));
        const span = deck.design?.width ?? forwardWidth * 0.89;
        const fin = Array.from({length: 13}, (_, n) => deckTop((n / 6 - 1) * span, t));
        piping(parent, material.carbon, fin, deck.profile === 2 ? 0.014 : 0.009);
      }
    }
    if ([5, 6].includes(deck.profile)) {
      const materialForDeck = deck.profile === 5 ? material.window : material.paint;
      for (const sign of [-1, 1]) skin(parent, materialForDeck, (u, v) => {
        const t = mix(start, end, v);
        const x = sign * mix(0.23, forwardWidth * 0.89, u);
        const rise = deck.profile === 6 ? 0.048 * Math.sin(Math.PI * v) * Math.sin(Math.PI * u) : 0.007;
        return deckTop(x, t, geometry.glassOffset + rise);
      }, transversal, Math.ceil(longitudinal / 3));
    }
    const hatchRoof = form.closure === 'hatch' ? (x, t, offset) => cabin(roofEnd + t, x, 1, offset) : null;
    return {top, side, face, width, length, wheels, axleT, halfWidth, cabin, cabinZ, hoodStation, lidWidth, frontContours, frontBlades, hatchRoof};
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
    const cornerCount = fascia.corners.length ? 2 : 0;
    for (const [i, outline] of frontContours.entries()) {
      const isCorner = i >= fascia.mouths.length && i < fascia.mouths.length + cornerCount;
      const profile = isCorner ? grille.ductProfile ?? grille.profile : grille.profile;
      intake(parent, mat, outline, face, profile, .067);
    }
    for (const blade of frontBlades) {
      piping(parent, mat.carbon, blade.map(([x, y]) => face(x, y, -.022)), .008);
    }
    const {lipDepth, lipRear} = studio.sculptedBody.undertray;
    skin(parent, mat.carbon, (u, v) => {
      const x = u * 2 - 1;
      const taper = 1 - x ** 4;
      const edge = face(x, 0, mix(-lipRear, fascia.lip, (1 + Math.cos(tau * v)) / 2) * taper);
      edge[1] += lipDepth * Math.sin(tau * v) * taper;
      return edge;
    }, studio.sculptedBody.crossSegments, studio.detail.railSides);
  }

  function rearDetails(parent, mat, fascia, face) {
    const depth = .061;
    const [center, corner, offset] = studio.sculptedBody.undertray.apron;
    skin(parent, mat.carbon, (u, v) => {
      const x = u * 2 - 1;
      return face(x, v * mix(center, corner, x * x), offset * (1 - x ** 4));
    }, studio.sculptedBody.crossSegments, studio.detail.railSides);
    if (fascia.plate?.length) {
      profiledPanel(parent, mat.carbon, mat.paint, roundedContour(fascia.plate), face, [-.004, .004, .92]);
    }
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
    const {face, top, hoodStation, lidWidth} = form;
    const {frontBumper, rearBumper, headlights, taillights, grille, hood} = body;
    const front = (x, y, offset = 0.012) => face(1, x, y, offset);
    const rear = (x, y, offset = 0.012) => face(-1, x, y, offset);
    frontDetails(parent, mat, frontBumper.fascia, front, grille, form);

    if (hood.profile === 5 && !hood.design) {
      const duct = [[-0.24, 0.79], [-0.17, 0.65], [0.075, 0.62], [0.18, 0.53], [0.27, 0.56],
        [0.24, 0.67], [0.10, 0.72], [-0.10, 0.75], [-0.15, 0.82]];
      curvedPanel(parent, mat.gap, duct, (x, t) => top(hoodStation(t), x, 0.017));
      piping(parent, mat.rim, duct.map(([x, t]) => top(hoodStation(t), x, 0.020)), 0.005, true);
    }
    for (const sign of [-1, 1]) {
      const atFront = (x, y, offset) => front(x * sign, y, offset);
      const lensAt = (x, t, offset = 0.014) => top(t, x * sign, offset);
      fittedOptics(parent, mat, headlights.optics, mat.pale, name => name === 'face' ? atFront : lensAt);
      if (hood.profile > 0) {
        const atHood = (x, t, offset = 0.006) => {
          const station = hoodStation(t);
          return top(station, sign * Math.min(x, lidWidth(station) * 0.91), offset);
        };
        if (hood.design?.duct) {
          curvedPanel(parent, mat.gap, hood.design.duct, (x, t) => atHood(x, t, 0.010));
          piping(parent, mat.carbon, hood.design.duct.map(([x,t]) => atHood(x,t, 0.013)), 0.006, true);
        } else if (hood.profile === 2 || hood.profile === 3) {
          const vent = [[0.23, 0.47], [0.41, 0.49], [0.49, 0.64], [0.38, 0.69], [0.22, 0.58]];
          curvedPanel(parent, mat.gap, vent, (x, y) => atHood(x, y, 0.022));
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
    const {top, width, length, halfWidth, hatchRoof} = form;
    const details = studio.detail.spoiler;
    if (profile === 1) {
      closedFoil(parent, mat.paint, details.duckThickness, (u, v, h) => {
        const span = (u * 2 - 1) * 0.91;
        if (hatchRoof) {
          const [x, y, z] = hatchRoof(span, -0.021, 0.008 + h);
          return [x, y + v * 0.024, z - v * 0.129];
        }
        const [x, y, z] = top(mix(-0.878, -0.994, v), span);
        return [x, y + v * 0.033 + 0.008 + h, z - v * 0.011];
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

  function doorPanels(parent, mat, body, form, sign) {
    const {platform, door} = body;
    const {side, top, cabin, cabinZ, length, wheels} = form;
    const {sculpt, ground, coachwork} = platform.form;
    const {panels, handle: handleProfile} = studio.detail.door;
    const {hingeReach, hingeRake, centerRake, quarterReach, sill, handleInset} = coachwork.door ?? coachwork.coupe;
    const rearStation = sculpt.doorStations[0];
    const frontStation = sculpt.doorStations.at(-1);
    const centerStation = sculpt.doorStations[1];
    const sillY = ground + sill;
    const lowerFront = wheels.front.z - wheels.front.foot - panels.sillStop;
    const lowerRear = wheels.rear.z + wheels.rear.foot + panels.sillStop;
    const hingeTop = Math.min(cabinZ(frontStation) + hingeReach, lowerFront + hingeRake);
    const rearTop = cabinZ(rearStation) - quarterReach;
    const latch = coachwork.door ? lowerRear : Math.max(lowerRear, rearTop + panels.coupeRake);
    const doorSurface = (z, height, offset = panels.surfaceOffset) => {
      const t = z / length;
      const lower = side(t, 0, sign)[1];
      const upper = top(t, sign)[1];
      const y = mix(sillY, upper, height);
      return side(t, clamp((y - lower) / (upper - lower), 0, 1), sign, offset);
    };
    const hinge = u => mix(Math.min(lowerFront, hingeTop + hingeRake), hingeTop, u);
    const center = u => cabinZ(centerStation) + centerRake * (1 - u);
    const quarter = u => {
      const z = mix(latch, rearTop, smooth(0, 1, u));
      const y = mix(sillY, side(z / length, 1, sign)[1], u);
      const wheel = wheels.rear;
      const openRadius = wheel.opening + panels.wheelClearance;
      if (y >= wheel.hub + openRadius) return z;
      const arc = Math.sqrt(Math.max(0, openRadius ** 2 - (y - wheel.hub) ** 2));
      return Math.max(z, wheel.z + arc);
    };
    const samples = Array.from({length:panels.lineSamples + 1}, (_, i) => i / panels.lineSamples);
    piping(parent, mat.gap, samples.map(u => doorSurface(mix(quarter(0), hinge(0), u), 0)), panels.seamRadius);
    const boundaries = [[hinge, frontStation], [quarter, rearStation]];
    if (coachwork.door) boundaries.push([center, centerStation]);
    for (const [boundary, station] of boundaries) {
      const seam = samples.map(u => doorSurface(boundary(u), u));
      const edge = top(boundary(1) / length, sign);
      const base = cabin(station, sign, 0);
      const cabinWidth = Math.abs(base[0] / top(cabinZ(station) / length, sign)[0]);
      const shoulder = samples.slice(1).map(u =>
        top(mix(boundary(1), cabinZ(station), u) / length, sign * mix(1, cabinWidth, u), panels.surfaceOffset));
      seam[seam.length - 1] = [edge[0], edge[1] + panels.surfaceOffset, edge[2]];
      piping(parent, mat.gap, [...seam, ...shoulder], panels.seamRadius);
    }
    const [handleWidth, handleHeight] = panels.handleSize;
    for (const boundary of coachwork.door ? [quarter, center] : [quarter]) {
      const y = 0.84;
      const z = boundary(y) + handleInset;
      const halfHeight = handleHeight / (2 * (side(z / length, 1, sign)[1] - sillY));
      const outline = roundedContour([[z - handleWidth / 2, y - halfHeight], [z + handleWidth / 2, y - halfHeight],
        [z + handleWidth / 2, y + halfHeight], [z - handleWidth / 2, y + halfHeight]]);
      profiledPanel(parent, door.design?.lineShift > 0 ? mat.paint : mat.rim, mat.gap, outline, doorSurface, handleProfile);
    }
    const trailingEdge = coachwork.door ? center : quarter;
    return (t, u, offset) => doorSurface(mix(trailingEdge(u), hinge(u), (t + 0.48) / 0.922), u, offset);
  }

  function sideDetails(parent, mat, body, form) {
    const {door, mirror, skirt, frontFender, rearFender, platform} = body;
    const {side, top, axleT, length, wheels} = form;
    const doorStyle = studio.detail.door;
    for (const sign of [-1, 1]) {
      const at = (t, u, offset = 0.012) => side(t, u, sign, offset);
      const isFourDoor = Boolean(platform.form.coachwork.door);
      const frontDoor = doorPanels(parent, mat, body, form, sign);
      const [ductLength, ductHeight] = studio.sculptedBody.roadCarDuctScale;
      const ductAt = platform.form.closure === 'engineDeck' ? frontDoor : (t, u, offset) =>
        frontDoor(mix(-0.31, t, ductLength), mix(0.62, u, ductHeight), offset);
      if (door.intake) {
        const {outline, vanes, paintEdge} = door.intake;
        const boundary = roundedContour(outline);
        profiledPanel(parent, mat.gap, paintEdge ? mat.paint : mat.carbon, boundary, at, doorStyle.scoop);
        for (const vane of vanes ?? []) {
          profiledRail(parent, paintEdge ? mat.paint : mat.rim, vane, at, doorStyle.intakeVane);
        }
      } else if (isFourDoor && door.profile === 1) {
        profiledRail(parent, mat.paint, [[-0.44, 0.72], [-0.24, 0.75], [0.03, 0.77], [0.36, 0.76]],
          frontDoor, [0.008, 0.003, 0.008]);
      } else if (door.profile > 0 && door.profile < 4) {
        const scoop = [[-0.447, 0.76], [-0.383, 0.87 - door.profile * 0.018], [0.105 - 0.07 * door.profile, 0.45],
          [-0.221, 0.28], [-0.399, 0.31]];
        const place = (t, u, z) => ductAt(t, u, z + (door.profile === 3 ? 0.015 : 0));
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
      const skirtRanges = skirt.profile === 6 ? [[0, 0.19], [0.27, 0.42], [0.50, 0.65], [0.73, 1]] : [[0, 1]];
      for (const [from, to] of skirtRanges) skin(parent, skirt.profile === 0 ? mat.paint : mat.carbon, (u, v) => {
        const ratio = mix(from, to, v);
        const t = mix(wheels.rear.z + wheels.rear.foot, wheels.front.z - wheels.front.foot, ratio) / length;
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

      for (const [fender, location] of [[frontFender, axleT.front], [rearFender, axleT.rear]]) {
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

      const anchor = at(form.cabinZ(platform.form.sculpt.doorStations.at(-1)) / length, 0.97);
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

  function wheel(parent, material, car, {z, x, radius, width}, sign) {
    const {wheels, brakes} = car.parts;
    const rim = wheels.diameter * 0.0254 / 2;
    const group = new THREE.Group();
    group.rotation.y = sign * Math.PI / 2;
    group.position.set(sign * x, radius, z);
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
    const {factory} = car.body.platform.form;
    for (const [slot, part] of Object.entries(car.body)) {
      if (part.factory && factory[slot]) car.body[slot] = {...part, ...factory[slot]};
    }
    if (car.parts.wheels.factory) car.parts.wheels = {...car.parts.wheels, ...factory.wheels};
    const material = palette(paintOf(build.paint));
    const parent = new THREE.Group();
    parent.userData.platform = car.body.platform;
    parent.userData.fasciaProjectors = car.body.headlights.focusFascia || car.body.headlights.optics[0].prism;
    parent.userData.coat = material.paint;
    const body = new THREE.Group();
    const {lift, wheels} = wheelhouseLayout(car.body.platform, car.parts.tires, car.tuning.rideHeight.offset);
    body.position.y = lift;
    parent.add(body);
    const form = shell(body, material, car.body, wheels);
    fascia(body, material, car.body, form);
    sideDetails(body, material, car.body, form);
    for (const fit of Object.values(wheels)) {
      for (const sign of [-1, 1]) wheel(parent, material, car, fit, sign);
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
      const {body: {platform, spoiler}, parts: {tires, wheels: rim}, tuning: {rideHeight}} = resolve(current);
      const {color} = paintOf(current.paint);
      const w = paper.width;
      const h = paper.height;
      const scale = Math.min(w / (platform.length + 1), h / 2.2);
      const x = value => w / 2 + value * scale;
      const {lift, wheels} = wheelhouseLayout(platform, tires, rideHeight.offset);
      const y = value => h * 0.65 - (value + lift) * scale;
      const front = platform.length / 2;
      const cabinZ = t => platform.cabin + (0.5 - t) * platform.cabinLength;
      const {belt} = platform.form;
      const beltLine = [[-1, belt[0]], [wheels.rear.z / front, belt[2]], [0, belt[4]],
        [wheels.front.z / front, belt[6]], [1, belt[8]]];
      const cabinY = (t, height) => mix(spline(beltLine, cabinZ(t) / front), platform.height, height);
      const gradient = canvas.createLinearGradient(0, y(platform.height), 0, y(0));
      gradient.addColorStop(0, '#eef2f6');
      gradient.addColorStop(0.38, color);
      gradient.addColorStop(1, '#131b24');
      canvas.fillStyle = gradient;
      canvas.beginPath();
      canvas.moveTo(x(-front), y(0.24));
      canvas.lineTo(x(-front + 0.08), y(platform.tailHeight));
      for (const [t, height] of platform.form.roofLine.slice().reverse()) canvas.lineTo(x(cabinZ(t)), y(cabinY(t, height)));
      canvas.quadraticCurveTo(x(front - 0.1), y(platform.form.crown.at(-1)), x(front), y(0.39));
      canvas.lineTo(x(front), y(0.22));
      canvas.closePath();
      canvas.fill();
      canvas.fillStyle = '#16222b';
      canvas.beginPath();
      const {glass} = platform.form.sculpt;
      const pane = (t, height) => [x(cabinZ(t)), y(cabinY(t, height * spline(platform.form.roofLine, t)))];
      canvas.moveTo(...pane(glass[0][0], glass[0][2]));
      for (const [t, , height] of glass) canvas.lineTo(...pane(t, height));
      for (const [t, height] of glass.slice().reverse()) canvas.lineTo(...pane(t, height));
      canvas.closePath();
      canvas.fill();
      if (spoiler.profile > 1) canvas.fillRect(x(-front - 0.05), y(platform.tailHeight + 0.09 * spoiler.profile), scale * 0.49, scale * 0.047);
      for (const {z, hub, radius} of Object.values(wheels)) {
        canvas.fillStyle = '#080c10';
        canvas.beginPath();
        canvas.arc(x(z), y(hub), scale * radius, 0, tau);
        canvas.fill();
        canvas.fillStyle = '#748088';
        canvas.beginPath();
        canvas.arc(x(z), y(hub), scale * rim.diameter * 0.0254 / 2, 0, tau);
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
