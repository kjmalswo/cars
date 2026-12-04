(() => {
  'use strict';

  const db = window.GAME_DB;
  const copy = db.copy;
  const rules = db.rules;
  const physics = window.ApexPhysics;
  const drawing = window.ApexDrawing;
  const studioArt = window.ApexShowroom;
  const groups = ['parts', 'body', 'tuning'];
  const views = ['front', 'threeQuarter', 'side', 'rear'];
  const pages = ['workshop', 'test', 'garage'];
  const number = new Intl.NumberFormat('ko-KR');
  const tracks = new Map(db.tracks.map(track => [track.id, physics.worldTrack(track)]));
  const trackCategories = new Map(db.trackCategories.map(category => [category.id, category.name]));
  const electronicControls = Object.entries(db.tuning).filter(([, entry]) => entry.control === 'toggle');
  const byId = id => document.getElementById(id);
  const format = (text, values) => text.replace(/\{(\w+)\}/g, (token, key) => values[key] ?? token);
  const driveRatio = share => format(copy.driveRatio, {front: Math.round(share * 100), rear: Math.round((1 - share) * 100)});
  const credit = amount => number.format(amount) + ' ' + copy.credits;
  const sign = value => value > 0 ? '+' : value < 0 ? '−' : '';
  const partKey = (group, slot, id) => [group, slot, id].join('/');
  const researchParts = groups.flatMap(group => Object.entries(db[group]).flatMap(([slot, definition]) =>
    definition.options.filter(item => item.level > 0).map(item => ({
      key: partKey(group, slot, item.id), item,
    })))).sort((a, b) => a.item.level - b.item.level);
  const referenceBuild = physics.fromDefaults();
  const referenceSignature = physics.signature(referenceBuild);
  const referenceLaps = new Map();
  const exportTemplate = document.documentElement.cloneNode(true);

  function create(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, className, action) {
    const node = create('button', className, text);
    node.type = 'button';
    if (action) node.addEventListener('click', action);
    return node;
  }

  function makeSwitch(name, checked, className = '') {
    const control = button('', ('toggle-switch ' + className).trim());
    control.setAttribute('role', 'switch');
    control.setAttribute('aria-label', name);
    control.setAttribute('aria-checked', String(checked));
    control.title = name;
    return control;
  }

  function label(name, value, unit, className = 'spec-row') {
    const row = create('div', className);
    const data = create('dd', 'mono', value);
    if (unit) data.append(create('small', '', unit));
    row.append(create('dt', '', name), data);
    return row;
  }

  function elapsed(seconds) {
    if (!Number.isFinite(seconds)) return '—';
    const ms = Math.round(seconds * 1000);
    const minutes = Math.floor(ms / 60000);
    const rest = (ms % 60000 / 1000).toFixed(3).padStart(6, '0');
    return minutes + ':' + rest;
  }

  function lapRecords(records) {
    return Object.fromEntries(Object.entries(records ?? {})
      .filter(([track, result]) => tracks.has(track) && Number.isFinite(result?.time)));
  }

  function bestLapTimes(builds, field, stored) {
    return Object.fromEntries(db.tracks.flatMap(track => {
      const previous = stored?.[track.id];
      const time = builds.reduce((best, record) => Math.min(best, record[field][track.id]?.time ?? Infinity),
        Number.isFinite(previous) ? previous : Infinity);
      return Number.isFinite(time) ? [[track.id, time]] : [];
    }));
  }

  function read() {
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(rules.persistenceKey));
    } catch {
      saved = null;
    }
    const usable = saved?.version === rules.version ? saved : {};
    const matchingBalance = usable.lapRevision === rules.lapRevision;
    const builds = (Array.isArray(usable.builds) ? usable.builds : [])
      .filter(record => record?.id && record.build).map(record => {
        const records = lapRecords(record.records);
        const earlier = lapRecords(record.previousRecords);
        return {
          id: String(record.id), build: physics.fromDefaults(record.build),
          records: matchingBalance ? records : {},
          previousRecords: matchingBalance ? earlier : {...earlier, ...records},
        };
      });
    const readProgress = usable.progress ?? {};
    const bestTimes = bestLapTimes(builds, 'records', matchingBalance ? usable.bestTimes : undefined);
    const previousBestTimes = bestLapTimes(builds, 'previousRecords', matchingBalance
      ? usable.previousBestTimes : {...usable.previousBestTimes, ...usable.bestTimes});
    const savedColors = Array.isArray(usable.savedColors) ? usable.savedColors.map(color => physics.paintOf(color).id) : [];
    return {
      version: rules.version,
      lapRevision: rules.lapRevision,
      draft: physics.fromDefaults(usable.draft),
      nextId: Math.max(Number.isSafeInteger(usable.nextId) ? usable.nextId : 1, builds.length + 1),
      builds,
      bestTimes,
      previousBestTimes,
      savedColors: [...new Set(savedColors.filter(color => color.startsWith('#')))],
      garageSort: db.garage.sorts.find(sort => sort.id === usable.garageSort)?.id ?? db.garage.sorts[0].id,
      garageTrack: tracks.has(usable.garageTrack) ? usable.garageTrack
        : tracks.has(usable.trackId) ? usable.trackId : db.tracks[0].id,
      trackId: tracks.has(usable.trackId) ? usable.trackId : db.tracks[0].id,
      progress: {
        legacyRounds: Number.isSafeInteger(readProgress.legacyRounds) ? Math.max(0, readProgress.legacyRounds)
          : Array.isArray(readProgress.tested) ? readProgress.tested.length : 0,
        milestones: Object.fromEntries(db.tracks.map(track => {
          const count = readProgress.milestones?.[track.id];
          return [track.id, Number.isSafeInteger(count) && count > 0 ? count : 0];
        })),
        unlocked: Array.isArray(readProgress.unlocked) ? readProgress.unlocked.filter(id => researchParts.some(part => part.key === id)) : [],
      },
    };
  }

  const state = read();
  let noticeTimeout;
  let storageWarning;
  function announce(message) {
    const box = byId('notice');
    clearTimeout(noticeTimeout);
    box.textContent = message;
    box.hidden = false;
    noticeTimeout = setTimeout(() => { box.hidden = true; }, rules.noticeMilliseconds);
  }

  function persist() {
    try {
      localStorage.setItem(rules.persistenceKey, JSON.stringify(state));
      return true;
    } catch {
      if (!storageWarning) {
        storageWarning = true;
        announce(copy.storageError);
      }
      return false;
    }
  }

  function problem(build) {
    if (physics.price(build) > rules.budget) return copy.overBudget;
    const fitment = physics.fitment(build);
    return fitment ? format(db.compatibility[fitment.key], fitment) : '';
  }

  function available(group, slot, item) {
    return item.level === 0 || state.progress.unlocked.includes(partKey(group, slot, item.id));
  }

  const markers = new Map();
  const photoCache = new Map();
  const photoQueue = [];
  const photoJobs = new WeakMap();
  let photoObserver;
  let photoFrame;
  const viewsByName = new Map();
  let showroom;
  let cameraView = 'threeQuarter';
  let currentPage;
  let currentGroup = groups[0];
  const activeSlots = Object.fromEntries(groups.map(group => [group, Object.keys(db[group])[0]]));
  const garageSelection = new Set();
  const importedVehicles = new Map();
  let testSelection = ['draft'];
  let nextImportedId = 1;
  let importing;
  let running;
  let latest;
  let pendingLoad;
  let pendingDelete;
  let specBubble;
  let specAnchor;
  let specBubbleTimer;

  function themeName() {
    return document.documentElement.dataset.theme ?? rules.theme.default;
  }

  function applyTheme(mode, save = false) {
    const details = rules.theme.modes[mode];
    document.documentElement.dataset.theme = mode;
    document.querySelector('meta[name="theme-color"]').content = details.browserTint;
    byId('theme-label').textContent = copy[details.switchLabel];
    byId('theme-switch').title = copy[details.switchLabel];
    if (save) {
      try {
        localStorage.setItem(rules.theme.storageKey, mode);
      } catch {}
    }
    if (currentPage === 'test') {
      showLineup();
      showResults();
      paintTelemetry(running, running?.time ?? 0);
    }
  }

  function start() {
    document.title = copy.title;
    document.querySelectorAll('[data-copy]').forEach(node => { node.textContent = copy[node.dataset.copy]; });
    byId('budget-meter').setAttribute('aria-label', copy.spent);
    byId('budget-meter').setAttribute('aria-valuemin', '0');
    byId('budget-meter').setAttribute('aria-valuemax', String(rules.budget));
    byId('paint-picker').setAttribute('aria-label', copy.presetPaints);
    byId('saved-paint-picker').setAttribute('aria-label', copy.savedPaints);
    byId('paint-channels').setAttribute('aria-label', copy.paintChannels);
    byId('views').setAttribute('aria-label', copy.showroomViews);
    byId('group-picker').setAttribute('aria-label', copy.parts);
    byId('track-map').setAttribute('aria-label', copy.trackMap);
    byId('speed-chart').setAttribute('aria-label', copy.speedChart);
    byId('test-lineup').setAttribute('aria-label', copy.testLineup);
    byId('project-name').maxLength = rules.nameLimit;
    applyTheme(themeName());
    byId('theme-switch').addEventListener('click', () => {
      applyTheme(Object.keys(rules.theme.modes).find(mode => mode !== themeName()), true);
    });

    db.paints.forEach(paint => addSwatch(paint, 'paint-picker'));
    state.savedColors.forEach(color => addSwatch(physics.paintOf(color), 'saved-paint-picker'));
    const inputPaint = byId('paint-color');
    inputPaint.addEventListener('input', () => changePaint(inputPaint.value));
    inputPaint.addEventListener('change', () => changePaint(inputPaint.value, true));
    const channels = Array.from(byId('paint-channels').querySelectorAll('input'));
    for (const input of channels) {
      input.setAttribute('aria-label', format(copy.paintChannel, {channel: input.dataset.channel}));
      input.addEventListener('change', () => {
        const hex = channels.map(field => Math.round(physics.clamp(Number(field.value) || 0, 0, 255)).toString(16).padStart(2, '0')).join('');
        changePaint('#' + hex, true);
      });
    }
    byId('save-paint').addEventListener('click', savePaint);
    setOptions('build-group', db.garage.groups.map(group => [group.id, group.name]), state.draft.group, false);
    byId('build-group').addEventListener('change', event => {
      state.draft.group = event.target.value;
      persist();
    });
    byId('reset-build').addEventListener('click', resetBuild);
    byId('ride-height-shortcut').addEventListener('click', () => {
      activeSlots.tuning = 'rideHeight';
      selectPartGroup('tuning');
      byId('parts-grid').querySelector('[aria-pressed="true"]')?.focus({preventScroll: true});
    });
    for (const view of views) {
      const item = button(copy[view], '', () => setCamera(view));
      viewsByName.set(view, item);
      byId('views').append(item);
    }
    markView();

    document.querySelectorAll('[data-page-link]').forEach(node =>
      node.addEventListener('click', () => navigate(node.dataset.pageLink)));
    document.querySelectorAll('[data-group]').forEach(node => node.addEventListener('click', () => {
      if (currentGroup !== node.dataset.group) selectPartGroup(node.dataset.group);
    }));
    const name = byId('project-name');
    name.addEventListener('input', () => resizeName(name));
    name.addEventListener('change', () => {
      state.draft.name = physics.fromDefaults({name: name.value}).name;
      name.value = state.draft.name;
      resizeName(name);
      persist();
    });
    name.addEventListener('keydown', event => { if (event.key === 'Enter') name.blur(); });
    byId('save-vehicle').addEventListener('click', saveDraft);
    byId('test-draft').addEventListener('click', () => prepare('draft', ...testSelection));
    byId('garage-compare').addEventListener('click', openGarageComparison);
    setOptions('garage-sort', db.garage.sorts.map(sort => [sort.id, sort.name]), state.garageSort, false);
    setTrackOptions('garage-sort-track', state.garageTrack);
    byId('garage-sort').addEventListener('change', event => {
      state.garageSort = event.target.value;
      persist();
      showGarage();
    });
    byId('garage-sort-track').addEventListener('change', event => {
      state.garageTrack = event.target.value;
      persist();
      showGarage();
    });
    byId('garage-load').addEventListener('close', settleLoad);
    byId('garage-comparison').addEventListener('close', settleComparison);
    byId('garage-delete').addEventListener('close', settleDelete);
    byId('track-select').addEventListener('change', event => {
      state.trackId = event.target.value;
      persist();
      latest = undefined;
      showTest();
    });
    byId('test-vehicle-picker').addEventListener('change', event => addTestVehicle(event.target.value));
    const vehicleFiles = byId('vehicle-files');
    byId('import-vehicles').addEventListener('click', () => vehicleFiles.click());
    vehicleFiles.addEventListener('change', () => {
      const files = Array.from(vehicleFiles.files);
      vehicleFiles.value = '';
      if (files.length) importVehicleFiles(files);
    });
    byId('start-test').addEventListener('click', run);
    byId('skip-replay').addEventListener('click', () => { if (running?.entries) finish(); });
    byId('export-game').addEventListener('click', exportSingleFile);
    window.addEventListener('hashchange', restorePage);
    window.addEventListener('resize', positionSpecBubble);
    window.addEventListener('scroll', positionSpecBubble, {passive: true});
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') hideSpecBubble();
    });
    const resize = new ResizeObserver(() => {
      if (currentPage === 'test') paintTelemetry(running, running?.time ?? 0);
    });
    resize.observe(byId('track-map'));
    resize.observe(byId('speed-chart'));
    restorePage();
  }

  function restorePage() {
    const key = location.hash.slice(1);
    showPage(pages.includes(key) ? key : 'workshop');
  }

  function navigate(page) {
    if (page !== currentPage) {
      history.pushState(null, '', '#' + page);
      window.scrollTo(0, 0);
    }
    showPage(page);
  }

  function showPage(page) {
    hideSpecBubble();
    currentPage = page;
    for (const target of pages) byId(target).hidden = target !== page;
    document.querySelectorAll('.navigation [data-page-link]').forEach(node => {
      if (node.dataset.pageLink === page) node.setAttribute('aria-current', 'page');
      else node.removeAttribute('aria-current');
    });
    showProgress();
    if (page === 'workshop') {
      showroom ??= studioArt.create(byId('vehicle-layer'));
      showDraft();
    }
    if (page === 'test') showTest();
    if (page === 'garage') showGarage();
  }

  function showProgress() {
    byId('nav-count').textContent = number.format(state.builds.length);
    byId('round-label').textContent = format(copy.researchLevel, {level: completedRounds() + 1});
    byId('research-count').textContent = state.progress.unlocked.length + ' / ' + researchParts.length;
    const bar = byId('research-ticks');
    bar.replaceChildren(...Array.from({length: rules.researchTickCount}, (_, index) =>
      create('span', (index + 1) / rules.researchTickCount <= state.progress.unlocked.length / researchParts.length ? 'done' : '')));
  }

  function resizeName(node) {
    node.style.width = Math.max(3.5, Array.from(node.value).reduce((width, char) => width + (char.charCodeAt(0) < 128 ? 0.70 : 1), 0) + 0.35) + 'em';
  }

  function markView() {
    for (const [view, node] of viewsByName) node.setAttribute('aria-pressed', String(view === cameraView));
  }

  function setCamera(view) {
    cameraView = view;
    showroom?.setView(view);
    markView();
  }

  function focusPart(slot) {
    cameraView = slot === 'platform' ? 'threeQuarter' : null;
    showroom?.setPartView(slot);
    markView();
  }

  function selectPartGroup(group) {
    currentGroup = group;
    byId('categories').scrollLeft = 0;
    focusPart(group === 'body' ? activeSlots.body : 'platform');
    showCategory();
  }

  function focusStudio(slot) {
    focusPart(slot);
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    byId('design-studio').scrollIntoView({block:'start', behavior:reducedMotion ? 'instant' : 'smooth'});
  }

  function addSwatch(paint, target) {
    const swatch = button('', '', () => changePaint(paint.id, true));
    swatch.style.setProperty('--paint', paint.color);
    swatch.setAttribute('aria-label', paint.name);
    swatch.title = paint.name;
    markers.set(paint.id, swatch);
    byId(target).append(swatch);
  }

  function showPaint() {
    const paint = physics.paintOf(state.draft.paint);
    byId('paint-color').value = paint.color;
    Array.from(byId('paint-channels').querySelectorAll('input')).forEach((input, i) => {
      input.value = parseInt(paint.color.slice(1 + i * 2, 3 + i * 2), 16);
    });
    for (const [id, marker] of markers) marker.setAttribute('aria-pressed', String(id === paint.id));
    byId('saved-paint-row').hidden = !state.savedColors.length;
    byId('save-paint').disabled = markers.has(paint.id);
  }

  function changePaint(value, save = false) {
    state.draft.paint = physics.paintOf(value).id;
    showPaint();
    showroom?.setBuild(state.draft);
    if (save) persist();
  }

  function savePaint() {
    const paint = physics.paintOf(state.draft.paint);
    if (markers.has(paint.id)) return;
    state.savedColors.push(paint.id);
    addSwatch(paint, 'saved-paint-picker');
    showPaint();
    persist();
    announce(format(copy.paintSaved, {color: paint.name}));
  }

  function resetBuild() {
    const {name, group, paint} = state.draft;
    state.draft = physics.fromDefaults({name, group, paint});
    persist();
    showDraft();
    if (currentGroup === 'body') focusPart(activeSlots.body);
    announce(copy.buildReset);
  }

  function showDraft() {
    const draft = state.draft;
    const name = byId('project-name');
    if (document.activeElement !== name) {
      name.value = draft.name;
      resizeName(name);
    }
    byId('build-group').value = draft.group;
    byId('reset-build').disabled = physics.signature(draft) === referenceSignature;
    showPaint();
    showroom.setBuild(draft);
    const warning = problem(draft);
    byId('save-vehicle').disabled = Boolean(warning);
    byId('test-draft').disabled = Boolean(warning);
    showWarning('build-warning', warning);
    const cost = physics.price(draft);
    byId('remaining').textContent = number.format(rules.budget - cost);
    byId('spent').textContent = credit(cost);
    byId('budget-limit').textContent = format(copy.budgetOf, {value: number.format(rules.budget)});
    const meter = byId('budget-meter');
    meter.setAttribute('aria-valuenow', String(cost));
    byId('budget-fill').style.width = physics.clamp(cost / rules.budget, 0, 1) * 100 + '%';
    byId('specs').replaceChildren(...specRows(draft));
    showCategory();
    showProgress();
  }

  function vehicleSpecs(build, garage = false) {
    const car = physics.vehicle(build);
    const stats = physics.probe(car, garage);
    const ps = number.format(Math.round(stats.power));
    const power = garage ? [copy.power, ps + ' ' + copy.powerUnit + ' / ' + number.format(Math.round(stats.horsepower)), copy.hpUnit]
      : [copy.power, ps, copy.powerUnit];
    const rows = [
      power,
      [copy.mass, number.format(Math.round(stats.mass)), copy.massUnit],
      [copy.ratio, number.format(Math.round(stats.ratio)), copy.ratioUnit],
      [copy.grip, stats.grip.toFixed(2), copy.gripUnit],
      [copy.braking, stats.braking.toFixed(1), copy.distanceUnit],
      [copy.aero, stats.aero.toFixed(0), copy.massUnit],
    ];
    if (garage) rows.splice(2, 0, [copy.zeroToHundred,
      stats.zeroToHundred === null ? copy.noRecord : stats.zeroToHundred.toFixed(2),
      stats.zeroToHundred === null ? '' : copy.secondsUnit], [copy.driveSplit, driveRatio(car.frontDriveShare)]);
    return rows;
  }

  function specRows(build, garage = false) {
    return vehicleSpecs(build, garage).map(([name, value, unit]) => label(name, value, unit));
  }

  function showWarning(id, message) {
    const node = byId(id);
    node.textContent = message;
    node.hidden = !message;
  }

  function showElectronics(grid, focusedPart) {
    const rack = create('div', 'electronics-rack');
    for (const [key, control] of electronicControls) {
      const active = state.draft.tuning[key] === 'on';
      const row = create('article', 'panel electronic-control');
      const header = create('div', 'electronic-heading');
      const title = create('h3', '', control.label);
      const toggle = makeSwitch(control.label, active);
      toggle.dataset.part = key;
      toggle.addEventListener('click', () => {
        state.draft.tuning[key] = active ? 'off' : 'on';
        persist();
        showDraft();
      });
      header.append(title, toggle);
      const setting = physics.option('tuning', key, state.draft.tuning[key]);
      const recommended = physics.recommendPart(state.draft, 'tuning', key);
      row.append(header, create('p', 'electronic-state', active ? copy.enabled : copy.disabled),
        create('p', '', control.detail), create('p', 'electronic-effect', setting.benefit + ' · ' + setting.tradeoff));
      if (recommended) row.append(create('p', 'part-recommended',
        format(copy.recommendedSetting, {setting: recommended === 'on' ? copy.enabled : copy.disabled})));
      rack.append(row);
    }
    grid.replaceChildren(rack);
    if (focusedPart) grid.querySelector('[data-part="' + focusedPart + '"]')?.focus({preventScroll: true});
  }

  function showCategory() {
    const group = currentGroup;
    const slot = activeSlots[group];
    const definition = slot === 'electronics' ? db.electronics : db[group][slot];
    const draft = state.draft;
    const platform = physics.option('body', 'platform', draft.body.platform);
    const categories = byId('categories');
    const focusedCategory = categories.contains(document.activeElement) ? document.activeElement?.dataset.slot : '';
    const oldScroll = categories.scrollLeft;
    document.querySelectorAll('[data-group]').forEach(node => node.setAttribute('aria-pressed', String(node.dataset.group === group)));
    const slots = Object.entries(db[group]).filter(([, entry]) => entry.control !== 'toggle');
    if (group === 'tuning') slots.push(['electronics', db.electronics]);
    const enabled = format(copy.electronicsEnabled, {count: electronicControls.filter(([key]) => draft.tuning[key] === 'on').length});
    categories.replaceChildren(...slots.map(([key, category]) => {
      const part = key === 'electronics' ? undefined : physics.option(group, key, draft[group][key]);
      const row = button('', 'category-button', () => {
        activeSlots[group] = key;
        if (group === 'body') focusPart(key);
        showCategory();
      });
      row.dataset.slot = key;
      row.setAttribute('aria-pressed', String(slot === key));
      const icon = create('span', 'category-symbol');
      icon.append(drawing.partImage(category.icon, part));
      const description = create('span');
      const summary = key === 'torqueSplit' ? driveRatio(physics.driveShare(platform, part)) : part?.name ?? enabled;
      description.append(create('span', 'category-label', category.label), create('span', 'category-value', summary));
      row.append(icon, description);
      return row;
    }));
    if (focusedCategory) categories.querySelector('[data-slot="' + focusedCategory + '"]')?.focus({preventScroll: true});
    categories.scrollLeft = oldScroll;

    byId('category-name').textContent = definition.label;
    byId('category-detail').textContent = definition.detail;
    byId('ride-height-shortcut').hidden = group !== 'parts' || slot !== 'suspension';
    const grid = byId('parts-grid');
    const focusedPart = grid.contains(document.activeElement) ? document.activeElement?.dataset.part : '';
    if (slot === 'electronics') {
      byId('category-count').textContent = enabled;
      showElectronics(grid, focusedPart);
      return;
    }
    const current = physics.option(group, slot, draft[group][slot]);
    const priced = physics.price(draft) - current.price;
    const recommended = physics.recommendPart(draft, group, slot);
    const engine = physics.option('parts', 'engine', draft.parts.engine);
    const entries = definition.options.map(item => ({
      item, locked: !available(group, slot, item),
      fitment: slot === 'engine' ? physics.engineFitment(platform, item) :
        slot === 'platform' ? physics.engineFitment(item, engine) : null,
    }));
    byId('category-count').textContent = format(copy.options, {
      available: entries.filter(entry => !entry.locked && !entry.fitment).length,
      total: entries.length,
    });
    grid.replaceChildren(...entries.map(({item, locked, fitment}) => {
      const selected = current.id === item.id;
      const expensive = !selected && !locked && !fitment && priced + item.price > rules.budget;
      const card = button('', 'part-card', () => {
        draft[group][slot] = item.id;
        persist();
        showDraft();
        if (group === 'body') focusStudio(slot);
      });
      card.dataset.part = item.id;
      card.setAttribute('aria-pressed', String(selected));
      card.disabled = !selected && Boolean(locked || expensive || fitment);
      card.classList.toggle('is-locked', locked);
      card.classList.toggle('is-expensive', expensive);
      const top = create('span', 'part-top');
      const image = create('span', 'part-image');
      image.append(drawing.partImage(definition.icon, item));
      top.append(image);
      const status = selected ? copy.fitted : fitment ? copy.engineBayTooSmall : locked ? copy.locked : expensive ? copy.overBudgetLabel : '';
      if (status) top.append(create('span', 'part-status', status));
      let metrics = item.detail;
      if (slot === 'engine') metrics += ' · ' + item.mass + ' ' + copy.massUnit;
      if (slot === 'torqueSplit') metrics = driveRatio(physics.driveShare(platform, item)) + ' · ' + metrics;
      card.append(top, create('span', 'part-title', item.name), create('span', 'part-detail', metrics),
        create('span', 'part-price mono', credit(item.price)));
      if (item.id === recommended) card.append(create('span', 'part-recommended', copy.recommended));
      const trades = create('span', 'part-trades');
      const trade = (text, negative) => {
        const node = create('span', 'part-trade' + (negative ? ' negative' : ''));
        node.append(create('span', '', negative ? '−' : '+'), document.createTextNode(text));
        return node;
      };
      if (item.benefit) trades.append(trade(item.benefit, false));
      if (item.tradeoff) trades.append(trade(item.tradeoff, true));
      if (!item.benefit && group === 'body') {
        const delta = item.price - current.price;
        trades.append(create('span', 'part-trade mono', format(copy.costDelta, {delta: sign(delta) + credit(Math.abs(delta))})));
      }
      if (locked) {
        const category = trackCategories.get(item.research);
        trades.append(create('span', 'part-trade', format(copy.unlocksAfter, {category})));
      } else if (expensive) {
        trades.append(create('span', 'part-trade', copy.overBudget));
      }
      if (fitment) trades.append(create('span', 'part-trade', format(db.compatibility[fitment.key], fitment)));
      if (trades.childNodes.length) card.append(trades);
      return card;
    }));
    if (focusedPart) grid.querySelector('[data-part="' + focusedPart + '"]')?.focus({preventScroll: true});
  }

  function buildIdentity(build) {
    return JSON.stringify([build.name, build.group, build.paint, physics.signature(build)]);
  }

  function savedCar(build) {
    const key = buildIdentity(build);
    const match = state.builds.find(record => buildIdentity(record.build) === key);
    if (match) return {record: match, new: false};
    const record = {id: 'car-' + state.nextId++, build: physics.fromDefaults(build), records: {}, previousRecords: {}};
    state.builds.unshift(record);
    return {record, new: true};
  }

  function saveDraft() {
    const warning = problem(state.draft);
    if (warning) return announce(warning);
    const result = savedCar(state.draft);
    announce(format(result.new ? copy.saved : copy.savedAlready, {name: result.record.build.name}));
    persist();
    showProgress();
  }

  function rankGarage(records, order, trackId) {
    if (order === 'release') return records;
    return records.map(record => {
      if (order === 'price') return {record, rank: 0, value: physics.price(record.build)};
      const lap = record.records[trackId];
      const earlier = record.previousRecords[trackId];
      return {record, rank: lap ? 0 : earlier ? 1 : 2, value: lap?.time ?? earlier?.time ?? Infinity};
    }).sort((a, b) => a.rank - b.rank || (a.value === b.value ? 0 : a.value - b.value)).map(entry => entry.record);
  }

  function putPhoto(job, image) {
    if (image) {
      job.image.src = image;
      job.image.hidden = false;
      job.status.hidden = true;
    } else {
      job.status.textContent = copy.garageShotUnavailable;
    }
  }

  function paintNextPhoto() {
    photoFrame = 0;
    const job = photoQueue.shift();
    if (!job) return;
    if (job.figure.isConnected && currentPage === 'garage') {
      if (!photoCache.has(job.key)) {
        let image;
        try {
          image = studioArt.capture(job.build);
        } catch (error) {
          console.error(error);
        }
        photoCache.set(job.key, image ?? null);
        if (photoCache.size > rules.showroom.captureCache) photoCache.delete(photoCache.keys().next().value);
      }
      putPhoto(job, photoCache.get(job.key));
    }
    if (photoQueue.length) photoFrame = requestAnimationFrame(paintNextPhoto);
  }

  function queuePhoto(job) {
    photoQueue.push(job);
    if (!photoFrame) photoFrame = requestAnimationFrame(paintNextPhoto);
  }

  function garagePhoto(build) {
    const figure = create('figure', 'stage garage-shot');
    figure.style.aspectRatio = rules.showroom.captureWidth + '/' + rules.showroom.captureHeight;
    const floor = create('div', 'stage-floor');
    floor.setAttribute('aria-hidden', 'true');
    const image = create('img');
    image.alt = format(copy.garageShot, {name: build.name});
    image.hidden = true;
    image.decoding = 'async';
    const status = create('figcaption', 'shot-status', copy.garageShotLoading);
    figure.append(floor, image, status);
    const job = {build, figure, image, status, key: studioArt.photoKey(build)};
    if (photoCache.has(job.key)) {
      putPhoto(job, photoCache.get(job.key));
    } else if ('IntersectionObserver' in window) {
      photoJobs.set(figure, job);
      photoObserver ??= new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          photoObserver.unobserve(entry.target);
          queuePhoto(photoJobs.get(entry.target));
        }
      });
      photoObserver.observe(figure);
    } else {
      queuePhoto(job);
    }
    return figure;
  }

  function hideSpecBubble(card = specAnchor) {
    if (!specAnchor || card !== specAnchor) return;
    clearTimeout(specBubbleTimer);
    specAnchor = undefined;
    specBubble.hidden = true;
  }

  function scheduleSpecBubbleHide(card) {
    if (!card || card !== specAnchor) return;
    clearTimeout(specBubbleTimer);
    specBubbleTimer = setTimeout(() => hideSpecBubble(card), 140);
  }

  function positionSpecBubble() {
    if (!specAnchor) return;
    const anchor = specAnchor.getBoundingClientRect();
    const {clientWidth: screenWidth, clientHeight: screenHeight} = document.documentElement;
    if (!specAnchor.isConnected || anchor.bottom <= 0 || anchor.top >= screenHeight) {
      hideSpecBubble();
      return;
    }
    const {width, height} = specBubble.getBoundingClientRect();
    const gap = 10;
    const edge = 12;
    const choices = [
      {side:'right', space:screenWidth - anchor.right, size:width, horizontal:true},
      {side:'left', space:anchor.left, size:width, horizontal:true},
      {side:'above', space:anchor.top, size:height, horizontal:false},
      {side:'below', space:screenHeight - anchor.bottom, size:height, horizontal:false},
    ];
    const {side, horizontal} = choices.find(choice => choice.space >= choice.size + gap + edge) ??
      choices.reduce((best, choice) => choice.space / choice.size > best.space / best.size ? choice : best);
    const centerX = (anchor.left + anchor.right) / 2;
    const centerY = (anchor.top + anchor.bottom) / 2;
    const x = horizontal ? (side === 'right' ? anchor.right + gap : anchor.left - width - gap)
      : physics.clamp(centerX - width / 2, edge, Math.max(edge, screenWidth - width - edge));
    const y = horizontal ? physics.clamp(centerY - height / 2, edge, Math.max(edge, screenHeight - height - edge))
      : (side === 'below' ? anchor.bottom + gap : anchor.top - height - gap);
    const arrow = horizontal ? physics.clamp(centerY - y, 15, height - 15) : physics.clamp(centerX - x, 15, width - 15);
    specBubble.dataset.side = side;
    specBubble.style.left = x + 'px';
    specBubble.style.top = y + 'px';
    specBubble.style.setProperty('--bubble-arrow', arrow + 'px');
  }

  function showSpecBubble(card, specs) {
    if (!specBubble) {
      specBubble = create('div', 'garage-spec-bubble');
      specBubble.setAttribute('aria-hidden', 'true');
      specBubble.addEventListener('pointerenter', () => clearTimeout(specBubbleTimer));
      specBubble.addEventListener('pointerleave', () => scheduleSpecBubbleHide(specAnchor));
      document.body.append(specBubble);
    }
    clearTimeout(specBubbleTimer);
    specAnchor = card;
    const list = create('dl', 'garage-spec-grid');
    list.append(...Array.from(specs.children, row => row.cloneNode(true)));
    specBubble.replaceChildren(create('p', 'garage-spec-bubble-title', copy.vehicleSpecs), list);
    specBubble.hidden = false;
    positionSpecBubble();
  }

  function deleteFromGarage(record) {
    hideSpecBubble();
    const dialog = byId('garage-delete');
    pendingDelete = record.id;
    dialog.returnValue = 'cancel';
    byId('delete-name').textContent = record.build.name;
    dialog.showModal();
  }

  function requestLoad(record) {
    const dialog = byId('garage-load');
    if (dialog.open || pendingLoad) return;
    hideSpecBubble();
    pendingLoad = record.id;
    dialog.returnValue = 'cancel';
    byId('load-description').textContent = format(copy.saveBeforeLoadDetail, {draft: state.draft.name, name: record.build.name});
    const warning = problem(state.draft);
    showWarning('load-warning', warning);
    byId('save-and-load').disabled = Boolean(warning);
    dialog.showModal();
  }

  function settleLoad() {
    const id = pendingLoad;
    pendingLoad = null;
    const choice = byId('garage-load').returnValue;
    if (choice !== 'save' && choice !== 'discard') return;
    const record = state.builds.find(car => car.id === id);
    if (!record) return;
    const draft = state.draft;
    if (choice === 'save') {
      const warning = problem(draft);
      if (warning) return announce(warning);
      savedCar(draft);
    }
    state.draft = physics.fromDefaults(record.build);
    const stored = persist();
    navigate('workshop');
    if (currentGroup === 'body') focusPart(activeSlots.body);
    announce(stored ? format(choice === 'save' ? copy.loadedWithSaved : copy.loaded, {draft: draft.name, name: record.build.name}) : copy.storageError);
  }

  function garageLap(record, trackId) {
    const lap = record.records[trackId];
    const earlier = record.previousRecords[trackId];
    return {
      time: lap ? elapsed(lap.time) : earlier ? format(copy.previousLapRecord, {lap: elapsed(earlier.time)}) : copy.noRecord,
      historic: !lap && Boolean(earlier),
    };
  }

  function updateGarageSelection() {
    const count = garageSelection.size;
    const maximum = db.garage.compareCount;
    byId('garage-compare-label').textContent = format(copy.garageCompare, {count, maximum});
    byId('garage-compare').disabled = count !== maximum;
    for (const control of byId('garage-content').querySelectorAll('[data-compare-car]')) {
      control.checked = garageSelection.has(control.dataset.compareCar);
      control.disabled = count === maximum && !control.checked;
    }
  }

  function openGarageComparison() {
    if (garageSelection.size !== db.garage.compareCount) return;
    const dialog = byId('garage-comparison');
    if (dialog.open) return;
    hideSpecBubble();
    const records = [...garageSelection].map(id => state.builds.find(record => record.id === id));
    const heading = create('tr');
    heading.append(...[copy.vehicleSpecs, ...records.map(({build}) => build.name)].map(name => {
      const cell = create('th', '', name);
      cell.scope = 'col';
      return cell;
    }));
    byId('comparison-head').replaceChildren(heading);
    const columns = records.map(record => [
      [db.parts.engine.label, physics.option('parts', 'engine', record.build.parts.engine).name],
      [copy.vehiclePrice, credit(physics.price(record.build))],
      ...vehicleSpecs(record.build, true),
      ...db.tracks.map(track => [track.name, garageLap(record, track.id).time]),
    ]);
    byId('comparison-body').replaceChildren(...columns[0].map(([name], index) => {
      const row = create('tr');
      const header = create('th', '', name);
      header.scope = 'row';
      row.append(header, ...columns.map(column => {
        const [, value, unit] = column[index];
        return create('td', '', unit ? value + ' ' + unit : value);
      }));
      return row;
    }));
    dialog.returnValue = 'cancel';
    dialog.showModal();
  }

  function settleComparison() {
    if (byId('garage-comparison').returnValue === 'test' && garageSelection.size === db.garage.compareCount) {
      prepare(...garageSelection);
    }
  }

  function removeSavedCar(id) {
    const record = state.builds.find(entry => entry.id === id);
    if (!record) return null;
    state.builds = state.builds.filter(entry => entry.id !== id);
    garageSelection.delete(id);
    const key = buildIdentity(record.build);
    running?.discarded.add(key);
    if (latest?.entries.some(entry => !entry.imported && buildIdentity(entry.build) === key)) latest = undefined;
    if (testSelection.includes(id)) {
      testSelection = testSelection.filter(entry => entry !== id);
      if (!testSelection.length) testSelection.push('draft');
    }
    return record;
  }

  function settleDelete() {
    const id = pendingDelete;
    pendingDelete = null;
    if (byId('garage-delete').returnValue !== 'delete' || !id) return;
    const record = removeSavedCar(id);
    if (!record) return;
    persist();
    showProgress();
    if (currentPage === 'garage') {
      showGarage();
      const next = state.builds.length ? byId('garage-sort') : byId('garage-content').querySelector('button');
      next?.focus({preventScroll: true});
    }
    announce(format(copy.removedVehicle, {name: record.build.name}));
  }

  function garageCard(record) {
    const {build} = record;
    const engine = physics.option('parts', 'engine', build.parts.engine);
    const card = create('article', 'panel garage-card');
    card.style.setProperty('--car-color', physics.paintOf(build.paint).color);
    const info = create('div', 'garage-card-heading');
    info.append(create('h3', '', build.name), create('p', 'garage-meta', engine.name),
      create('strong', 'garage-cost mono', credit(physics.price(build))));
    const records = create('dl', 'garage-records');
    for (const track of db.tracks) {
      const {time, historic} = garageLap(record, track.id);
      const row = label(track.name, time);
      if (historic) row.classList.add('historic-record');
      if (state.garageSort === 'lap' && state.garageTrack === track.id) row.classList.add('ranked-record');
      records.append(row);
    }
    const data = create('div', 'garage-data');
    const specs = create('dl', 'garage-spec-grid garage-spec-preview');
    specs.id = 'garage-specs-' + record.id;
    specs.append(...specRows(build, true));
    data.append(records, specs);
    const specToggle = makeSwitch(copy.vehicleSpecs, false, 'garage-spec-toggle');
    specToggle.setAttribute('aria-controls', specs.id);
    info.append(specToggle);
    const showSpecs = visible => {
      specs.hidden = !visible;
      data.classList.toggle('showing-specs', visible);
      specToggle.setAttribute('aria-checked', String(visible));
    };
    showSpecs(false);
    card.addEventListener('pointerenter', event => {
      if (event.pointerType === 'mouse' && specs.hidden) showSpecBubble(card, specs);
    });
    card.addEventListener('pointerleave', event => {
      if (event.pointerType === 'mouse') scheduleSpecBubbleHide(card);
    });
    card.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !specs.hidden) {
        showSpecs(false);
      }
    });
    specToggle.addEventListener('click', () => {
      hideSpecBubble(card);
      showSpecs(specs.hidden);
    });
    const compare = create('label', 'garage-compare-choice');
    const checkbox = create('input');
    checkbox.type = 'checkbox';
    checkbox.dataset.compareCar = record.id;
    checkbox.setAttribute('aria-label', format(copy.garageSelectVehicle, {name: build.name}));
    checkbox.addEventListener('change', () => {
      if (!checkbox.checked) garageSelection.delete(record.id);
      else if (garageSelection.size < db.garage.compareCount) garageSelection.add(record.id);
      updateGarageSelection();
    });
    compare.append(checkbox, create('span', '', copy.garageSelect));
    const actions = create('div', 'garage-buttons');
    actions.append(button(copy.load, 'button secondary', () => requestLoad(record)),
      button(copy.test, 'button secondary', () => prepare(record.id)),
      button(copy.exportVehicle, 'button secondary', () => exportVehicle(build)),
      button(copy.removeVehicle, 'button danger', () => deleteFromGarage(record)));
    card.append(garagePhoto(build), info, compare, data, actions);
    return card;
  }

  function showGarage() {
    hideSpecBubble();
    const target = byId('garage-content');
    photoObserver?.disconnect();
    cancelAnimationFrame(photoFrame);
    photoFrame = 0;
    photoQueue.length = 0;
    byId('garage-total').textContent = format(copy.quantity, {count: state.builds.length});
    byId('garage-sort-tools').hidden = !state.builds.length;
    byId('garage-sort-track-label').hidden = state.garageSort !== 'lap';
    if (!state.builds.length) {
      const blank = create('section', 'panel garage-empty');
      blank.append(create('h2', '', copy.emptyGarage), create('p', '', copy.emptyGarageDetail),
        button(copy.goWorkshop, 'button primary', () => navigate('workshop')));
      target.replaceChildren(blank);
      updateGarageSelection();
      return;
    }
    target.replaceChildren(...db.garage.groups.map(group => {
      const section = create('section', 'garage-group');
      const members = rankGarage(state.builds.filter(record => record.build.group === group.id), state.garageSort, state.garageTrack);
      const header = create('header', 'garage-group-heading');
      header.append(create('h2', '', group.name), create('span', 'catalogue-count mono', format(copy.quantity, {count: members.length})));
      section.append(header);
      if (members.length) {
        const grid = create('div', 'garage-grid');
        grid.append(...members.map(garageCard));
        section.append(grid);
      } else {
        section.append(create('p', 'panel garage-group-empty', copy.emptyGroup));
      }
      return section;
    }));
    updateGarageSelection();
  }

  function testVehicles() {
    return [
      {id: 'draft', build: state.draft, label: format(copy.draft, {name: state.draft.name})},
      ...state.builds.map(({id, build}) => ({id, build, label: build.name})),
      ...importedVehicles.values(),
    ];
  }

  function selectedTestVehicles(vehicles = testVehicles()) {
    return testSelection.map(id => vehicles.find(vehicle => vehicle.id === id)).filter(Boolean);
  }

  function prepare(...ids) {
    if (!running) {
      testSelection = [...new Set(ids)].slice(0, rules.maxTestVehicles);
      latest = undefined;
    }
    navigate('test');
  }

  function selectOption(value, name) {
    const option = create('option', '', name);
    option.value = value;
    return option;
  }

  function setSelect(id, items, selected, disabled) {
    const node = byId(id);
    node.replaceChildren(...items);
    node.value = selected;
    node.disabled = disabled;
  }

  function setOptions(id, choices, selected, disabled = Boolean(running)) {
    setSelect(id, choices.map(([value, name]) => selectOption(value, name)), selected, disabled);
  }

  function setTrackOptions(id, selected, disabled = false) {
    const categories = db.trackCategories.map(category => {
      const group = create('optgroup');
      group.label = category.name;
      group.append(...db.tracks.filter(track => track.category === category.id).map(track => selectOption(track.id, track.name)));
      return group;
    });
    setSelect(id, categories, selected, disabled);
  }

  function addTestVehicle(id) {
    const candidate = testVehicles().find(vehicle => vehicle.id === id);
    if (!candidate || running || importing || testSelection.length >= rules.maxTestVehicles) return;
    const key = buildIdentity(candidate.build);
    if (selectedTestVehicles().some(({build}) => buildIdentity(build) === key)) {
      byId('test-vehicle-picker').value = '';
      return announce(copy.sameCar);
    }
    testSelection.push(candidate.id);
    latest = undefined;
    showTest();
  }

  function showLineup() {
    const vehicles = testVehicles();
    const selected = selectedTestVehicles(vehicles);
    const choices = vehicles.filter(vehicle => !testSelection.includes(vehicle.id));
    const busy = Boolean(running || importing);
    const {seriesColors} = rules.theme.modes[themeName()];
    const lineup = byId('test-lineup');
    lineup.hidden = !selected.length;
    lineup.replaceChildren(...selected.map(({id, build, label, fileName}, index) => {
      const row = create('li');
      row.style.setProperty('--series', seriesColors[index]);
      if (fileName) row.title = fileName;
      const name = create('span');
      const dot = create('i', 'series-dot');
      dot.setAttribute('aria-hidden', 'true');
      name.append(dot, document.createTextNode(label));
      const remove = button(copy.removeTestVehicle, 'text-button', () => {
        testSelection = testSelection.filter(vehicle => vehicle !== id);
        latest = undefined;
        showTest();
        byId('test-vehicle-picker').focus({preventScroll: true});
      });
      remove.setAttribute('aria-label', format(copy.removeNamedTestVehicle, {name: build.name}));
      remove.disabled = busy;
      row.append(name, remove);
      return row;
    }));
    byId('test-lineup-count').textContent = format(copy.testLineupCount, {count: selected.length, maximum: rules.maxTestVehicles});
    setOptions('test-vehicle-picker', [['', copy.chooseTestVehicle], ...choices.map(vehicle => [vehicle.id, vehicle.label])], '',
      busy || !choices.length || selected.length >= rules.maxTestVehicles);
    const importer = byId('import-vehicles');
    importer.disabled = busy;
    importer.textContent = importing ? copy.importingVehicles : copy.importVehicles;
    byId('file-test-note').hidden = !selected.some(vehicle => vehicle.imported);
  }

  function compareProblem(vehicles) {
    if (!vehicles.length) return copy.noTestVehicle;
    if (new Set(vehicles.map(({build}) => buildIdentity(build))).size !== vehicles.length) return copy.sameCar;
    for (const {build} of vehicles) {
      const warning = problem(build);
      if (warning) return warning;
    }
    return '';
  }

  function bestTime(track) {
    return state.bestTimes[track.id] ?? Infinity;
  }

  function referenceLap(track) {
    if (!referenceLaps.has(track.id)) referenceLaps.set(track.id, physics.simulate(referenceBuild, track));
    return referenceLaps.get(track.id);
  }

  function completedRounds() {
    return state.progress.legacyRounds + Object.values(state.progress.milestones).reduce((sum, count) => sum + count, 0);
  }

  function researchGoal(track, previous = bestTime(track)) {
    const progress = state.progress;
    const rewards = researchParts.filter(part => part.item.research === track.category &&
      !progress.unlocked.includes(part.key)).slice(0, rules.unlocksPerRound);
    if (!rewards.length) return null;
    const ratios = rules.researchTargetRatios;
    const ratio = ratios[Math.min(progress.milestones[track.id], ratios.length - 1)];
    const milestone = Math.floor(referenceLap(track).time * ratio * 1000);
    return {rewards, milliseconds: Math.min(milestone, Math.round(previous * 1000) - 1)};
  }

  function showTest() {
    const track = tracks.get(state.trackId);
    setTrackOptions('track-select', track.id, Boolean(running));
    showLineup();
    byId('track-name').textContent = track.name;
    byId('track-type').textContent = trackCategories.get(track.category);
    byId('track-detail').textContent = track.detail;
    const goal = researchGoal(track);
    const elevations = track.rows.map(row => row.z);
    const grades = track.rows.map(row => row.grade * 100);
    const grade = value => value.toFixed(1) + copy.percentUnit;
    byId('track-facts').replaceChildren(
      label(copy.trackLength, (track.length / 1000).toFixed(2), copy.trackDistanceUnit, ''),
      label(copy.trackSurface, track.surface, '', ''),
      label(copy.surfaceGrip, track.grip.toFixed(3), copy.gripMultiplierUnit, ''),
      label(copy.surfaceRoughness, Math.round(track.roughness * 100), copy.percentUnit, ''),
      label(copy.trackAmbient, track.ambient, copy.temperatureUnit, ''),
      label(copy.trackElevation, (Math.max(...elevations) - Math.min(...elevations)).toFixed(1), copy.distanceUnit, ''),
      label(copy.trackGrades, grade(Math.max(...grades)) + ' / ' + grade(Math.min(...grades)), '', ''),
    );
    if (goal) byId('track-facts').append(label(copy.trackTarget, elapsed(goal.milliseconds / 1000), '', 'track-target'));
    const earlier = state.previousBestTimes[track.id];
    if (earlier !== undefined) byId('track-facts').append(label(copy.previousBestForTrack, elapsed(earlier), '', 'historic-record'));
    const rewards = byId('track-rewards');
    if (goal) {
      const names = create('ul');
      names.append(...goal.rewards.map(part => create('li', '', part.item.name)));
      rewards.replaceChildren(create('strong', '', copy.trackRewards), names);
    } else {
      rewards.textContent = copy.trackResearchComplete;
    }
    const message = running ? '' : compareProblem(selectedTestVehicles());
    showWarning('test-warning', message);
    const runButton = byId('start-test');
    runButton.lastElementChild.textContent = running ? copy.running : copy.run;
    runButton.disabled = Boolean(running || importing || message);
    byId('skip-replay').hidden = !running?.entries;
    byId('chart-empty').hidden = Boolean(running?.entries || latest);
    showResults();
    paintTelemetry(running, running?.time ?? 0);
  }

  function paintTelemetry(replay, time) {
    const track = tracks.get(state.trackId);
    const entries = replay?.entries ?? latest?.entries ?? [];
    const positions = entries.map(entry => drawing.replayAt(entry.result, replay ? time : entry.result.time));
    const mode = themeName();
    const {seriesColors} = rules.theme.modes[mode];
    drawing.trackMap(byId('track-map'), track, positions, seriesColors, mode);
    drawing.speedChart(byId('speed-chart'), track, entries, replay ? positions : [], seriesColors, mode);
    const telemetry = byId('circuit-telemetry');
    const values = [
      [copy.lap, elapsed(entries.length ? Math.min(time, entries[0].result.time) : undefined), ''],
      [copy.currentSpeed, positions.length ? number.format(Math.round(positions[0].speed * rules.physics.speedScale)) : '—', copy.speedUnit],
      [copy.bestForTrack, elapsed(bestTime(track)), ''],
    ];
    if (!replay && latest) values[0][1] = elapsed(latest.entries[0].result.time);
    if (entries.length > 1 && replay) {
      values[1] = [copy.currentSpeed, positions.map(at => number.format(Math.round(at.speed * rules.physics.speedScale))).join(' / '), copy.speedUnit];
    }
    if (telemetry.childNodes.length !== values.length) {
      telemetry.replaceChildren(...values.map(([key, value, unit]) => label(key, value, unit, 'telemetry-cell')));
    } else {
      values.forEach(([, value], i) => { telemetry.children[i].lastElementChild.firstChild.nodeValue = value; });
    }
  }

  function research(track, time, previous) {
    const progress = state.progress;
    const goal = researchGoal(track, previous);
    if (!goal) {
      const message = progress.unlocked.length === researchParts.length ? copy.allUnlocked : copy.trackResearchComplete;
      return {message, items: []};
    }
    const miss = Math.round(time * 1000) - goal.milliseconds;
    if (miss > 0) {
      return {message: format(copy.targetMissed, {target: elapsed(goal.milliseconds / 1000), delta: (miss / 1000).toFixed(3)}), items: []};
    }
    progress.milestones[track.id]++;
    progress.unlocked.push(...goal.rewards.map(part => part.key));
    return {
      message: format(copy.roundResult, {level: completedRounds()}),
      items: goal.rewards.map(part => part.item.name),
    };
  }

  async function run() {
    if (running || importing) return;
    const vehicles = selectedTestVehicles();
    const message = compareProblem(vehicles);
    if (message) return announce(message);
    const track = tracks.get(state.trackId);
    const setups = vehicles.map(vehicle => ({...vehicle, build: physics.fromDefaults(vehicle.build)}));
    running = {track, time: 0, discarded: new Set()};
    latest = undefined;
    showTest();
    const calculated = new Map();
    const entries = [];
    try {
      for (const vehicle of setups) {
        const configuration = physics.signature(vehicle.build);
        if (!calculated.has(configuration)) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          const result = configuration === referenceSignature ? referenceLap(track) : physics.simulate(vehicle.build, track);
          if (!Number.isFinite(result.time)) throw new Error('Invalid lap time');
          calculated.set(configuration, result);
        }
        entries.push({...vehicle, result: calculated.get(configuration)});
      }
    } catch (error) {
      console.error(error);
      running = undefined;
      if (currentPage === 'test') showTest();
      return announce(copy.simulationError);
    }
    running.entries = entries;
    running.total = Math.max(...entries.map(entry => entry.result.time));
    running.duration = physics.clamp(running.total / rules.replayScale, rules.replayMinimum, rules.replayMaximum) * 1000;
    running.start = performance.now();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return finish();
    if (currentPage === 'test') showTest();
    running.frame = requestAnimationFrame(advance);
  }

  function advance(now) {
    if (!running) return;
    const phase = physics.clamp((now - running.start) / running.duration, 0, 1);
    if (phase === 1) return finish();
    running.time = phase * running.total;
    if (currentPage === 'test') paintTelemetry(running, running.time);
    running.frame = requestAnimationFrame(advance);
  }

  function finish() {
    const {track, entries, frame, discarded} = running;
    cancelAnimationFrame(frame);
    running = undefined;
    const local = entries.filter(entry => !entry.imported);
    let completed;
    if (local.length) {
      const time = Math.min(...local.map(entry => entry.result.time));
      const previous = bestTime(track);
      completed = research(track, time, previous);
      if (time < previous) state.bestTimes[track.id] = time;
      for (const entry of local) {
        if (discarded.has(buildIdentity(entry.build))) continue;
        const {record} = savedCar(entry.build);
        const {sample, ...result} = entry.result;
        if (!record.records[track.id] || result.time < record.records[track.id].time) record.records[track.id] = result;
      }
      persist();
    }
    latest = {entries, research: completed};
    showProgress();
    if (currentPage === 'test') showTest();
    if (currentPage === 'garage') showGarage();
    if (currentPage === 'workshop') showDraft();
  }

  function showResults() {
    const panel = byId('test-results');
    panel.hidden = !latest;
    if (!latest) return;
    const {entries} = latest;
    const {seriesColors} = rules.theme.modes[themeName()];
    const ranked = entries.map((entry, index) => ({...entry, index, milliseconds: Math.round(entry.result.time * 1000)}))
      .sort((a, b) => a.milliseconds - b.milliseconds);
    const [fastest, second] = ranked;
    const delta = second ? second.milliseconds - fastest.milliseconds : 0;
    byId('result-delta').textContent = !second ? '' : delta === 0 ? copy.tied
      : format(copy.advantage, {name: fastest.build.name, delta: (delta / 1000).toFixed(3)});
    let rank = 1;
    byId('result-grid').replaceChildren(...ranked.map(({build, result, index, milliseconds, imported, fileName}, i) => {
      const card = create('article', 'result-card');
      card.style.setProperty('--series', seriesColors[index]);
      if (fileName) card.title = fileName;
      const header = create('div', 'result-heading');
      const title = create('h3');
      const dot = create('i', 'series-dot');
      dot.setAttribute('aria-hidden', 'true');
      title.append(dot, document.createTextNode(imported ? format(copy.importedVehicle, {name: build.name}) : build.name));
      header.append(title);
      if (second) {
        if (i && milliseconds !== ranked[i - 1].milliseconds) rank = i + 1;
        header.append(create('span', 'result-rank', format(copy.resultRank, {rank})));
      }
      const lap = create('div', 'result-lap');
      lap.append(create('p', 'mono result-time', elapsed(result.time)));
      if (milliseconds > fastest.milliseconds) {
        lap.append(create('span', 'mono result-gap', format(copy.gapToFastest, {gap: ((milliseconds - fastest.milliseconds) / 1000).toFixed(3)})));
      }
      const stats = create('dl', 'result-stats');
      stats.append(label(copy.topspeed, Math.round(result.peak), copy.speedUnit, 'telemetry-cell'),
        label(copy.cornerSpeed, Math.round(result.minimum), copy.speedUnit, 'telemetry-cell'),
        label(copy.fuel, result.fuel.toFixed(2), copy.litresUnit, 'telemetry-cell'));
      const splits = create('dl', 'sector-results');
      splits.append(...result.sectors.map((seconds, i) => label(format(copy.sector, {number: i + 1}), elapsed(seconds), '', 'telemetry-cell')));
      card.append(header, lap, stats, splits);
      return card;
    }));
    const note = byId('unlock-note');
    note.hidden = !latest.research;
    if (!latest.research) return;
    const {items, message} = latest.research;
    note.replaceChildren(create('strong', '', message));
    if (items.length) {
      note.append(document.createTextNode(copy.newParts));
      note.append(...items.map(part => create('span', '', part)));
    }
  }

  function downloadFile(file, name) {
    const url = URL.createObjectURL(file);
    const download = create('a');
    download.href = url;
    download.download = name;
    try {
      download.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), rules.noticeMilliseconds);
    }
  }

  function exportVehicle(build) {
    const {type, version, extension} = rules.vehicleFile;
    try {
      const vehicle = {format: type, version, build: physics.fromDefaults(build)};
      const file = new Blob([JSON.stringify(vehicle, null, 2) + '\n'], {type: 'application/json'});
      const safeName = build.name.replace(/[<>:"\/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '') || db.defaultBuild.name;
      downloadFile(file, safeName + extension);
      announce(format(copy.vehicleExported, {name: build.name}));
    } catch {
      announce(copy.vehicleExportError);
    }
  }

  async function readVehicleFile(file) {
    const {type, version, maxBytes} = rules.vehicleFile;
    if (file.size > maxBytes) throw new Error(copy.vehicleFileTooLarge);
    let data;
    try {
      data = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
    } catch {
      throw new Error(copy.invalidVehicleFile);
    }
    if (data?.format !== type) throw new Error(copy.invalidVehicleFile);
    if (data.version !== version) throw new Error(copy.vehicleFileVersion);
    const source = data.build;
    const name = typeof source?.name === 'string' ? source.name.trim() : '';
    const paint = typeof source?.paint === 'string' ? source.paint : '';
    if (!name || name.length > rules.nameLimit || !db.garage.groups.some(group => group.id === source.group) ||
        (!/^#[\da-f]{6}$/i.test(paint) && !db.paints.some(preset => preset.id === paint))) {
      throw new Error(copy.invalidVehicleBuild);
    }
    for (const group of groups) {
      const config = source[group];
      const catalogue = db[group];
      if (!config || typeof config !== 'object' || Array.isArray(config) ||
          Object.keys(config).some(slot => !Object.hasOwn(catalogue, slot)) ||
          Object.keys(catalogue).some(slot => !physics.option(group, slot, config[slot]))) {
        throw new Error(copy.invalidVehicleBuild);
      }
    }
    const build = physics.fromDefaults(source);
    const warning = problem(build);
    if (warning) throw new Error(warning);
    return build;
  }

  async function importVehicleFiles(files) {
    if (running || importing) return;
    importing = true;
    showTest();
    const parsed = [];
    const errors = [];
    for (const file of files) {
      try {
        parsed.push({build: await readVehicleFile(file), fileName: file.name});
      } catch (error) {
        errors.push(format(copy.importVehicleError, {file: file.name, reason: error.message}));
      }
    }
    const known = new Map([...importedVehicles.values()].map(vehicle => [buildIdentity(vehicle.build), vehicle]));
    const chosen = new Set(selectedTestVehicles().map(({build}) => buildIdentity(build)));
    let added = 0;
    let duplicates = 0;
    let full = false;
    for (const {build, fileName} of parsed) {
      const key = buildIdentity(build);
      let vehicle = known.get(key);
      if (vehicle) {
        duplicates++;
      } else {
        vehicle = {id: 'file-' + nextImportedId++, build, fileName, imported: true,
          label: format(copy.importedVehicle, {name: build.name})};
        known.set(key, vehicle);
        importedVehicles.set(vehicle.id, vehicle);
        added++;
      }
      if (chosen.has(key)) continue;
      if (testSelection.length >= rules.maxTestVehicles) {
        full = true;
      } else {
        testSelection.push(vehicle.id);
        chosen.add(key);
        latest = undefined;
      }
    }
    importing = false;
    const status = byId('import-status');
    const report = [];
    if (added) report.push(create('p', '', format(copy.importVehiclesAdded, {count: added})));
    if (duplicates) report.push(create('p', '', format(copy.importVehiclesDuplicate, {count: duplicates})));
    if (full) report.push(create('p', '', format(copy.testVehicleLimit, {maximum: rules.maxTestVehicles})));
    if (errors.length) {
      const list = create('ul');
      list.append(...errors.map(error => create('li', '', error)));
      report.push(list);
    }
    status.hidden = !report.length;
    status.replaceChildren(...report);
    if (currentPage === 'test') showTest();
  }

  async function exportSingleFile() {
    const control = byId('export-game');
    control.disabled = true;
    try {
      const html = exportTemplate.cloneNode(true);
      await Promise.all(Array.from(html.querySelectorAll('link[rel="stylesheet"],script[src]'), async source => {
        const path = source.getAttribute(source.tagName === 'LINK' ? 'href' : 'src');
        const response = await fetch(path);
        if (!response.ok) throw new Error(path);
        const text = await response.text();
        const inline = create(source.tagName === 'LINK' ? 'style' : 'script');
        inline.textContent = text.replace(/<\/script/gi, '<\\/script');
        source.replaceWith(inline);
      }));
      const exportButton = html.querySelector('#export-game');
      exportButton.hidden = true;
      html.querySelector('title').textContent = copy.title;
      const file = new Blob(['<!doctype html>\n', html.outerHTML], {type: 'text/html;charset=utf-8'});
      downloadFile(file, rules.exportName);
    } catch {
      announce(copy.exportError);
    } finally {
      control.disabled = false;
    }
  }

  start();
})();
