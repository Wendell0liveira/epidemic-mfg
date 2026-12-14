(() => {
  'use strict';
  const data = window.EPIDEMIC_DATA;
  const $ = selector => document.querySelector(selector);
  const ns = 'http://www.w3.org/2000/svg';
  const names = ['Susceptible', 'Infectious', 'Recovered'];
  const ink = ['var(--s)', 'var(--i)', 'var(--r)'];
  const percentage = new Intl.NumberFormat('en', {style: 'percent', maximumFractionDigits: 2});
  const tickPercent = new Intl.NumberFormat('en', {style: 'percent', maximumFractionDigits: 1});
  const decimal = new Intl.NumberFormat('en', {maximumFractionDigits: 2});
  const formatControl = value => (Math.abs(value) < .00005 ? '0' : value.toFixed(3).replace('-', '−'));
  const slider = $('#day');
  const play = $('#play');
  const maxDay = data.days.at(-1);
  const stepsPerDay = Math.round(1 / data.dt);
  const dayTicks = [0, 25, 50, 75, 100];
  const xRange = [0, data.bins.at(-1)];
  const agentPalette = ['#255e9c', '#ab491f', '#147665', '#88458b', '#806212'];
  const agentPatterns = ['none', '8 4', '2 3'];
  const cohortKeys = [];
  let focusedAgent = null;
  let timer;

  function svg(tag, attributes, text) {
    const node = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function legend(parent, entries) {
    for (const {label, color, dashed} of entries) {
      const span = document.createElement('span');
      const sample = document.createElement('i');
      sample.style.setProperty('--swatch', color || 'var(--ink)');
      if (dashed) sample.className = 'dashed';
      span.append(sample, document.createTextNode(label));
      parent.append(span);
    }
  }
  document.querySelectorAll('.health-key').forEach(parent =>
    legend(parent, names.map((label, i) => ({label, color: ink[i]}))));
  legend($('.comparison-key'), [
    {label: 'Controlled'},
    {label: 'Uncontrolled', dashed: true},
    ...names.map((label, i) => ({label, color: ink[i]})),
  ]);

  function figure(parent, name) {
    const block = document.createElement('div');
    const heading = document.createElement('h4');
    heading.textContent = name;
    const caption = document.createElement('p');
    caption.className = 'figure-caption';
    const plot = svg('svg', {class: 'plot', role: 'img', 'aria-label': name});
    block.append(heading, caption, plot);
    parent.append(block);
    return {caption, plot};
  }

  const agentFigures = data.paths.slice(0, 3).map((_, i) => figure($('#agents'), 'Agent ' + (i + 1)));
  const histogramFigures = names.map(name => figure($('#histograms'), name));

  function frame(plot, xDomain, yDomain, xTicks, yTicks, xLabel, yFormat) {
    const box = plot.getBoundingClientRect();
    const width = Math.max(175, Math.round(box.width));
    const height = Math.max(150, Math.round(box.height));
    const left = 48, right = width - 12, top = 10, bottom = height - 43;
    const x = value => left + (right - left) * (value - xDomain[0]) / (xDomain[1] - xDomain[0]);
    const y = value => bottom - (bottom - top) * (value - yDomain[0]) / (yDomain[1] - yDomain[0]);
    plot.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const nodes = [];
    for (const v of yTicks) {
      const zero = v === 0 && yDomain[0] < 0;
      nodes.push(svg('line', {x1: left, x2: right, y1: y(v), y2: y(v), stroke: zero ? 'var(--muted)' : 'var(--line)',
        'stroke-dasharray': zero ? '4 4' : 'none'}));
      nodes.push(svg('text', {x: left - 7, y: y(v) + 4, 'text-anchor': 'end'}, yFormat(v)));
    }
    for (const v of xTicks) {
      nodes.push(svg('text', {x: x(v), y: bottom + 17, 'text-anchor': 'middle'}, decimal.format(v)));
    }
    nodes.push(svg('text', {x: (left + right) / 2, y: bottom + 35, 'text-anchor': 'middle'}, xLabel));
    return {x, y, top, bottom, nodes};
  }

  function trace(points, color, dashed = false) {
    return svg('polyline', {points: points.map(pair => pair.join(',')).join(' '), fill: 'none', stroke: color,
      'stroke-width': dashed ? 1.65 : 2.35, 'stroke-linejoin': 'round', 'stroke-dasharray': dashed ? '5 4' : 'none'});
  }
  function mark(x, y, color) {
    return svg('circle', {cx: x, cy: y, r: 3.1, fill: color, stroke: 'white', 'stroke-width': 1});
  }
  function cursor(chart, day) {
    chart.nodes.push(svg('line', {x1: chart.x(day), x2: chart.x(day), y1: chart.top, y2: chart.bottom,
      stroke: 'var(--muted)', 'stroke-width': 1}));
  }

  function drawAgent(figure, path, day) {
    const chart = frame(figure.plot, [0, maxDay], [0, data.maxIndividual], dayTicks,
      [0, data.maxIndividual / 2, data.maxIndividual], 'Day', decimal.format);
    let start = 0;
    for (let i = 1; i <= path.health.length; i++) {
      if (i < path.health.length && path.health[i] === path.health[start]) continue;
      const color = ink[path.health[start]];
      const section = path.exposure.slice(start, Math.min(i + 1, path.exposure.length));
      if (section.length > 1) chart.nodes.push(trace(section.map((v, j) =>
        [chart.x((start + j) * data.dt), chart.y(v)]), color));
      if (i < path.health.length) {
        chart.nodes.push(mark(chart.x(i * data.dt), chart.y(path.exposure[i]), ink[path.health[i]]));
      }
      start = i;
    }
    const step = day * stepsPerDay;
    const state = path.health[step];
    const exposure = path.exposure[step];
    const action = path.control[step];
    figure.caption.textContent = `${names[state]} · X ${decimal.format(exposure)}` +
      (action === undefined ? '' : ` · u ${formatControl(action)}`);
    cursor(chart, day);
    chart.nodes.push(mark(chart.x(day), chart.y(exposure), ink[state]));
    figure.plot.replaceChildren(...chart.nodes);
  }

  const cohort = data.paths.map((path, i) => {
    // A fixed step policy stays in force until the next simulation time.
    const adjustment = path.control.flatMap((value, j) =>
      j === 0 || value === path.control[j - 1] ? [[j * data.dt, value]] :
        [[j * data.dt, path.control[j - 1]], [j * data.dt, value]]);
    adjustment.push([maxDay, path.control.at(-1)]);
    return {
      exposure: path.exposure.map((value, j) => [j * data.dt, value]),
      adjustment,
      color: agentPalette[i % agentPalette.length],
      pattern: agentPatterns[Math.floor(i / agentPalette.length)],
    };
  });
  const maxCohortActivity = Math.ceil(Math.max(...data.paths.map(path => Math.max(...path.exposure))) * 2) / 2;
  const minCohortControl = Math.min(-.02, Math.floor(Math.min(...data.paths.map(path => Math.min(...path.control))) * 50) / 50);
  const maxCohortControl = Math.max(.02, Math.ceil(Math.max(...data.paths.map(path => Math.max(...path.control))) * 50) / 50);

  for (const parent of document.querySelectorAll('.agent-key')) {
    cohortKeys.push(cohort.map((agent, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', 'Highlight agent ' + (i + 1));
      button.setAttribute('aria-pressed', 'false');
      const swatch = svg('svg', {viewBox: '0 0 21 8', 'aria-hidden': 'true'});
      swatch.append(svg('line', {x1: 0, x2: 21, y1: 4, y2: 4, stroke: agent.color,
        'stroke-width': 2.4, 'stroke-dasharray': agent.pattern}));
      button.append(swatch, document.createTextNode(String(i + 1)));
      button.addEventListener('click', () => {
        focusedAgent = focusedAgent === i ? null : i;
        cohortKeys.forEach(keys => keys.forEach((key, j) => key.setAttribute('aria-pressed', String(focusedAgent === j))));
        drawCohort(Number(slider.value));
      });
      parent.append(button);
      return button;
    }));
  }

  function drawCohortPlot(plot, kind, range, ticks, day, format) {
    const chart = frame(plot, [0, maxDay], range, dayTicks, ticks, 'Day', format);
    const order = cohort.map((_, i) => i).filter(i => i !== focusedAgent);
    if (focusedAgent !== null) order.push(focusedAgent);
    for (const i of order) {
      const agent = cohort[i];
      const path = agent[kind].map(([day, value]) => [chart.x(day).toFixed(2), chart.y(value).toFixed(2)]);
      const line = trace(path, agent.color);
      line.setAttribute('stroke-dasharray', agent.pattern);
      line.setAttribute('stroke-width', i === focusedAgent ? '3' : '1.5');
      line.setAttribute('opacity', focusedAgent === null ? '.74' : i === focusedAgent ? '1' : '.14');
      line.setAttribute('data-agent', i + 1);
      chart.nodes.push(line);
    }
    cursor(chart, day);
    if (focusedAgent !== null) {
      const step = day * stepsPerDay;
      const path = data.paths[focusedAgent];
      const value = kind === 'exposure' ? path.exposure[step] : path.control[step];
      if (value !== undefined) chart.nodes.push(mark(chart.x(day), chart.y(value), cohort[focusedAgent].color));
    }
    plot.replaceChildren(...chart.nodes);
  }

  function drawCohort(day) {
    drawCohortPlot($('#cohort-activity'), 'exposure', [0, maxCohortActivity],
      [0, maxCohortActivity / 2, maxCohortActivity], day, decimal.format);
    drawCohortPlot($('#cohort-control'), 'adjustment', [minCohortControl, maxCohortControl],
      [minCohortControl, minCohortControl / 2, 0, maxCohortControl / 2, maxCohortControl], day, decimal.format);
  }

  function drawTimeSeries(plot, series, limits, ticks, format, day) {
    const chart = frame(plot, [0, maxDay], limits, dayTicks, ticks, 'Day', format);
    for (const {values, color, dashed, dt = 1} of series) {
      chart.nodes.push(trace(values.map((value, i) => [chart.x(i * dt), chart.y(value)]), color, dashed));
    }
    cursor(chart, day);
    for (const {values, color, dt = 1} of series) {
      const value = values[Math.round(day / dt)];
      if (value !== undefined) chart.nodes.push(mark(chart.x(day), chart.y(value), color));
    }
    plot.replaceChildren(...chart.nodes);
  }

  const eqSIR = ink.map((color, i) => ({color, values: data.eq.shares.map(row => row[i])}));
  const baseSIR = ink.map((color, i) => ({color, dashed: true, values: data.base.shares.map(row => row[i])}));
  function drawHistogram(figure, day, state) {
    const max = day === 0 ? 1 : data.massAxis;
    const chart = frame(figure.plot, xRange, [0, max], [0, 1, 2, 3], [0, max / 2, max], 'Activity X', tickPercent.format);
    data.eq.histogram[day][state].forEach((value, i) => {
      if (value <= 0) return;
      const lo = data.bins[i], hi = data.bins[i + 1];
      const x = chart.x(lo), y = chart.y(value);
      const bar = svg('rect', {x, y, width: Math.max(.5, chart.x(hi) - x - .35), height: chart.bottom - y, fill: ink[state]});
      const range = i === data.bins.length - 2 ? `${lo}+` : `${lo}–${hi}`;
      bar.append(svg('title', {}, `${range}: ${percentage.format(value)} of population`));
      chart.nodes.push(bar);
    });
    figure.caption.textContent = percentage.format(data.eq.shares[day][state]) + ' of population';
    figure.plot.replaceChildren(...chart.nodes);
  }

  function drawControl(day) {
    const mean = data.meanControl;
    drawTimeSeries($('#mean-control'), [{values: mean, color: ink[0], dt: data.dt}],
      [-.01, .005], [-.01, -.005, 0, .005], formatControl, day);
    const axis = data.policyExposure;
    const rule = data.dailyPolicy[day];
    $('#policy-day').textContent = rule ? '· Day ' + day : '· End of horizon';
    const chart = frame($('#feedback'), [axis[0], axis.at(-1)], [-.1, .1], [.5, 1, 1.5], [-.10, 0, .10],
      'Activity X', formatControl);
    if (rule) chart.nodes.push(trace(rule.map((value, i) => [chart.x(axis[i]), chart.y(value)]), ink[0]));
    else chart.nodes.push(svg('text', {x: chart.x(1), y: chart.y(.035), 'text-anchor': 'middle'}, 'No terminal action'));
    $('#feedback').replaceChildren(...chart.nodes);
  }

  for (const row of [
    ['Peak infectious share', percentage.format(data.base.peak[1]), percentage.format(data.eq.peak[1])],
    ['Peak day', decimal.format(data.base.peak[0]), decimal.format(data.eq.peak[0])],
    ['Ever infected by day 100', percentage.format(data.base.everInfected), percentage.format(data.eq.everInfected)],
  ]) {
    const tr = document.createElement('tr');
    row.forEach((text, i) => {
      const cell = document.createElement(i === 0 ? 'th' : 'td');
      if (i === 0) cell.scope = 'row';
      cell.textContent = text;
      tr.append(cell);
    });
    $('#comparison-values').append(tr);
  }

  function render(day) {
    slider.value = day;
    slider.setAttribute('aria-valuetext', 'Day ' + day);
    $('#day-value').textContent = day;
    agentFigures.forEach((figure, i) => drawAgent(figure, data.paths[i], day));
    drawCohort(day);
    const shareAxis = [0, .25, .5, .75, 1];
    drawTimeSeries($('#sir-plot'), eqSIR, [0, 1], shareAxis, tickPercent.format, day);
    $('#shares-label').textContent = names.map((name, i) => `${name} ${percentage.format(data.eq.shares[day][i])}`).join(' · ');
    histogramFigures.forEach((figure, i) => drawHistogram(figure, day, i));
    drawControl(day);
    drawTimeSeries($('#comparison-sir'), [...eqSIR, ...baseSIR], [0, 1], shareAxis, tickPercent.format, day);
    drawTimeSeries($('#comparison-activity'), [
      {values: data.eq.activity, color: ink[0]},
      {values: data.base.activity, color: ink[0], dashed: true},
    ], [.94, 1.05], [.95, 1, 1.05], decimal.format, day);
  }

  function playback(running) {
    $('[data-play-label]').textContent = running ? 'Pause' : 'Play';
    play.setAttribute('aria-label', running ? 'Pause simulation' : 'Play simulation');
    const icon = svg('svg', {viewBox: '0 0 24 24', fill: 'currentColor'});
    icon.append(svg('path', {d: running ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'M8 5v14l11-7z'}));
    $('[data-play-icon]').replaceChildren(icon);
  }
  function pause() {
    clearInterval(timer);
    timer = undefined;
    playback(false);
  }
  play.addEventListener('click', () => {
    if (timer !== undefined) { pause(); return; }
    if (Number(slider.value) === maxDay) render(0);
    playback(true);
    timer = setInterval(() => {
      const next = Number(slider.value) + 1;
      render(next);
      if (next === maxDay) pause();
    }, 140);
  });
  slider.addEventListener('input', () => {
    pause();
    render(Number(slider.value));
  });
  let resize;
  window.addEventListener('resize', () => {
    clearTimeout(resize);
    resize = setTimeout(() => render(Number(slider.value)), 100);
  });
  playback(false);
  render(0);
})();
