(() => {
  'use strict';

  const db = window.GAME_DB;
  const {clamp, mix, resolve, paintOf, axlePositions} = window.ApexPhysics;
  const tau = Math.PI * 2;
  const telemetryInk = {
    light: {
      grid:'#69877e33', dot:'#5d7e7270', shadow:'#b3c3c8', edge:'#82949c', road:'#e1e8ea',
      center:'#798e94', marker:'#f0f7f5', split:'#506d79', finish:'#1d3946', label:'#36515d', chart:'#ccd9db',
    },
    dark: {
      grid:'#5264752e', dot:'#7486964e', shadow:'#11171f', edge:'#627383', road:'#273641',
      center:'#728598', marker:'#152131', split:'#7993ad', finish:'#e6ebeb', label:'#9fb0bd', chart:'#344351',
    },
  };

  function polygon(ctx, points, fill, stroke, lineWidth = 1) {
    ctx.beginPath();
    for (const [i, point] of points.entries()) {
      if (i) ctx.lineTo(...point);
      else ctx.moveTo(...point);
    }
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  function oval(ctx, x, y, rx, ry, fill, stroke, lineWidth = 1) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, tau);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  function line(ctx, points, color, width, close = false) {
    ctx.beginPath();
    for (const [i, dot] of points.entries()) {
      if (i) ctx.lineTo(...dot);
      else ctx.moveTo(...dot);
    }
    if (close) ctx.closePath();
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  function metal(ctx, y, y2, light = '#becdd5', dark = '#455462') {
    const paint = ctx.createLinearGradient(0, y, 0, y2);
    paint.addColorStop(0, light);
    paint.addColorStop(0.54, '#72838f');
    paint.addColorStop(1, dark);
    return paint;
  }

  function roundBox(ctx, x, y, w, h, radius, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function engine(ctx, part) {
    const cylinders = part.cylinders ?? 6;
    const type = part.type ?? 'V';
    const wide = type === 'W';
    const spread = type === 'B' ? 29 : 23;
    const banks = wide ? [-30, -10, 10, 30] : type === 'I' ? [0] : [5 - spread, spread - 5];
    const perBank = cylinders / banks.length;
    const step = banks.length === 1 ? 13 : Math.min(18, 78 / perBank);
    const depth = (perBank - 1) * step / 2 + 10;
    const point = (x, z, y) => [73 + 0.94 * z + 0.81 * x, 65 - 0.30 * z + 0.43 * x - y];
    const base = wide ? 38 : banks.length === 1 ? 17 : spread;
    const bore = Math.min(1, step / 14) * (wide ? 0.82 : 1);
    const lip = [[-base, -depth], [base, -depth], [base, depth], [-base, depth]];
    const paint = metal(ctx, 41, 92, '#9eadb9', '#2e3b47');
    polygon(ctx, lip.map(([x, z]) => point(x, z, -17)), '#121923', '#465363', 2);
    polygon(ctx, [...lip.slice(0, 3).map(([x, z]) => point(x, z, 0)),
      ...lip.slice(0, 3).reverse().map(([x, z]) => point(x, z, -17))], paint, '#252f3b', 2);
    polygon(ctx, lip.map(([x, z]) => point(x, z, 0)), '#586674', '#a5b3bf', 2);

    for (const [bank, x] of banks.entries()) {
      const tall = type === 'B' ? 4 : wide && Math.abs(x) < 20 ? 10 : 16;
      const rail = wide ? 8.5 : 13;
      const support = [[x - rail, -depth], [x + rail, -depth], [x + rail, depth], [x - rail, depth]];
      polygon(ctx, support.map(([a, b]) => point(a, b, tall)), metal(ctx, 31, 72), '#263442', 2);
      for (let i = perBank - 1; i >= 0; i--) {
        const z = (i - (perBank - 1) / 2 + (wide ? (bank % 2 - 0.5) * 0.30 : 0)) * step;
        const [cx, cy] = point(x, z, tall + 2);
        oval(ctx, cx + 2, cy + 5 * bore, 7 * bore, 5 * bore, '#2b3745', '#566773', 1.4);
        oval(ctx, cx, cy, 7.5 * bore, 5.4 * bore, '#b2bfc6', '#20313f', 1.9);
        oval(ctx, cx, cy, 4.6 * bore, 3.1 * bore, '#344450', '#e4e9e7', 0.8);
      }
      const edge = x + Math.sign(x) * (wide ? 6.5 : 9);
      const [rx, ry] = point(edge, -depth + 1, tall + 1);
      const [sx, sy] = point(edge, depth - 1, tall + 1);
      line(ctx, [[rx, ry], [sx, sy]], type === 'V' || wide ? '#b77155' : '#a1babd', 3);
    }
    const [endX, endY] = point(3, -depth - 3, -8);
    oval(ctx, endX, endY, 10, 9, '#465664', '#9da9b0', 2);
    oval(ctx, endX, endY, 4, 4, '#18222e');
  }

  function gearbox(ctx, part) {
    polygon(ctx, [[23, 55], [43, 31], [80, 34], [109, 52], [120, 67], [106, 80], [70, 78], [39, 84]],
      metal(ctx, 24, 91), '#a3b0b9', 2);
    for (const t of [38, 49, 61, 73, 86, 98, 109]) line(ctx, [[t, 47], [t - 10, 59], [t - 2, 73]], '#344556', 3);
    oval(ctx, 33, 64, 18, 24, '#4c5c69', '#c2c8c8', 3);
    oval(ctx, 31, 64, 10, 14, '#192630', '#8ea2ad', 2);
    const spokes = part.ratios?.length ?? 7;
    for (let i = 0; i < spokes; i++) {
      const angle = i * tau / spokes;
      oval(ctx, 33 + 13 * Math.cos(angle), 64 + 19 * Math.sin(angle), 2, 2, '#172530');
    }
    roundBox(ctx, 110, 61, 22, 11, 2, '#9caeb6', '#374856');
  }

  function drivetrain(ctx, part) {
    line(ctx, [[72, 25], [72, 95]], '#7b8995', 7);
    for (const [y, share] of [[33, part.front ?? 0.5], [87, 1 - (part.front ?? 0.5)]]) {
      line(ctx, [[33, y], [111, y]], '#768996', 7);
      line(ctx, [[35, y], [109, y]], 'rgba(123,218,248,' + share + ')', 5);
      for (const x of [24, 103]) roundBox(ctx, x, y - 13, 18, 26, 5, '#263541', '#a6b5c1');
      oval(ctx, 72, y, 9, 8, '#334754', '#91abbc', 2);
    }
    roundBox(ctx, 60, 49, 24, 22, 5, '#718795', '#c6d2da');
  }

  function plumbing(ctx, kind, part) {
    const intake = kind === 'intake';
    const pipes = intake ? 4 : 3;
    for (let i = 0; i < pipes; i++) {
      const x = 26 + i * (intake ? 23 : 14);
      const a = 30 + (part.flow ?? 1) * 10;
      ctx.beginPath();
      ctx.moveTo(x, 37 + i * 3);
      ctx.bezierCurveTo(x - 7, 83 - a / 5, x + 35, 46, x + 30, 85 - i * 4);
      ctx.strokeStyle = '#203345';
      ctx.lineWidth = 12;
      ctx.stroke();
      ctx.strokeStyle = metal(ctx, 28, 89);
      ctx.lineWidth = 8;
      ctx.stroke();
      oval(ctx, x, 37 + i * 3, 6, 4, '#23343f', '#c4d1d1', 1.7);
    }
    if (intake) {
      roundBox(ctx, 20, 22, 98, 18, 6, '#586e7a', '#adbec3');
    } else {
      roundBox(ctx, 67, 64, 49, 29, 7, metal(ctx, 58, 98), '#253744');
      line(ctx, [[113, 78], [128, 73], [133, 73]], '#b7c3c7', 9);
    }
  }

  function rack(ctx, part) {
    const tilt = (part.response ?? 0.02) * 95;
    line(ctx, [[22, 84], [46, 73], [90, 50], [117, 35 - tilt]], '#243642', 12);
    line(ctx, [[22, 84], [46, 73], [90, 50], [117, 35 - tilt]], '#a8b7bd', 6);
    polygon(ctx, [[43, 77], [41, 66], [86, 44], [94, 49], [94, 57], [48, 82]], metal(ctx, 46, 83), '#c0c8c9', 2);
    for (const [x, y] of [[23, 84], [116, 35 - tilt], [68, 61]]) oval(ctx, x, y, 9, 7, '#31424f', '#adbfc5', 2);
    line(ctx, [[68, 61], [58, 32], [73, 23]], '#788994', 7);
  }

  function suspension(ctx, part) {
    const coils = Math.round(4 + (part.stiffness ?? 0.55) * 4);
    ctx.save();
    ctx.translate(72, 61);
    ctx.rotate(0.41);
    roundBox(ctx, -9, -35, 18, 66, 7, metal(ctx, -35, 31), '#273844');
    line(ctx, [[0, -43], [0, 44]], '#a7bac2', 6);
    for (let i = 0; i < coils; i++) {
      const y = -29 + i * 59 / coils;
      oval(ctx, 0, y, 20, 6, null, '#bc8058', 4);
    }
    for (const y of [-38, 38]) oval(ctx, 0, y, 11, 5, '#506773', '#b5c5c5', 2);
    ctx.restore();
  }

  function wheelArt(ctx, kind, item) {
    const tire = kind === 'tires';
    const brake = kind === 'brakes';
    const r = brake ? 33 : 37;
    const x = 71;
    const y = 61;
    oval(ctx, x + 8, y + 4, r, r * 0.97, '#1c2631', '#415362', 3);
    oval(ctx, x, y, r, r * 0.96, tire ? '#222d36' : metal(ctx, 29, 95), '#a4b1b8', tire ? 2 : 2.6);
    const count = item.spokes ?? (brake ? 14 : 9);
    const inner = tire ? 24 : 11;
    for (let i = 0; i < count; i++) {
      const a = i * tau / count;
      if (brake) {
        oval(ctx, x + 24 * Math.cos(a), y + 22 * Math.sin(a), 2.1, 1.9, '#283847');
      } else if (!tire) {
        line(ctx, [[x + inner * Math.cos(a), y + inner * Math.sin(a)],
          [x + 31 * Math.cos(a + 0.15), y + 30 * Math.sin(a + 0.15)]], '#263541', 5);
      } else {
        line(ctx, [[x + 30 * Math.cos(a), y + 29 * Math.sin(a)],
          [x + 36 * Math.cos(a + 0.08), y + 35 * Math.sin(a + 0.08)]], '#445462', 2.4);
      }
    }
    oval(ctx, x, y, inner, inner, '#233240', '#b4c5c9', 2);
    oval(ctx, x, y, inner * 0.65, inner * 0.65, '#516373', '#6f8693', 1.6);
    if (brake) roundBox(ctx, 93, 46, 16, 28, 5, '#bc684a', '#e5a680');
  }

  function lampArt(ctx, kind, part) {
    const front = kind === 'headlights';
    const color = front ? '#d7f7ff' : '#ff6472';
    polygon(ctx, [[12, 78], [18, 55], [35, 43], [109, 43], [126, 55], [132, 78], [111, 86], [33, 86]],
      metal(ctx, 35, 91, '#acb8c1', '#324553'), '#718492', 2);
    polygon(ctx, [[28, 75], [44, 67], [100, 67], [116, 75], [106, 80], [38, 80]], '#1a2834');
    ctx.save();
    ctx.translate(72, 0);
    for (const sign of [-1, 1]) {
      ctx.save();
      ctx.scale(sign, 1);
      ctx.shadowColor = color;
      ctx.shadowBlur = 6;
      for (const optic of part.optics ?? []) {
        const point = ([x, y]) => [x * 58, (optic.prism ? 94 : 86) - y * 44];
        if (optic.oval) {
          const [x, y, rx, ry] = optic.oval;
          const [px, py] = point([x, y]);
          oval(ctx, px, py, rx * 58, ry * 44, '#23323e', '#60717e', 1);
        } else {
          polygon(ctx, optic.housing.map(point), '#23323e', '#60717e', 1);
        }
        if (optic.prism) {
          const size = optic.housing.length;
          const center = optic.housing.reduce(([x, y], [a, b]) => [x + a / size, y + b / size], [0, 0]);
          const {lamp} = db.rules.showroom.detail;
          const scale = lamp.case[2] * lamp.glass[2] * lamp.projectorInset * lamp.projector[2];
          polygon(ctx, optic.housing.map(([x, y]) =>
            point([mix(center[0], x, scale), mix(center[1], y, scale)])), '#415d70', color, 1.2);
        }
        for (const trace of optic.traces ?? []) line(ctx, trace.map(point), color, 2.1);
        for (const [x, y, rx, ry] of optic.rings ?? []) {
          const [px, py] = point([x, y]);
          oval(ctx, px, py, rx * 58, ry * 44, null, color, 1.8);
        }
        for (const [x, y, w, h] of optic.tiles ?? []) {
          const [px, py] = point([x - w / 2, y + h / 2]);
          roundBox(ctx, px, py, w * 58, h * 44, 1, color);
        }
        for (const emitter of optic.emitters ?? []) polygon(ctx, emitter.map(point), color, '#60717e', 0.65);
        for (const [x, y, rx, ry] of optic.lenses ?? []) {
          const [px, py] = point([x, y]);
          oval(ctx, px, py, rx * 58, ry * 44, '#78a0b5', color, 1.2);
        }
      }
      ctx.restore();
    }
    ctx.restore();
  }

  function coupe(ctx, kind, part, build) {
    const {body} = resolve(build ?? db.defaultBuild);
    const variant = part.profile ?? 1;
    const chassis = kind === 'platform' && part.length ? part : body.platform;
    const peak = chassis.cabin * 12;
    const raised = (chassis.height - 1.1) * 70;
    const length = (chassis.length - 4.5) * 16;
    const color = build ? paintOf(build.paint).color : '#8ba5b3';
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    oval(ctx, 73, 89, 61, 8, '#19242b80');
    const rear = 16 - length;
    const front = 129 + length;
    const axles = axlePositions(chassis);
    const archA = mix(rear, front, 0.5 + axles.rear / chassis.length);
    const archB = mix(rear, front, 0.5 + axles.front / chassis.length);
    const top = 39 - raised - (kind === 'roof' ? variant * 2.4 : 0);
    const belt = 58 - (chassis.form.belt[4] - 0.74) * 43;
    const cabinX = t => mix(rear, front, 0.5 + (chassis.cabin + (0.5 - t) * chassis.cabinLength) / chassis.length);
    ctx.beginPath();
    ctx.moveTo(rear - 2, 78);
    ctx.lineTo(rear, 62 - (kind === 'bumper' ? variant * 2 : 0));
    if (chassis.form) {
      const roofPoints = chassis.form.roofLine.slice().reverse().map(([t, fraction]) => [cabinX(t), mix(belt, top, fraction)]);
      ctx.lineTo(...roofPoints[0]);
      for (const [i, point] of roofPoints.slice(1, -1).entries()) {
        const next = roofPoints[i + 2];
        if (chassis.form.sculpt) ctx.quadraticCurveTo(...point, mix(point[0], next[0], 0.5), mix(point[1], next[1], 0.5));
        else ctx.lineTo(...point);
      }
      ctx.lineTo(...roofPoints.at(-1));
    } else {
      ctx.lineTo(43 + peak, 54);
      ctx.quadraticCurveTo(55 + peak, top + 2, 67 + peak, top);
      ctx.quadraticCurveTo(79 + peak, top - 3, 86 + peak, top + 2);
      ctx.lineTo(98 + peak, 55);
    }
    ctx.quadraticCurveTo(front - 4, 58 + (kind === 'hood' ? variant * 2 : 0), front, 69);
    ctx.lineTo(front, 80);
    ctx.lineTo(archB + 11, 84);
    ctx.arc(archB, 81, 12, 0.25, Math.PI - 0.28, true);
    ctx.lineTo(archA + 11, 84);
    ctx.arc(archA, 81, 12, 0.25, Math.PI - 0.28, true);
    ctx.lineTo(rear - 2, 78);
    ctx.closePath();
    const coat = ctx.createLinearGradient(0, 35, 0, 90);
    coat.addColorStop(0, '#d9e2e4');
    coat.addColorStop(0.54, color);
    coat.addColorStop(1, '#303e4c');
    ctx.fillStyle = coat;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#505f6e';
    ctx.stroke();
    const sculpt = chassis.form?.sculpt;
    if (kind === 'platform' && sculpt) {
      const profile = chassis.form.roofLine;
      const interpolate = (points, station, column) => {
        const index = points.findIndex(([t]) => t >= station);
        const a = points[index - 1];
        const b = points[index];
        return mix(a[column], b[column], (station - a[0]) / (b[0] - a[0]));
      };
      const glassPoint = (t, u) => [cabinX(t), mix(belt, top + 3, u * interpolate(profile, t, 1))];
      const {glass, pillars, doorStations} = sculpt;
      const upper = glass.map(([t, , edge]) => glassPoint(t, edge));
      const lower = glass.map(([t, edge]) => glassPoint(t, edge)).reverse();
      polygon(ctx, [...upper, ...lower], '#283d4c', '#c3d4d7', 1.1);
      for (const [bottom, top, width] of pillars) {
        line(ctx, [glassPoint(top, interpolate(glass, top, 2)), glassPoint(bottom, interpolate(glass, bottom, 1))],
          '#889aa5', width * (front - rear) * chassis.cabinLength / chassis.length);
      }
      const door = chassis.form.coachwork.door;
      if (door) {
        const [quarter, center, hinge] = doorStations.map(cabinX);
        const pixelsPerMetre = (front - rear) / chassis.length;
        const hingeTop = hinge + door.hingeReach * pixelsPerMetre;
        const hingeSill = Math.min(archB - 12, hingeTop + door.hingeRake * pixelsPerMetre);
        const rearTop = quarter - door.quarterReach * pixelsPerMetre;
        const rearSill = Math.max(archA + 12, rearTop);
        line(ctx, [[rearTop, belt], [mix(rearTop, rearSill, 0.37), mix(belt, 78, 0.49)], [rearSill, 78],
          [hingeSill, 78], [hingeTop, belt]], '#344956', 1.3);
        line(ctx, [[center, belt], [center + door.centerRake * pixelsPerMetre, 78]], '#344956', 1.3);
        const handleWidth = db.rules.showroom.detail.door.fourDoor.handleSize[0] * pixelsPerMetre;
        for (const x of [mix(rearTop, rearSill, 0.37), center]) {
          const start = x + door.handleInset * pixelsPerMetre;
          line(ctx, [[start, belt + 7], [start + handleWidth, belt + 7]], '#a9b8c2', 1.1);
        }
      } else if (doorStations) {
        const sill = doorStations.slice().reverse().map(t => [cabinX(t), 77]);
        line(ctx, [[sill[0][0], 57], ...sill, [sill.at(-1)[0], 57]], '#344956', 1.2);
        for (const [x] of sill.slice(1, -1)) line(ctx, [[x, 54], [x, 77]], '#344956', 1.2);
      }
    } else {
      polygon(ctx, [[49 + peak, 55], [59 + peak, top + 5], [74 + peak, top + 2], [83 + peak, top + 5],
        [94 + peak, 55], [73 + peak, 57]], '#283d4c', '#c3d4d7', 1.1);
      line(ctx, [[73 + peak, top + 3], [72 + peak, 56]], '#889aa5', 1.3);
      line(ctx, [[51, 80], [53, 61], [91, 58], [92, 71], [86, 79]], '#344956', 1.2);
    }
    const emphasis = '#f2e3a7';
    if (kind === 'door') polygon(ctx, [[55, 62], [90, 61], [87 - variant * 2, 78], [54, 79]], null, emphasis, 1.9);
    if (kind === 'mirror') oval(ctx, 91, 58 - variant * 1.5, 5 + variant, 2.8, emphasis, '#253848');
    if (kind === 'spoiler' || (build && body.spoiler.profile > 1)) {
      const wing = [0, 1, 3, 5, 2, 6, 3][kind === 'spoiler' ? variant : body.spoiler.profile];
      line(ctx, [[rear + 8, 59], [rear + 10, 59 - wing * 5]], '#263845', 3);
      line(ctx, [[rear - 3, 59 - wing * 5], [rear + 29, 57 - wing * 5]], kind === 'spoiler' ? emphasis : '#2a3944', 4);
    }
    if (kind === 'deck') line(ctx, [[rear, 61], [42, 55], [52, 48]], emphasis, 2 + variant * 0.3);
    if (kind === 'hood') line(ctx, [[102, 56], [front - 7, 60], [front, 67]], emphasis, 2 + variant * 0.3);
    if (kind === 'skirt') line(ctx, [[51, 81], [98, 81 + variant * 0.9]], emphasis, 2 + variant * 0.7);
    if (kind === 'grille') {
      for (let i = 0; i <= variant + 1; i++) line(ctx, [[front - 11, 73 + i * 1.4], [front, 73 + i * 1.4]], '#324451', 1.3);
    }
    if (kind === 'fender') {
      oval(ctx, archA, 80, 13 + variant, 13 + variant, null, emphasis, 1.4);
      oval(ctx, archB, 80, 13 + variant, 13 + variant, null, emphasis, 1.4);
    }
    for (const x of [archA, archB]) {
      oval(ctx, x, 82, 11, 11, '#17232e', '#637682', 1);
      oval(ctx, x, 82, 6.2, 6.2, '#7f929e', '#b7c7cb', 1.2);
      oval(ctx, x, 82, 2, 2, '#23343f');
    }
    line(ctx, [[front - 11, 64], [front - 1, 67]], '#ecf8fc', kind === 'headlights' ? 2.5 + variant * 0.45 : 2);
    line(ctx, [[rear + 1, 65], [rear + 8, 65]], '#f38772', kind === 'taillights' ? 2.5 + variant * 0.45 : 2);
    ctx.restore();
  }

  function bumperArt(ctx, part) {
    const data = part.fascia;
    const rear = Boolean(data.diffusers);
    polygon(ctx, [[12,75],[18,50],[43,36],[101,36],[126,50],[132,75],[116,88],[28,88]],
      metal(ctx, 35, 91, '#acb8c1', '#324553'), '#718492', 2);
    const point = ([x,y]) => [72 + x * 56,86 - y * 47];
    for (const contour of data.mouths ?? data.diffusers) {
      polygon(ctx, contour.map(point), '#1a2530', '#8295a2', 1.4);
    }
    if (rear) {
      for (const [x,y,w,h,kind] of data.outlets) {
        const [px,py] = point([x,y]);
        if (kind === 'round') oval(ctx, px, py, w * 31, h * 30, '#111b27', '#a8bec8', 2);
        else roundBox(ctx, px - w * 32, py - h * 30, w * 64, h * 60, 2, '#1a2530', '#a8bec8');
      }
    } else {
      for (const sign of [-1,1]) {
        if (data.corners.length) polygon(ctx, data.corners.map(([x,y]) => point([sign * x,y])), '#1a2530', '#8295a2', 1.2);
      }
      for (const bar of data.blades) line(ctx, bar.map(point), '#97a8b3', 2);
    }
  }

  function partImage(kind, part = {}, build) {
    const canvas = document.createElement('canvas');
    canvas.width = 144;
    canvas.height = 120;
    canvas.setAttribute('aria-hidden', 'true');
    const ctx = canvas.getContext('2d');
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (kind === 'engine') engine(ctx, part);
    else if (kind === 'gearbox') gearbox(ctx, part);
    else if (kind === 'drivetrain') drivetrain(ctx, part);
    else if (kind === 'intake' || kind === 'exhaust') plumbing(ctx, kind, part);
    else if (kind === 'steering') rack(ctx, part);
    else if (kind === 'suspension') suspension(ctx, part);
    else if (['brakes', 'tires', 'wheels'].includes(kind)) wheelArt(ctx, kind, part);
    else if (kind === 'headlights' || kind === 'taillights') lampArt(ctx, kind, part);
    else if (kind === 'bumper' && part.fascia) bumperArt(ctx, part);
    else coupe(ctx, kind, part, build);
    return canvas;
  }

  function sizeCanvas(canvas) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return null;
    const density = Math.min(2, devicePixelRatio || 1);
    if (canvas.width !== Math.round(width * density) || canvas.height !== Math.round(height * density)) {
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(density, 0, 0, density, 0, 0);
    ctx.clearRect(0, 0, width, height);
    return {ctx, width, height};
  }

  function replayAt(result, time) {
    const samples = result.sample;
    let low = 0;
    let high = samples.length - 1;
    while (low + 1 < high) {
      const mid = Math.floor((low + high) / 2);
      if (samples[mid].time <= time) low = mid;
      else high = mid;
    }
    const a = samples[low];
    const b = samples[high];
    const phase = clamp((time - a.time) / (b.time - a.time), 0, 1);
    return {distance: mix(a.distance, b.distance, phase), speed: mix(a.speed, b.speed, phase)};
  }

  function trackMap(canvas, track, positions, colors, mode) {
    const field = sizeCanvas(canvas);
    if (!field) return;
    const {ctx, width, height} = field;
    const ink = telemetryInk[mode];
    const {rows} = track;
    const padding = width > 460 ? 55 : 32;
    const left = Math.min(...rows.map(row => row.x));
    const top = Math.min(...rows.map(row => row.y));
    const spaceX = Math.max(...rows.map(row => row.x)) - left;
    const spaceY = Math.max(...rows.map(row => row.y)) - top;
    const scale = Math.min((width - padding * 2) / spaceX, (height - 65) / spaceY);
    const x0 = (width - spaceX * scale) / 2;
    const y0 = (height - spaceY * scale) / 2;
    const layout = rows.map(row => [x0 + (row.x - left) * scale, y0 + (row.y - top) * scale]);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const grid = 32;
    for (let x = width / 2 % grid; x < width; x += grid) line(ctx, [[x, 0], [x, height]], ink.grid, 1);
    for (let y = height / 2 % grid; y < height; y += grid) line(ctx, [[0, y], [width, y]], ink.grid, 1);
    for (let x = width / 2 % grid; x < width; x += grid * 3) {
      for (let y = height / 2 % grid; y < height; y += grid * 3) oval(ctx, x, y, 1.5, 1.5, ink.dot);
    }
    line(ctx, layout, ink.shadow, 18, true);
    line(ctx, layout, ink.edge, 13, true);
    line(ctx, layout, ink.road, 9, true);
    ctx.setLineDash([3, 5]);
    line(ctx, layout, ink.center, 1.1, true);
    ctx.setLineDash([]);

    const sampleAt = distance => {
      const i = (distance / track.step) % rows.length;
      const idx = Math.floor(i);
      const a = layout[idx];
      const b = layout[(idx + 1) % rows.length];
      return [mix(a[0], b[0], i - idx), mix(a[1], b[1], i - idx)];
    };

    for (let i = positions.length - 1; i >= 0; i--) {
      const {distance} = positions[i];
      const color = colors[i];
      const head = sampleAt(distance);
      const index = Math.min(Math.floor(distance / track.step), rows.length);
      const trace = [...layout.slice(0, index + 1), head];
      if (trace.length > 1) line(ctx, trace, color + (i === 0 ? '96' : 'b3'), i ? 6 : 3);
      ctx.shadowBlur = 14;
      ctx.shadowColor = color;
      oval(ctx, ...head, 6, 6, color, ink.marker, 2);
      ctx.shadowBlur = 0;
    }

    for (const [i, fraction] of db.rules.sectorFractions.entries()) {
      const distance = track.length * fraction;
      const at = sampleAt(distance);
      const before = sampleAt(Math.max(0, distance - track.step));
      const bump = Math.atan2(at[1] - before[1], at[0] - before[0]) + Math.PI / 2;
      line(ctx, [[at[0] - 9 * Math.cos(bump), at[1] - 9 * Math.sin(bump)],
        [at[0] + 9 * Math.cos(bump), at[1] + 9 * Math.sin(bump)]], fraction === 1 ? ink.finish : ink.split, 2);
      ctx.fillStyle = ink.label;
      ctx.font = '700 10px ui-monospace, monospace';
      ctx.textAlign = fraction === 1 ? 'center' : 'left';
      const tag = fraction === 1 ? db.copy.startFinish : db.copy.sectorShort.replace('{number}', i + 1);
      ctx.fillText(tag, at[0] + (fraction === 1 ? 0 : 11), at[1] + (fraction === 1 ? -17 : -10));
    }
  }

  function speedChart(canvas, track, entries, positions, colors, mode) {
    const field = sizeCanvas(canvas);
    if (!field) return;
    const {ctx, width, height} = field;
    const ink = telemetryInk[mode];
    const {speedScale} = db.rules.physics;
    const axisX = 36;
    const axisY = height - 19;
    const far = width - 15;
    const x = distance => mix(axisX, far, distance / track.length);
    const ceiling = entries.length ? Math.ceil(Math.max(...entries.map(entry => entry.result.peak)) / 50) * 50 : 300;
    const y = speed => mix(axisY, 12, speed / ceiling);
    ctx.font = '11px ui-monospace, monospace';
    ctx.textAlign = 'right';
    for (let i = 0; i <= 4; i++) {
      const value = Math.round(ceiling * i / 4);
      const row = y(value);
      line(ctx, [[axisX, row], [far, row]], ink.chart, 1);
      if (entries.length) {
        ctx.fillStyle = ink.label;
        ctx.fillText(value, axisX - 8, row + 4);
      }
    }
    for (const fraction of [0, ...db.rules.sectorFractions]) {
      const distance = track.length * fraction;
      const col = x(distance);
      line(ctx, [[col, 12], [col, axisY]], ink.chart, 1);
      if (entries.length) {
        ctx.textAlign = fraction === 0 ? 'left' : 'right';
        ctx.fillStyle = ink.label;
        ctx.fillText((distance / 1000).toFixed(1), col + (fraction === 0 ? 0 : 5), height - 3);
      }
    }
    if (!entries.length) return;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    entries.forEach(({result}, i) => {
      const live = positions[i];
      const limit = live ? live.distance : track.length;
      const points = result.sample.filter((sample, index) => sample.distance <= limit &&
        (index % 2 === 0 || index === result.sample.length - 1)).map(sample => [x(sample.distance), y(sample.speed * speedScale)]);
      if (live) points.push([x(live.distance), y(live.speed * speedScale)]);
      if (points.length > 1) {
        line(ctx, points, colors[i], 2);
        if (live) oval(ctx, ...points.at(-1), 4, 4, colors[i], ink.marker, 1.5);
      }
    });
  }

  window.ApexDrawing = {partImage, replayAt, trackMap, speedChart};
})();
