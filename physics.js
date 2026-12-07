(() => {
  'use strict';

  const db = window.GAME_DB;
  const {physics: p} = db.rules;
  const groups = ['parts', 'body', 'tuning'];
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const mix = (a, b, amount) => a + (b - a) * amount;

  function option(group, slot, id) {
    const replacements = db.compatibility.platformReplacements;
    const currentId = group === 'body' && slot === 'platform' && Object.hasOwn(replacements, id) ? replacements[id] : id;
    return db[group][slot].options.find(item => item.id === currentId);
  }

  function paintOf(value) {
    const id = typeof value === 'string' ? value.toLowerCase() : '';
    const preset = db.paints.find(paint => paint.id === id || paint.color === id);
    if (preset) return preset;
    if (/^#[0-9a-f]{6}$/.test(id)) return {...db.customPaint, id, color: id, name: id.toUpperCase()};
    return db.paints.find(paint => paint.id === db.defaultBuild.paint);
  }

  function fromDefaults(input = {}) {
    input ??= {};
    const build = {};
    build.name = typeof input.name === 'string' && input.name.trim()
      ? input.name.trim().slice(0, db.rules.nameLimit) : db.defaultBuild.name;
    for (const group of groups) {
      build[group] = Object.fromEntries(Object.keys(db[group]).map(slot => [
        slot, option(group, slot, input[group]?.[slot])?.id ?? db.defaultBuild[group][slot],
      ]));
    }
    build.paint = paintOf(input.paint).id;
    build.group = db.garage.groups.find(group => group.id === input.group)?.id ?? db.defaultBuild.group;
    return build;
  }

  function signature(build) {
    return JSON.stringify(groups.map(group => Object.keys(db[group]).map(slot => build[group][slot])));
  }

  function resolve(build) {
    return Object.fromEntries(groups.map(group => [
      group, Object.fromEntries(Object.keys(db[group]).map(slot => [slot, option(group, slot, build[group][slot])])),
    ]));
  }

  function price(build) {
    const selected = resolve(build);
    return Object.values(selected).flatMap(Object.values).reduce((sum, part) => sum + part.price, 0);
  }

  function engineFitment(platform, engine) {
    if (!engine.bay) return null;
    const [length, width] = db.compatibility.engineBays[platform.id];
    if (engine.bay[0] > length || engine.bay[1] > width) return {key: 'engine', engine: engine.name};
    return null;
  }

  function fitment(build) {
    const {body: {platform}, parts: {engine, brakes, tires, wheels}} = resolve(build);
    const engineIssue = engineFitment(platform, engine);
    if (engineIssue) return engineIssue;
    if (wheels.diameter < brakes.minWheel) {
      return {key: 'rotor', part: brakes.name, size: brakes.minWheel};
    }
    if (tires.front > wheels.front * db.compatibility.tireRimScale ||
        tires.rear > wheels.rear * db.compatibility.tireRimScale) {
      return {key: 'tire', part: tires.name};
    }
    return null;
  }

  function torqueAt(engine, rpm) {
    const curve = engine.torque;
    const end = curve.findIndex(point => point[0] >= rpm);
    if (end < 0) return curve.at(-1)[1];
    if (end === 0) return curve[0][1];
    const [startRpm, startTorque] = curve[end - 1];
    const [endRpm, endTorque] = curve[end];
    return mix(startTorque, endTorque, (rpm - startRpm) / (endRpm - startRpm));
  }

  function breathing(part, engine, revFraction) {
    const {airflow} = p;
    const missingFlow = Math.max(0, engine.load - part.flow);
    const oversizedFlow = Math.max(0, part.flow - engine.load);
    return mix(part.low, part.high, revFraction) -
      missingFlow * revFraction ** 2 * airflow.restriction -
      oversizedFlow * (1 - revFraction) ** 2 * airflow.oversize;
  }

  function driveTorque(car, rpm) {
    const {engine, intake, exhaust} = car.parts;
    const fraction = rpm / engine.redline;
    return torqueAt(engine, rpm) *
      (1 + breathing(intake, engine, fraction) + breathing(exhaust, engine, fraction) * p.airflow.exhaustShare);
  }

  function driveShare(platform, setting) {
    return setting?.front ?? platform.awd;
  }

  function axlePositions(platform) {
    const front = platform.length / 2 - platform.frontOverhang;
    return {front, rear: front - platform.wheelbase};
  }

  function vehicle(build) {
    const {parts, body, tuning} = resolve(build);
    const {platform} = body;
    const {engine, gearbox, suspension, brakes, wheels, tires} = parts;
    const {rideHeight, torqueSplit} = tuning;
    const frontDriveShare = driveShare(platform, torqueSplit);
    const addedFrontDrive = platform.awd === 0 && frontDriveShare > 0;
    const addedMass = addedFrontDrive ? p.drivetrain.frontAxleMass : 0;
    const driveLoss = platform.awd * p.chassis.awdLoss + (addedFrontDrive ? p.drivetrain.addedLoss : 0);
    const equipment = Object.entries({...parts, ...body}).filter(([key]) => key !== 'platform');
    const staticMass = equipment.reduce((sum, [, part]) => sum + (part.mass ?? 0), platform.mass + addedMass);
    const frontMass = equipment.reduce((sum, [key, part]) => {
      const share = key === 'engine' ? platform.engineFront : p.massDistribution[key] ?? platform.front;
      return sum + (part.mass ?? 0) * share;
    }, platform.mass * platform.front + addedMass * p.drivetrain.frontMassShare);
    const frontal = frontMass / staticMass;
    const chassis = p.chassis;
    const engineOffset = (platform.engineFront - frontal) * platform.wheelbase;
    const yawInertia = (staticMass - engine.mass) * (platform.wheelbase ** 2 * chassis.yawWheelbaseShare +
      platform.width ** 2 * chassis.yawWidthShare) + engine.mass * (engineOffset ** 2 + engine.radiusOfGyration ** 2);
    const aero = (key, base = 0) => equipment.reduce((sum, [, part]) => sum + (part[key] ?? 0), base);
    const rotatingMass = (wheels.mass * wheels.inertia + tires.mass) * p.rotatingWheelFactor;
    const car = {
      parts, body, tuning, staticMass, frontal, rotatingMass, yawInertia, frontDriveShare,
      cg: platform.cg + (engine.cg ?? 0) + suspension.cg + (body.roof.cg ?? 0) + rideHeight.offset * p.chassis.rideCgShare,
      drag: aero('drag', platform.drag) + wheels.aero + rideHeight.drag +
        (tires.front + tires.rear - p.airflow.referenceWidth) * p.airflow.tireDrag,
      frontDownforce: aero('dfFront', platform.dfFront) + rideHeight.dfFront,
      rearDownforce: aero('dfRear', platform.dfRear) + rideHeight.dfRear,
      brakeCooling: brakes.cooling * (1 + aero('cooling')),
      fuelStart: p.fuelLoad * p.fuelDensity,
      finalRatio: gearbox.final * tuning.finalDrive.factor,
      efficiency: gearbox.efficiency * (1 - driveLoss),
      unsprungMass: brakes.mass + wheels.mass + tires.mass,
      rolling: p.rollingResistance * (tires.rolling + tuning.pressure.rolling + tuning.toe.rolling),
    };
    let power = 0;
    for (let i = 0; i <= p.trackSections; i++) {
      const rpm = mix(engine.idle, engine.redline, i / p.trackSections);
      power = Math.max(power, driveTorque(car, rpm) * rpm * p.rpmToRad);
    }
    car.power = power / p.wattsPerPS;
    return car;
  }

  function worldTrack(definition) {
    const {points} = definition;
    const dense = [];
    let previous;
    let length = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[(i + points.length - 1) % points.length];
      const b = points[i];
      const c = points[(i + 1) % points.length];
      const d = points[(i + 2) % points.length];
      for (let j = 0; j < p.trackSections; j++) {
        const t = j / p.trackSections;
        const point = b.map((value, axis) => {
          const v0 = (c[axis] - a[axis]) / 2;
          const v1 = (d[axis] - value) / 2;
          const delta = c[axis] - value;
          return value + v0 * t + (3 * delta - 2 * v0 - v1) * t ** 2 + (v0 + v1 - 2 * delta) * t ** 3;
        });
        if (previous) length += Math.hypot(...point.map((value, axis) => value - previous[axis]));
        dense.push({point, length});
        previous = point;
      }
    }
    length += Math.hypot(...points[0].map((value, axis) => value - previous[axis]));
    dense.push({point: points[0], length});

    const count = Math.ceil(length / p.sampleMeters);
    const step = length / count;
    const rows = [];
    let source = 0;
    for (let i = 0; i < count; i++) {
      const distance = i * step;
      while (dense[source + 1].length < distance) source++;
      const a = dense[source];
      const b = dense[source + 1];
      const t = (distance - a.length) / (b.length - a.length);
      const [x, y, z] = a.point.map((value, axis) => mix(value, b.point[axis], t));
      rows.push({distance, x, y, z});
    }
    const signedCurvature = rows.map((row, i) => {
      const before = rows[(i + count - 1) % count];
      const after = rows[(i + 1) % count];
      const ax = row.x - before.x;
      const ay = row.y - before.y;
      const bx = after.x - row.x;
      const by = after.y - row.y;
      row.grade = clamp((after.z - before.z) / (2 * step), -p.maxGrade, p.maxGrade);
      return 2 * (ax * by - ay * bx) / (Math.hypot(ax, ay) * Math.hypot(bx, by) * Math.hypot(ax + bx, ay + by));
    });
    const transitionSpan = Math.max(1, Math.round(p.chassis.turnTransitionMeters / step));
    rows.forEach((row, i) => {
      const entering = signedCurvature[(i + count - transitionSpan) % count];
      const leaving = signedCurvature[(i + transitionSpan) % count];
      row.curvature = Math.abs(signedCurvature[i]);
      row.yawGradient = Math.sign(signedCurvature[i]) * (leaving - entering) / (2 * transitionSpan * step);
    });
    return {...definition, rows, length, step};
  }

  function wheelForce(norm, transfer, mu, width, rim) {
    const outside = (norm + transfer) / 2;
    const inside = (norm - transfer) / 2;
    const {chassis} = p;
    const support = 1 - clamp(Math.abs(width / rim - chassis.referenceRimRatio) *
      chassis.rimSupportScale, 0, chassis.rimSupportLimit);
    const reference = p.referenceTireLoad * (width / chassis.widthReference) ** chassis.widthPower;
    const force = load => load <= 0 ? 0 : load * (reference / load) ** p.weightSensitivity;
    return mu * support * (force(outside) + force(inside));
  }

  function gripForces(car, track, row, speed, mass, temperature) {
    const {suspension, tires, wheels, steering} = car.parts;
    const {camber, pressure, rideHeight, antiRoll, toe, damper, differential, esc} = car.tuning;
    const {chassis} = p;
    const trackWidth = car.body.platform.trackWidth;
    const dynamicAir = p.airDensity * speed ** 2 * p.dragShare;
    const frontNormal = mass * p.gravity * car.frontal + dynamicAir * car.frontDownforce;
    const rearNormal = mass * p.gravity * (1 - car.frontal) + dynamicAir * car.rearDownforce;
    const lateralLoad = mass * speed ** 2 * row.curvature;
    const transfer = lateralLoad * car.cg / trackWidth;
    const effectiveTemp = clamp(1 - (temperature - tires.optimum) ** 2 * p.tireTempPenalty, p.minTemperatureGrip, 1);
    const bumpLoss = chassis.roughPenalty * track.roughness * Math.max(0,
      Math.max(0, suspension.stiffness * (1 + damper.compression) - chassis.referenceStroke) * chassis.stiffnessLoss +
      Math.max(0, chassis.referenceDamping - suspension.damping * (1 + damper.rebound)) * chassis.dampingLoss +
      Math.max(0, chassis.referenceCompliance - tires.compliance - pressure.compliance) +
      Math.max(0, car.unsprungMass - chassis.referenceUnsprung) * chassis.unsprungPenalty +
      rideHeight.bumpLoss + antiRoll.rough + damper.rough
    );
    const mu = tires.mu * track.grip * effectiveTemp * (1 - bumpLoss);
    const frontRoll = clamp(car.frontal + antiRoll.transfer * car.frontal * (1 - car.frontal), 0, 1);
    const normalFront = wheelForce(frontNormal, clamp(transfer * frontRoll * p.transferForCorner, 0, frontNormal),
      mu * (1 + (pressure.frontGrip ?? 0)), tires.front, wheels.front);
    const normalRear = wheelForce(rearNormal, clamp(transfer * (1 - frontRoll) * p.transferForCorner, 0, rearNormal),
      mu * (1 + (pressure.rearGrip ?? 0)), tires.rear, wheels.rear);

    const tightness = clamp(row.curvature * chassis.shortCornerScale, 0, 1);
    const pace = clamp(speed / chassis.fastCornerSpeed, 0, 1);
    const driveBias = car.frontDriveShare * chassis.shiftBiasForAwd;
    const calm = 1 - track.roughness * chassis.steeringRoughnessShare;
    const response = 1 + (steering.response + toe.turn - driveBias - differential.rotation) * tightness * calm +
      (steering.stability + toe.stable) * pace +
      (suspension.support + antiRoll.support + damper.support) * (1 - track.roughness) +
      esc.stability * Math.max(track.roughness * tightness, pace * track.roughness) + camber.lateral;
    // During turn-in, the front and rear tyres also have to generate a yaw moment.
    const yawLimit = Math.min(normalFront, normalRear) * chassis.yawLoadShare;
    const yawDemand = clamp(car.yawInertia * speed ** 2 * (row.yawGradient ?? 0) / car.body.platform.wheelbase, -yawLimit, yawLimit);
    const corner = Math.min((normalFront * (1 + (camber.frontLateral ?? 0)) - yawDemand) / car.frontal,
      (normalRear + yawDemand) / (1 - car.frontal)) * response;
    const use = clamp(lateralLoad / corner, 0, 1);
    const longitudinal = (1 + camber.longitudinal) * Math.sqrt(1 - use ** 2);
    return {corner, frontNormal, rearNormal, front: normalFront * longitudinal, rear: normalRear * longitudinal, use,
      roughness: track.roughness};
  }

  function gearForce(car, speed) {
    const {engine, gearbox, tires} = car.parts;
    const wheelRpm = speed / (tires.radius * p.rpmToRad);
    const {converter} = gearbox;
    const slip = converter ? clamp(1 - speed / converter.lockSpeed, 0, 1) : 0;
    const multiplication = mix(1, converter?.stallRatio ?? 1, slip ** 2);
    const mass = car.staticMass + car.rotatingMass;
    let best = {force: 0, gear: gearbox.ratios.length - 1, inertia: 0};
    let bestAcceleration = 0;
    for (const [gear, ratio] of gearbox.ratios.entries()) {
      const crankRatio = ratio * car.finalRatio;
      const rpm = wheelRpm * crankRatio;
      if (rpm > engine.redline) continue;
      const torque = driveTorque(car, Math.max(engine.idle, rpm));
      const inertia = (gearbox.inertia + engine.inertia * (1 - slip)) * (crankRatio / tires.radius) ** 2;
      const force = torque * crankRatio * car.efficiency * multiplication / tires.radius;
      const acceleration = force / (mass + inertia);
      if (acceleration > bestAcceleration) {
        bestAcceleration = acceleration;
        best = {force, gear, inertia};
      }
    }
    return best;
  }

  function shiftDelay(gearbox, previous, next) {
    return Math.max(0, next - previous) * gearbox.shift * (1 - gearbox.shiftFill);
  }

  function resistance(car, row, speed, mass) {
    return p.airDensity * speed ** 2 * p.dragShare * car.drag + mass * p.gravity * (car.rolling + row.grade);
  }

  function gripSpeed(car, track, row, mass, heat) {
    if (row.curvature < p.curvatureFloor) return p.maxSpeed;
    let low = p.minSpeed;
    let high = p.maxSpeed;
    for (let n = 0; n < p.speedIterations; n++) {
      const speed = (low + high) / 2;
      const {corner} = gripForces(car, track, row, speed, mass, heat);
      if (speed ** 2 * row.curvature * mass > corner) high = speed;
      else low = speed;
    }
    return low;
  }

  function pitchedGrip(car, grip, force) {
    const transfer = clamp(force * car.cg / car.body.platform.wheelbase, -grip.frontNormal, grip.rearNormal);
    return {
      front: grip.front * ((grip.frontNormal + transfer) / grip.frontNormal) ** (1 - p.weightSensitivity),
      rear: grip.rear * ((grip.rearNormal - transfer) / grip.rearNormal) ** (1 - p.weightSensitivity),
    };
  }

  function brakeForce(car, grip, temp) {
    const {brakes} = car.parts;
    const fade = clamp((temp - brakes.fade) / p.brakeFadeRange, 0, p.maxBrakeFade);
    const available = brakes.force * (1 - fade);
    const {front, rear} = pitchedGrip(car, grip, Math.min(available, grip.front + grip.rear));
    const {brakeBias, abs} = car.tuning;
    const tyreLimit = Math.min(front / brakeBias.front, rear / (1 - brakeBias.front));
    return Math.min(tyreLimit * (abs.brakeScale - grip.roughness * abs.roughLoss), available);
  }

  function driveAcceleration(car, grip, row, speed, mass, gear, standingStart = false) {
    const {force: transmission, inertia} = gear;
    const frontShare = car.frontDriveShare;
    const rearShare = 1 - frontShare;
    const pitchForce = Math.min(transmission, (rearShare > 0 ? grip.rear : 0) + (frontShare > 0 ? grip.front : 0));
    const {front, rear} = pitchedGrip(car, grip, -pitchForce);
    const poweredGrip = Math.min(frontShare > 0 ? front / frontShare : Infinity, rearShare > 0 ? rear / rearShare : Infinity);
    const {differential, tcs, esc, launch} = car.tuning;
    const ready = standingStart ? launch.traction * clamp(1 - speed / p.chassis.tractionOnLaunchSpeed, 0, 1) : 0;
    const axleBonus = differential.traction * grip.use * p.chassis.diffSlipShare * rearShare;
    const tractionLimit = poweredGrip * (p.tractionBias + tcs.gripGain + axleBonus + ready);
    const excess = clamp((transmission - tractionLimit) / Math.max(1, tractionLimit), 0, 1);
    const spin = excess * tcs.spinLoss * Math.max(grip.use, grip.roughness);
    const force = Math.min(transmission, tractionLimit) * (1 - spin - esc.intervention * grip.use ** 2);
    return clamp((force - resistance(car, row, speed, mass)) / (mass + car.rotatingMass + inertia),
      -p.gravity * p.maxLongitudinal, p.gravity * p.maxLongitudinal);
  }

  function balanceScore(car) {
    const {conditions, weights, minimumAcceleration} = db.rules.recommendation;
    const mass = car.staticMass + car.fuelStart;
    const straight = {curvature: 0, grade: 0};
    let score = 0;
    for (const condition of conditions) {
      const {speeds, tireTemp, brakeTemp, curvature, yawGradient, standingStart} = condition;
      let time = 0;
      let previousGear = gearForce(car, speeds[0]).gear;
      for (let i = 1; i < speeds.length; i++) {
        const speed = (speeds[i - 1] + speeds[i]) / 2;
        const gear = gearForce(car, speed);
        const grip = gripForces(car, condition, straight, speed, mass, tireTemp);
        const acceleration = driveAcceleration(car, grip, straight, speed, mass, gear, standingStart);
        time += (speeds[i] - speeds[i - 1]) / Math.max(minimumAcceleration, acceleration) +
          shiftDelay(car.parts.gearbox, previousGear, gear.gear);
        previousGear = gear.gear;
      }
      const topSpeed = speeds.at(-1);
      const cornerSpeed = gripSpeed(car, condition, {curvature, yawGradient}, mass, tireTemp);
      const brakingGrip = gripForces(car, condition, straight, topSpeed, mass, tireTemp);
      const temperature = p.thermalAir + (brakeTemp - p.thermalAir) / car.brakeCooling;
      const deceleration = brakeForce(car, brakingGrip, temperature) / mass;
      const cruiseFuel = resistance(car, straight, topSpeed, mass) * car.parts.engine.bsfc / car.efficiency;
      // Compare proportional gains across metrics measured in different units.
      score += weights.acceleration * Math.log((topSpeed - speeds[0]) / time) +
        weights.cornering * Math.log(cornerSpeed) + weights.braking * Math.log(deceleration) -
        weights.efficiency * Math.log(cruiseFuel);
    }
    return score;
  }

  function recommendPart(build, group, slot) {
    const current = build[group][slot];
    let recommendation;
    let best = -Infinity;
    for (const item of db[group][slot].options) {
      const candidate = {...build, [group]: {...build[group], [slot]: item.id}};
      if (fitment(candidate)) continue;
      const score = balanceScore(vehicle(candidate));
      if (score > best || (score === best && item.id === current)) {
        best = score;
        recommendation = item.id;
      }
    }
    return recommendation;
  }

  function recommendTuning(build) {
    const candidate = {...build, tuning: {...build.tuning}};
    const slots = Object.entries(db.tuning).filter(([, definition]) => definition.control !== 'toggle');
    for (let pass = 0; pass < db.rules.recommendation.tuningPassLimit; pass++) {
      let changed = false;
      for (const [slot] of slots) {
        const choice = recommendPart(candidate, 'tuning', slot);
        if (!choice || choice === candidate.tuning[slot]) continue;
        candidate.tuning[slot] = choice;
        changed = true;
      }
      if (!changed) break;
    }
    return candidate.tuning;
  }

  function launchTime(car, track, row, mass, temperature) {
    let time = 0;
    let lastGear = 0;
    const end = p.brakeProbeSpeed;
    for (let speed = 0; speed < end; speed += p.launchStep) {
      const increment = Math.min(end - speed, p.launchStep);
      const middle = speed + increment / 2;
      const gear = gearForce(car, middle);
      const grip = gripForces(car, track, row, middle, mass, temperature);
      const acceleration = driveAcceleration(car, grip, row, middle, mass, gear, true);
      if (acceleration <= 0) return null;
      time += shiftDelay(car.parts.gearbox, lastGear, gear.gear);
      lastGear = gear.gear;
      time += increment / acceleration;
    }
    return time;
  }

  function probe(car, includeLaunch = false) {
    const neutralTrack = {grip: 1, roughness: 0};
    const row = {curvature: 0, grade: 0};
    const mass = car.staticMass + car.fuelStart;
    const temperature = car.parts.tires.optimum;
    const grip = gripForces(car, neutralTrack, row, p.gripSpeed, mass, temperature);
    const braking = brakeForce(car, gripForces(car, neutralTrack, row, p.brakeProbeSpeed, mass, temperature), p.initialBrakeTemp);
    return {
      power: car.power,
      horsepower: car.power * p.wattsPerPS / p.wattsPerHp,
      zeroToHundred: includeLaunch ? launchTime(car, neutralTrack, row, mass, temperature) : null,
      mass: car.staticMass,
      ratio: car.power * 1000 / car.staticMass,
      grip: grip.corner / (mass * p.gravity),
      braking: p.brakeProbeSpeed ** 2 * (mass + car.rotatingMass) / (2 * braking),
      aero: p.airDensity * p.downforceProbeSpeed ** 2 * p.dragShare *
        (car.frontDownforce + car.rearDownforce) / p.gravity,
    };
  }

  function simulate(build, track) {
    const car = vehicle(build);
    const {rows, step} = track;
    const count = rows.length;
    const neutralHeat = Array(count).fill(p.initialTireTemp);
    let tireHeat = neutralHeat;
    let brakeHeat = Array(count).fill(p.initialBrakeTemp);
    let fuelMass = Array(count).fill(car.fuelStart);
    let result;

    for (let pass = 0; pass < p.profilePasses; pass++) {
      const speeds = rows.map((row, i) => gripSpeed(car, track, row, car.staticMass + fuelMass[i], tireHeat[i]));
      const massAt = i => car.staticMass + fuelMass[i];
      const gripAt = (i, speed) => gripForces(car, track, rows[i], speed, massAt(i), tireHeat[i]);
      const minimum = speeds.indexOf(Math.min(...speeds));
      const regress = offset => (minimum + count * 2 - offset) % count;

      // Two sweeps let a constraint cross the finish line without treating it as a stop.
      for (let offset = 0; offset < count * 2; offset++) {
        const j = regress(offset);
        const i = regress(offset + 1);
        const mass = massAt(i);
        const speed = speeds[j];
        const force = brakeForce(car, gripAt(i, speed), brakeHeat[i]) + resistance(car, rows[i], speed, mass);
        const deceleration = clamp(force / (mass + car.rotatingMass), 0, p.gravity * p.maxLongitudinal);
        speeds[i] = Math.min(speeds[i], Math.sqrt(speed ** 2 + 2 * deceleration * step));
      }
      for (let offset = 0; offset < count * 2; offset++) {
        const i = (minimum + offset) % count;
        const j = (i + 1) % count;
        const mass = massAt(i);
        const speed = speeds[i];
        const grip = gripAt(i, speed);
        const acceleration = driveAcceleration(car, grip, rows[i], speed, mass, gearForce(car, speed));
        speeds[j] = Math.min(speeds[j], Math.sqrt(Math.max(p.minSpeed ** 2, speed ** 2 + 2 * acceleration * step)));
      }

      const nextTireHeat = [];
      const nextBrakeHeat = [];
      const nextFuelMass = [];
      const sample = [];
      let time = 0;
      let fuel = car.fuelStart;
      let tire = pass ? mix(tireHeat[0], tireHeat.at(-1), p.balanceCurve) : p.initialTireTemp;
      let brake = pass ? mix(brakeHeat[0], brakeHeat.at(-1), p.balanceCurve) : p.initialBrakeTemp;
      for (const [i, row] of rows.entries()) {
        const j = (i + 1) % count;
        const speed = speeds[i];
        const nextSpeed = speeds[j];
        const meanSpeed = (speed + nextSpeed) / 2;
        const gear = gearForce(car, speed).gear;
        const nextGear = gearForce(car, nextSpeed).gear;
        const accelerating = nextSpeed > speed;
        const shiftTime = accelerating ? shiftDelay(car.parts.gearbox, gear, nextGear) * p.shiftRecovery : 0;
        const dt = step / meanSpeed + shiftTime;
        const mass = car.staticMass + fuel;
        const work = (mass + car.rotatingMass) * (nextSpeed ** 2 - speed ** 2) / 2 +
          resistance(car, row, meanSpeed, mass) * step;
        const brakeWork = Math.max(0, -work);
        const output = Math.max(0, work) / car.efficiency;
        const load = clamp(output / (dt * car.power * p.wattsPerPS), 0, 1);
        const {use} = gripForces(car, track, row, speed, mass, tire);
        sample.push({time, speed, gear: gear + 1, distance: row.distance});
        nextTireHeat.push(tire);
        nextBrakeHeat.push(brake);
        nextFuelMass.push(fuel);
        const heating = (p.tireHeatGain * use ** 2 + p.thermal.utilizationHeat * load +
          brakeWork / step * p.thermal.powerHeat / mass) *
          (car.parts.tires.heating + car.tuning.pressure.heat + car.tuning.camber.heat);
        tire += (heating - (tire - track.ambient) * p.tireCooling) * dt;
        brake += brakeWork * p.thermal.brakeEnergy / car.parts.brakes.capacity -
          (brake - track.ambient) * (p.brakeCoolingIdle + meanSpeed * p.brakeCoolingSpeed) * car.brakeCooling * dt;
        fuel = Math.max(0, fuel - output / 3.6e9 * car.parts.engine.bsfc *
          (1 + (1 - load) * p.thermal.lightLoadFuel) - p.fuelIdle * dt);
        time += dt;
      }
      sample.push({...sample[0], time, distance: track.length});
      tireHeat = nextTireHeat;
      brakeHeat = nextBrakeHeat;
      fuelMass = nextFuelMass;
      result = {time, sample, fuel: (car.fuelStart - fuel) / p.fuelDensity,
        peak: Math.max(...speeds) * p.speedScale, minimum: Math.min(...speeds) * p.speedScale};
    }
    let previous = 0;
    result.sectors = db.rules.sectorFractions.map(fraction => {
      const index = fraction * count;
      const a = Math.floor(index);
      const b = Math.ceil(index);
      const time = mix(result.sample[a].time, result.sample[b].time, index - a);
      const split = time - previous;
      previous = time;
      return split;
    });
    return result;
  }

  window.ApexPhysics = {clamp, mix, fromDefaults, option, signature, resolve, paintOf, price, fitment, engineFitment, driveShare,
    axlePositions, recommendPart, recommendTuning, vehicle, probe, worldTrack, simulate};
})();
