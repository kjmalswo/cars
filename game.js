(() => {
  'use strict';

  const db = window.GAME_DB;
  const copy = db.copy;
  const rules = db.rules;
  const physics = window.ApexPhysics;
  const drawing = window.ApexDrawing;
  const groups = ['parts', 'body', 'tuning'];
  const views = ['front', 'threeQuarter', 'side', 'rear'];
  const pages = ['workshop', 'test', 'garage'];
  const number = new Intl.NumberFormat('ko-KR');
  const tracks = new Map(db.tracks.map(track => [track.id, physics.worldTrack(track)]));
  const byId = id => document.getElementById(id);
  const format = (text, values) => text.replace(/\{(\w+)\}/g, (token, key) => values[key] ?? token);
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

  function read() {
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(rules.persistenceKey));
    } catch {
      saved = null;
    }
    const usable = saved?.version === rules.version ? saved : {};
    const builds = (Array.isArray(usable.builds) ? usable.builds : [])
      .filter(record => record?.id && record.build).map(record => ({
        id: String(record.id), build: physics.fromDefaults(record.build),
        records: Object.fromEntries(Object.entries(record.records ?? {})
          .filter(([track, result]) => tracks.has(track) && Number.isFinite(result?.time))),
      }));
    const readProgress = usable.progress ?? {};
    return {
      version: rules.version,
      draft: physics.fromDefaults(usable.draft),
      nextId: Math.max(Number.isSafeInteger(usable.nextId) ? usable.nextId : 1, builds.length + 1),
      builds,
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
    } catch {
      if (!storageWarning) {
        storageWarning = true;
        announce(copy.storageError);
      }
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
  const viewsByName = new Map();
  let showroom;
  let cameraView = 'threeQuarter';
  let currentPage;
  let currentGroup = groups[0];
  const activeSlots = Object.fromEntries(groups.map(group => [group, Object.keys(db[group])[0]]));
  let choiceA = 'draft';
  let choiceB = '';
  let running;
  let latest;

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
    byId('paint-picker').setAttribute('aria-label', copy.paint);
    byId('views').setAttribute('aria-label', copy.showroomViews);
    byId('group-picker').setAttribute('aria-label', copy.parts);
    byId('track-map').setAttribute('aria-label', copy.trackMap);
    byId('speed-chart').setAttribute('aria-label', copy.speedChart);
    byId('project-name').maxLength = rules.nameLimit;
    applyTheme(themeName());
    byId('theme-switch').addEventListener('click', () => {
      applyTheme(Object.keys(rules.theme.modes).find(mode => mode !== themeName()), true);
    });

    for (const paint of db.paints) {
      const swatch = button('', '', () => {
        state.draft.paint = paint.id;
        persist();
        showDraft();
      });
      swatch.style.setProperty('--paint', paint.color);
      swatch.setAttribute('aria-label', paint.name);
      swatch.title = paint.name;
      markers.set(paint.id, swatch);
      byId('paint-picker').append(swatch);
    }
    for (const view of views) {
      const item = button(copy[view], '', () => setCamera(view));
      viewsByName.set(view, item);
      byId('views').append(item);
    }
    markView();

    document.querySelectorAll('[data-page-link]').forEach(node =>
      node.addEventListener('click', () => navigate(node.dataset.pageLink)));
    document.querySelectorAll('[data-group]').forEach(node => node.addEventListener('click', () => {
      if (currentGroup === node.dataset.group) return;
      currentGroup = node.dataset.group;
      byId('categories').scrollLeft = 0;
      showCategory();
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
    byId('test-draft').addEventListener('click', () => prepare('draft', choiceB));
    byId('garage-compare').addEventListener('click', () => prepare(state.builds[0].id, state.builds[1].id));
    byId('track-select').addEventListener('change', event => {
      state.trackId = event.target.value;
      persist();
      latest = undefined;
      showTest();
    });
    byId('car-a').addEventListener('change', event => { choiceA = event.target.value; latest = undefined; showTest(); });
    byId('car-b').addEventListener('change', event => { choiceB = event.target.value; latest = undefined; showTest(); });
    byId('start-test').addEventListener('click', run);
    byId('skip-replay').addEventListener('click', () => { if (running?.entries) finish(); });
    byId('export-game').addEventListener('click', exportSingleFile);
    window.addEventListener('hashchange', restorePage);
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
    currentPage = page;
    for (const target of pages) byId(target).hidden = target !== page;
    document.querySelectorAll('.navigation [data-page-link]').forEach(node => {
      if (node.dataset.pageLink === page) node.setAttribute('aria-current', 'page');
      else node.removeAttribute('aria-current');
    });
    showProgress();
    if (page === 'workshop') {
      showroom ??= window.ApexShowroom.create(byId('vehicle-layer'));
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

  function showDraft() {
    const draft = state.draft;
    const name = byId('project-name');
    if (document.activeElement !== name) {
      name.value = draft.name;
      resizeName(name);
    }
    byId('platform-name').textContent = physics.option('body', 'platform', draft.body.platform).name;
    for (const [paint, marker] of markers) marker.setAttribute('aria-pressed', String(paint === draft.paint));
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

  function specRows(build) {
    const stats = physics.probe(physics.vehicle(build));
    return [
      label(copy.power, number.format(Math.round(stats.power)), copy.powerUnit),
      label(copy.mass, number.format(Math.round(stats.mass)), copy.massUnit),
      label(copy.ratio, number.format(Math.round(stats.ratio)), copy.ratioUnit),
      label(copy.grip, stats.grip.toFixed(2), copy.gripUnit),
      label(copy.braking, stats.braking.toFixed(1), copy.distanceUnit),
      label(copy.aero, stats.aero.toFixed(0), copy.massUnit),
    ];
  }

  function showWarning(id, message) {
    const node = byId(id);
    node.textContent = message;
    node.hidden = !message;
  }

  function showCategory() {
    const group = currentGroup;
    const slot = activeSlots[group];
    const definition = db[group][slot];
    const draft = state.draft;
    const categories = byId('categories');
    const focusedCategory = categories.contains(document.activeElement) ? document.activeElement?.dataset.slot : '';
    const oldScroll = categories.scrollLeft;
    document.querySelectorAll('[data-group]').forEach(node => node.setAttribute('aria-pressed', String(node.dataset.group === group)));
    categories.replaceChildren(...Object.entries(db[group]).map(([key, category]) => {
      const part = physics.option(group, key, draft[group][key]);
      const row = button('', 'category-button', () => {
        activeSlots[group] = key;
        const view = group === 'body' && rules.showroom.categoryViews[key];
        if (view) setCamera(view);
        showCategory();
      });
      row.dataset.slot = key;
      row.setAttribute('aria-pressed', String(slot === key));
      const icon = create('span', 'category-symbol');
      icon.append(drawing.partImage(category.icon, part));
      const description = create('span');
      description.append(create('span', 'category-label', category.label), create('span', 'category-value', part.name));
      row.append(icon, description);
      return row;
    }));
    if (focusedCategory) categories.querySelector('[data-slot="' + focusedCategory + '"]')?.focus({preventScroll: true});
    categories.scrollLeft = oldScroll;

    byId('category-name').textContent = definition.label;
    byId('category-detail').textContent = definition.detail;
    byId('category-count').textContent = format(copy.options, {
      available: definition.options.filter(item => available(group, slot, item)).length,
      total: definition.options.length,
    });
    const grid = byId('parts-grid');
    const focusedPart = grid.contains(document.activeElement) ? document.activeElement?.dataset.part : '';
    const current = physics.option(group, slot, draft[group][slot]);
    const priced = physics.price(draft) - current.price;
    grid.replaceChildren(...definition.options.map(item => {
      const locked = !available(group, slot, item);
      const expensive = priced + item.price > rules.budget;
      const selected = current.id === item.id;
      const card = button('', 'part-card', () => {
        draft[group][slot] = item.id;
        persist();
        showDraft();
      });
      card.dataset.part = item.id;
      card.setAttribute('aria-pressed', String(selected));
      card.disabled = !selected && (locked || expensive);
      card.classList.toggle('is-locked', locked);
      card.classList.toggle('is-expensive', expensive && !locked);
      const top = create('span', 'part-top');
      const image = create('span', 'part-image');
      image.append(drawing.partImage(definition.icon, item));
      top.append(image);
      if (selected || locked) top.append(create('span', 'part-status', selected ? copy.fitted : copy.locked));
      const metrics = slot === 'engine'
        ? item.detail + ' · ' + item.mass + ' ' + copy.massUnit
        : item.detail;
      card.append(top, create('span', 'part-title', item.name), create('span', 'part-detail', metrics),
        create('span', 'part-price mono', credit(item.price)));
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
        const track = db.tracks.find(track => track.research === item.research);
        trades.append(create('span', 'part-trade', format(copy.unlocksAfter, {track: track.name})));
      } else if (expensive) {
        trades.append(create('span', 'part-trade', copy.overBudget));
      }
      if (trades.childNodes.length) card.append(trades);
      return card;
    }));
    if (focusedPart) grid.querySelector('[data-part="' + focusedPart + '"]')?.focus({preventScroll: true});
  }

  function buildIdentity(build) {
    return JSON.stringify([build.name, build.paint, physics.signature(build)]);
  }

  function savedCar(build) {
    const key = buildIdentity(build);
    const match = state.builds.find(record => buildIdentity(record.build) === key);
    if (match) return {record: match, new: false};
    const record = {id: 'car-' + state.nextId++, build: physics.fromDefaults(build), records: {}};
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

  function showGarage() {
    const target = byId('garage-content');
    byId('garage-total').textContent = format(copy.quantity, {count: state.builds.length});
    byId('garage-compare').disabled = state.builds.length < 2;
    if (!state.builds.length) {
      const blank = create('section', 'panel garage-empty');
      const icon = create('span', 'part-image');
      icon.append(drawing.partImage('platform'));
      blank.append(icon, create('h2', '', copy.emptyGarage), create('p', '', copy.emptyGarageDetail),
        button(copy.goWorkshop, 'button primary', () => navigate('workshop')));
      target.replaceChildren(blank);
      return;
    }
    const grid = create('div', 'garage-grid');
    for (const record of state.builds) {
      const {build} = record;
      const {body: {platform}, parts: {engine}} = physics.resolve(build);
      const card = create('article', 'panel garage-card');
      const paint = db.paints.find(entry => entry.id === build.paint);
      card.style.setProperty('--car-color', paint.color);
      const info = create('div');
      info.append(create('h2', '', build.name), create('p', 'garage-meta', platform.name + ' · ' + engine.name),
        create('strong', 'garage-cost mono', credit(physics.price(build))));
      const image = drawing.partImage('platform', platform, build);
      image.classList.add('garage-car');
      const records = create('dl', 'garage-records');
      for (const track of db.tracks) {
        records.append(label(track.name, record.records[track.id] ? elapsed(record.records[track.id].time) : copy.noRecord));
      }
      const data = create('div', 'garage-data');
      const specs = create('dl', 'garage-spec-preview');
      specs.id = 'garage-specs-' + record.id;
      specs.append(...specRows(build));
      data.append(records, specs);
      const specToggle = button(copy.vehicleSpecs, 'text-button garage-spec-toggle');
      specToggle.setAttribute('aria-controls', specs.id);
      info.append(specToggle);
      let pinned = false;
      const showSpecs = visible => {
        specs.hidden = !visible;
        data.classList.toggle('showing-specs', visible);
        specToggle.setAttribute('aria-expanded', String(visible));
      };
      showSpecs(false);
      card.addEventListener('pointerenter', event => {
        if (event.pointerType === 'mouse') showSpecs(true);
      });
      card.addEventListener('pointerleave', event => {
        if (event.pointerType === 'mouse' && !pinned) showSpecs(false);
      });
      card.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !specs.hidden) {
          pinned = false;
          showSpecs(false);
        }
      });
      specToggle.addEventListener('click', () => {
        pinned = specs.hidden;
        showSpecs(pinned);
      });
      const actions = create('div', 'garage-buttons');
      actions.append(button(copy.load, 'button secondary', () => {
        state.draft = physics.fromDefaults(build);
        persist();
        navigate('workshop');
        announce(format(copy.loaded, {name: build.name}));
      }), button(copy.test, 'button secondary', () => prepare(record.id, '')));
      card.append(info, image, data, actions);
      grid.append(card);
    }
    target.replaceChildren(grid);
  }

  function getBuild(id) {
    if (id === 'draft') return state.draft;
    return state.builds.find(record => record.id === id)?.build;
  }

  function prepare(a, b) {
    if (!running) {
      choiceA = a;
      choiceB = a === b ? '' : b;
      latest = undefined;
    }
    navigate('test');
  }

  function setOptions(id, choices, selected) {
    const node = byId(id);
    node.replaceChildren(...choices.map(([value, name]) => {
      const item = create('option', '', name);
      item.value = value;
      return item;
    }));
    node.value = selected;
    node.disabled = Boolean(running);
  }

  function compareProblem() {
    const a = getBuild(choiceA);
    const b = getBuild(choiceB);
    if (a && b && buildIdentity(a) === buildIdentity(b)) return copy.sameCar;
    return problem(a) || (b ? problem(b) : '');
  }

  function bestTime(track) {
    return Math.min(...state.builds.map(record => record.records[track.id]?.time ?? Infinity));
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
    const rewards = researchParts.filter(part => part.item.research === track.research &&
      !progress.unlocked.includes(part.key)).slice(0, rules.unlocksPerRound);
    if (!rewards.length) return null;
    const ratios = rules.researchTargetRatios;
    const ratio = ratios[Math.min(progress.milestones[track.id], ratios.length - 1)];
    const milestone = Math.floor(referenceLap(track).time * ratio * 1000);
    return {rewards, milliseconds: Math.min(milestone, Math.round(previous * 1000) - 1)};
  }

  function showTest() {
    const track = tracks.get(state.trackId);
    const options = [['draft', format(copy.draft, {name: state.draft.name})], ...state.builds.map(record => [record.id, record.build.name])];
    setOptions('track-select', db.tracks.map(row => [row.id, row.name]), track.id);
    setOptions('car-a', options, choiceA);
    setOptions('car-b', [['', copy.noComparison], ...options], choiceB);
    byId('track-name').textContent = track.name;
    byId('track-type').textContent = track.type;
    byId('track-detail').textContent = track.detail;
    const goal = researchGoal(track);
    byId('track-facts').replaceChildren(
      label(copy.trackLength, (track.length / 1000).toFixed(2), copy.trackDistanceUnit, ''),
      label(copy.trackSurface, track.surface, '', ''),
    );
    if (goal) byId('track-facts').append(label(copy.trackTarget, elapsed(goal.milliseconds / 1000), '', 'track-target'));
    const rewards = byId('track-rewards');
    if (goal) {
      const names = create('ul');
      names.append(...goal.rewards.map(part => create('li', '', part.item.name)));
      rewards.replaceChildren(create('strong', '', copy.trackRewards), names);
    } else {
      rewards.textContent = copy.trackResearchComplete;
    }
    const message = running ? '' : compareProblem();
    showWarning('test-warning', message);
    const runButton = byId('start-test');
    runButton.lastElementChild.textContent = running ? copy.running : copy.run;
    runButton.disabled = Boolean(running || message);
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

  function run() {
    if (running) return;
    const message = compareProblem();
    if (message) return announce(message);
    const track = tracks.get(state.trackId);
    const builds = [getBuild(choiceA), getBuild(choiceB)].filter(Boolean).map(physics.fromDefaults);
    running = {track, time: 0};
    latest = undefined;
    showTest();
    requestAnimationFrame(() => {
      try {
        running.entries = builds.map(build => ({
          build, result: physics.signature(build) === referenceSignature ? referenceLap(track) : physics.simulate(build, track),
        }));
        if (running.entries.some(entry => !Number.isFinite(entry.result.time))) throw new Error('Invalid lap time');
      } catch (error) {
        console.error(error);
        running = undefined;
        showTest();
        return announce(copy.simulationError);
      }
      running.total = Math.max(...running.entries.map(entry => entry.result.time));
      running.duration = physics.clamp(running.total / rules.replayScale, rules.replayMinimum, rules.replayMaximum) * 1000;
      running.start = performance.now();
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return finish();
      showTest();
      running.frame = requestAnimationFrame(advance);
    });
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
    const {track, entries, frame} = running;
    cancelAnimationFrame(frame);
    running = undefined;
    const completed = research(track, Math.min(...entries.map(entry => entry.result.time)), bestTime(track));
    for (const entry of entries) {
      const {record} = savedCar(entry.build);
      const {sample, ...result} = entry.result;
      if (!record.records[track.id] || result.time < record.records[track.id].time) record.records[track.id] = result;
    }
    latest = {entries, research: completed};
    persist();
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
    const delta = entries.length > 1 ? entries[1].result.time - entries[0].result.time : null;
    byId('result-delta').textContent = delta === null ? '' : Math.round(Math.abs(delta) * 1000) === 0 ? copy.tied
      : format(copy.advantage, {name: entries[delta > 0 ? 0 : 1].build.name, delta: Math.abs(delta).toFixed(3)});
    byId('result-grid').replaceChildren(...entries.map(({build, result}, index) => {
      const card = create('article', 'result-card');
      card.style.setProperty('--series', seriesColors[index]);
      const title = create('h3');
      title.append(create('i', 'series-dot'), document.createTextNode(build.name));
      const stats = create('dl', 'result-stats');
      stats.append(label(copy.topspeed, Math.round(result.peak), copy.speedUnit, 'telemetry-cell'),
        label(copy.cornerSpeed, Math.round(result.minimum), copy.speedUnit, 'telemetry-cell'),
        label(copy.fuel, result.fuel.toFixed(2), copy.litresUnit, 'telemetry-cell'));
      const splits = create('dl', 'sector-results');
      splits.append(...result.sectors.map((seconds, i) => label(format(copy.sector, {number: i + 1}), elapsed(seconds), '', 'telemetry-cell')));
      card.append(title, create('p', 'mono result-time', elapsed(result.time)), stats, splits);
      return card;
    }));
    const note = byId('unlock-note');
    const {items, message} = latest.research;
    note.hidden = false;
    note.replaceChildren(create('strong', '', message));
    if (items.length) {
      note.append(document.createTextNode(copy.newParts));
      note.append(...items.map(part => create('span', '', part)));
    }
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
      const url = URL.createObjectURL(file);
      const download = create('a');
      download.href = url;
      download.download = rules.exportName;
      download.click();
      setTimeout(() => URL.revokeObjectURL(url), rules.noticeMilliseconds);
    } catch {
      announce(copy.exportError);
    } finally {
      control.disabled = false;
    }
  }

  start();
})();
