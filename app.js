(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const runs = window.EPIDEMIC_RUNS;
  const requested = Number(new URLSearchParams(location.search).get('stage'));
  const data = runs[requested - 1] || runs[0];
  const stage = data.stage;
  const labels = ['Exposure', 'Exposure + awareness', 'Exposure + awareness + protection'];
  const titles = ['Contact activity in an SIR epidemic', 'How awareness changes contact decisions', 'Fewer contacts or more protection?'];
  const descriptions = [
    'Susceptible agents choose how quickly to change their contacts. Their choices change the epidemic they anticipate.',
    'Two agents with the same activity can respond differently to an outbreak. Awareness follows prevalence, with individual fluctuations.',
    'Agents can reduce exposure, raise their level of protection, or combine the two. Awareness affects both decisions.'
  ];
  document.querySelectorAll('[data-stage]').forEach(el => el.hidden = Number(el.dataset.stage) > stage);
  document.querySelectorAll('.stages a')[stage-1].setAttribute('aria-current', 'page');
  $('h1').textContent = titles[stage-1];
  $('.lede').textContent = descriptions[stage-1];
  document.title = labels[stage-1] + ' · Behavioral SIR';
  $('#coordinates').textContent = ['y', '(y, a)', '(y, p, a)'][stage-1];
  $('#actions').textContent = stage === 3 ? 'the pair (u, v)' : 'the activity adjustment';
  $('#grid').textContent = data.grid.join(' × ') + ' grid';
  $('#residual').textContent = 'Mix 35% of the new ' + (stage === 1 ? 'infectious pressure curve' : 'prevalence and pressure curves') +
    ' with 65% of the previous estimate. After ' + data.iterations + ' iterations the largest absolute mismatch was ' + data.residual.toPrecision(2) + '.';
  $('#next').href = '?stage=' + (stage % 3 + 1);
  $('#next').textContent = ['Next: Add awareness →', 'Next: Add protection →', 'Return to exposure only →'][stage-1];
  const variables = Object.keys(data.hist);
  const variableLabels = {exposure: 'Exposure X', awareness: 'Awareness A', protection: 'Protection P'};
  let variable = 'exposure', pairIndex = 0;
  const pathMax = Math.ceil(Math.max(...data.paths.flatMap(path => path.exposure))*2)/2;
  const awarenessColor = '#79468d', protectionColor = '#147665';
  const colors = ['#566973', '#255e9c', awarenessColor, protectionColor];
  const shareTicks = [0, .25, .5, .75, 1];
  const dailyRuns = [data.base, ...runs.map(run => run.eq)];
  const stageLabels = ['Uncontrolled', ...labels];
  const ns = 'http://www.w3.org/2000/svg';
  const names = ['Susceptible', 'Infectious', 'Recovered'];
  const ink = ['var(--s)', 'var(--i)', 'var(--r)'];
  const percentage = new Intl.NumberFormat('en', {style: 'percent', maximumFractionDigits: 2});
  const tickPercent = new Intl.NumberFormat('en', {style: 'percent', maximumFractionDigits: 1});
  const decimal = new Intl.NumberFormat('en', {maximumFractionDigits: 2});
  const formatControl = value => (Math.abs(value) < .00005 ? '0' : value.toFixed(3).replace('-', '−'));
  const slider = $('#day');
  const play = $('#play');
  const maxDay = data.eq.shares.length - 1;
  const stepsPerDay = Math.round(1 / data.dt);
  const dayTicks = [0, 25, 50, 75, 100];

  const agentPalette = ['#255e9c', '#ab491f', '#147665', '#88458b', '#806212', '#be426d', '#5652a8', '#436728'];
  let focusedAgent = null;
  let timer;

  function svg(tag, attributes, text) {
    const node = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function legend(parent, entries) {
    for (const {label, color, baseline} of entries) {
      const span = document.createElement('span');
      const sample = document.createElement('i');
      sample.style.setProperty('--swatch', color || 'var(--ink)');
      if (baseline) sample.className = 'baseline';
      span.append(sample, document.createTextNode(label));
      parent.append(span);
    }
  }
  document.querySelectorAll('.health-key').forEach(parent =>
    legend(parent, names.map((label, i) => ({label, color: ink[i]}))));
  legend($('.comparison-key'), [
    {label: 'Controlled (dark)'},
    {label: 'Uncontrolled (light)', baseline: true},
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

  const agentFigures = data.paths.slice(0, 4).map((_, i) => figure($('#agents'), 'Agent ' + (i + 1)));
  function switcher(parent, choices, onSelect) {
    if (choices.length <= 1) return;
    choices.forEach((label, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.setAttribute('aria-pressed', String(i === 0));
      button.onclick = () => {
        for (const item of parent.children) item.setAttribute('aria-pressed', String(item === button));
        onSelect(i);
        render(Number(slider.value));
      };
      parent.append(button);
    });
  }
  switcher($('#path-switch'), variables.map(k => variableLabels[k]), i => variable = variables[i]);
  switcher($('#pair-switch'), data.pairs.map(pair => pair.label), i => pairIndex = i);
  const histogramFigures = variables.map(key => {
    const heading = document.createElement('h3');
    heading.textContent = variableLabels[key];
    const row = document.createElement('div');
    row.className = 'figures three';
    $('#histograms').append(heading, row);
    return names.map(name => figure(row, name));
  });
  legend($('#stage-key'), stageLabels.map((label, i) => ({label, color: colors[i]})));
  const policyLegend = [{label:'A = 0.25', color:ink[0]}, {label:'A = 0.75', color:awarenessColor}];
  const behavior = [
    {label:'Prevalence signal g(I)', values:data.signal, color:colors[0]},
    {label:'Mean awareness', values:data.meanAwareness, color:awarenessColor}
  ];
  if (stage === 3) {
    legend($('#target-key'), [{label:'Mean target', color:ink[1]}, {label:'Mean protection', color:protectionColor}, ...policyLegend]);
  }
  if (stage > 1) {
    legend($('#policy-key'), policyLegend);
    legend($('#behavior-key'), behavior);
  }
  dailyRuns.forEach((run, i) => {
    const tr = $('#outcomes').insertRow();
    [stageLabels[i], percentage.format(run.peak[1]), run.peak[0], percentage.format(run.everInfected)]
      .forEach(value => tr.insertCell().textContent = value);
    if (i === stage) tr.className = 'selected';
  });

  function frame(plot, xDomain, yDomain, xTicks, yTicks, xLabel, yFormat) {
    const box = plot.getBoundingClientRect();
    const width = Math.max(175, Math.round(box.width));
    const height = Math.max(150, Math.round(box.height));
    const left = 53, right = width - 15, top = 10, bottom = height - 43;
    const x = value => left + (right - left) * (value - xDomain[0]) / (xDomain[1] - xDomain[0]);
    const y = value => bottom - (bottom - top) * (value - yDomain[0]) / (yDomain[1] - yDomain[0]);
    plot.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const nodes = [];
    for (const v of yTicks) {
      const zero = v === 0 && yDomain[0] < 0;
      nodes.push(svg('line', {x1: left, x2: right, y1: y(v), y2: y(v), stroke: zero ? 'var(--muted)' : 'var(--line)'}));
      nodes.push(svg('text', {x: left - 7, y: y(v) + 4, 'text-anchor': 'end'}, yFormat(v)));
    }
    for (const v of xTicks) {
      nodes.push(svg('text', {x: x(v), y: bottom + 17, 'text-anchor': 'middle'}, decimal.format(v)));
    }
    nodes.push(svg('text', {x: (left + right) / 2, y: bottom + 35, 'text-anchor': 'middle'}, xLabel));
    return {x, y, top, bottom, nodes};
  }

  function trace(points, color, baseline = false) {
    return svg('polyline', {points: points.map(pair => pair.join(',')).join(' '), fill: 'none', stroke: color,
      'stroke-width': baseline ? 1.45 : 2.35, opacity: baseline ? .48 : 1, 'stroke-linejoin': 'round'});
  }
  function mark(x, y, color) {
    return svg('circle', {cx: x, cy: y, r: 3.1, fill: color, stroke: 'white', 'stroke-width': 1});
  }
  function cursor(chart, day) {
    chart.nodes.push(svg('line', {x1: chart.x(day), x2: chart.x(day), y1: chart.top, y2: chart.bottom,
      stroke: 'var(--muted)', 'stroke-width': 1}));
  }

  function drawAgent(figure, path, day) {
    const timeTicks = figure.plot.getBoundingClientRect().width < 240 ? [0, 50, 100] : dayTicks;
    const max = variable === 'exposure' ? pathMax : 1;
    const chart = frame(figure.plot, [0, maxDay], [0, max], timeTicks,
      [0, max / 2, max], 'Day', decimal.format);
    let start = 0;
    for (let i = 1; i <= path.health.length; i++) {
      if (i < path.health.length && path.health[i] === path.health[start]) continue;
      const color = ink[path.health[start]];
      const section = path[variable].slice(start, Math.min(i + 1, path[variable].length));
      if (section.length > 1) chart.nodes.push(trace(section.map((v, j) =>
        [chart.x((start + j) * data.dt), chart.y(v)]), color));
      if (i < path.health.length) {
        chart.nodes.push(mark(chart.x(i * data.dt), chart.y(path[variable][i]), ink[path.health[i]]));
      }
      start = i;
    }
    const step = day * stepsPerDay;
    const state = path.health[step];
    const exposure = path[variable][step];
    figure.caption.textContent = names[state] + ' · ' + variableLabels[variable] + ' ' + decimal.format(exposure);
    cursor(chart, day);
    chart.nodes.push(mark(chart.x(day), chart.y(exposure), ink[state]));
    figure.plot.replaceChildren(...chart.nodes);
  }

  const cohort = data.paths.map((_, i) => ({color: agentPalette[i]}));
  const cohortKeys = cohort.map((agent, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', 'Highlight agent ' + (i + 1));
    button.setAttribute('aria-pressed', 'false');
    const swatch = svg('svg', {viewBox: '0 0 21 8', 'aria-hidden': 'true'});
    swatch.append(svg('line', {x1: 0, x2: 21, y1: 4, y2: 4, stroke: agent.color, 'stroke-width': 2.4}));
    button.append(swatch, document.createTextNode(String(i + 1)));
    button.addEventListener('click', () => {
      focusedAgent = focusedAgent === i ? null : i;
      cohortKeys.forEach((key, j) => key.setAttribute('aria-pressed', String(focusedAgent === j)));
      drawCohort(Number(slider.value));
    });
    $('.agent-key').append(button);
    return button;
  });

  function drawCohort(day) {
    const plot = $('#cohort-activity');
    const maxCohortActivity = variable === 'exposure' ? pathMax : 1;
    $('#cohort-title').textContent = variableLabels[variable] + ' · 8 agents';
    plot.setAttribute('aria-label', $('#cohort-title').textContent);
    const chart = frame(plot, [0, maxDay], [0, maxCohortActivity], dayTicks,
      [0, maxCohortActivity / 2, maxCohortActivity], 'Day', decimal.format);
    const order = cohort.map((_, i) => i).filter(i => i !== focusedAgent);
    if (focusedAgent !== null) order.push(focusedAgent);
    for (const i of order) {
      const agent = cohort[i];
      const path = data.paths[i][variable].map((value, j) => [chart.x(j * data.dt).toFixed(2), chart.y(value).toFixed(2)]);
      const line = trace(path, agent.color);
      line.setAttribute('stroke-width', i === focusedAgent ? '3' : '1.7');
      line.setAttribute('opacity', focusedAgent === null ? '.82' : i === focusedAgent ? '1' : '.14');
      line.setAttribute('data-agent', i + 1);
      chart.nodes.push(line);
    }
    cursor(chart, day);
    if (focusedAgent !== null) {
      const step = day * stepsPerDay;
      const value = data.paths[focusedAgent][variable][step];
      chart.nodes.push(mark(chart.x(day), chart.y(value), cohort[focusedAgent].color));
    }
    plot.replaceChildren(...chart.nodes);
  }

  function drawTimeSeries(plot, series, limits, ticks, format, day) {
    const chart = frame(plot, [0, maxDay], limits, dayTicks, ticks, 'Day', format);
    for (const {values, color, baseline, dt = 1} of series) {
      chart.nodes.push(trace(values.map((value, i) => [chart.x(i * dt), chart.y(value)]), color, baseline));
    }
    cursor(chart, day);
    for (const {values, color, baseline, dt = 1} of series) {
      const value = values[Math.round(day / dt)];
      if (value !== undefined) {
        const point = mark(chart.x(day), chart.y(value), color);
        if (baseline) point.setAttribute('opacity', '.48');
        chart.nodes.push(point);
      }
    }
    plot.replaceChildren(...chart.nodes);
  }

  const eqSIR = ink.map((color, i) => ({color, values: data.eq.shares.map(row => row[i])}));
  const baseSIR = ink.map((color, i) => ({color, baseline: true, values: data.base.shares.map(row => row[i])}));
  function drawHistogram(figure, day, state, key, max) {
    const {edges, mass} = data.hist[key];
    const isX = key === 'exposure';
    const ticks = isX ? [.5, 1, 1.5, 2, 2.5] : shareTicks;
    const chart = frame(figure.plot, [edges[0], edges.at(-1)], [0, max], ticks,
      [0, max / 2, max], variableLabels[key], tickPercent.format);
    mass[day][state].forEach((value, i) => {
      if (value <= 0) return;
      const lo = edges[i], hi = edges[i + 1];
      const x = chart.x(lo), y = chart.y(value);
      const bar = svg('rect', {x, y, width: Math.max(.5, chart.x(hi) - x - .35), height: chart.bottom - y, fill: ink[state]});
      let range = decimal.format(lo) + '–' + decimal.format(hi);
      if (isX && i === 0) range = '< ' + decimal.format(hi);
      if (isX && i === edges.length-2) range = decimal.format(lo) + '+';
      bar.append(svg('title', {}, range + ': ' + percentage.format(value) + ' of population'));
      chart.nodes.push(bar);
    });
    figure.caption.textContent = percentage.format(data.eq.shares[day][state]) + ' of population';
    figure.plot.replaceChildren(...chart.nodes);
  }

  function drawBehavior(day) {
    drawTimeSeries($('#behavior-plot'), behavior, [0, 1], shareTicks, decimal.format, day);
    $('#behavior-values').textContent = 'Day ' + day + ' · Signal ' + decimal.format(data.signal[day]) +
      ' · Mean awareness ' + decimal.format(data.meanAwareness[day]);
    const {label, joint, corr} = data.pairs[pairIndex];
    const [horizontal, vertical] = label.toLowerCase().split(' / ');
    const xe = data.hist[horizontal].edges, ye = data.hist[vertical].edges;
    const chart = frame($('#joint'), [xe[0], xe.at(-1)], [0, 1],
      horizontal === 'exposure' ? [.5, 1, 1.5, 2, 2.5] : shareTicks, shareTicks, variableLabels[horizontal], decimal.format);
    const largest = Math.max(...joint[day].flat());
    $('#joint-title').textContent = variableLabels[vertical] + ' by ' + horizontal;
    $('#joint-caption').textContent = 'Day ' + day + ' · Darkest bin: ' + percentage.format(largest) + ' of susceptible agents';
    joint[day].forEach((row, i) => row.forEach((weight, j) => {
      if (weight <= 0) return;
      const rect = svg('rect', {x:chart.x(xe[i]), y:chart.y(ye[j+1]),
        width:chart.x(xe[i+1])-chart.x(xe[i]), height:chart.y(ye[j])-chart.y(ye[j+1]),
        fill:protectionColor, 'fill-opacity':Math.sqrt(weight/largest)});
      rect.append(svg('title', {}, percentage.format(weight) + ' of susceptible agents'));
      chart.nodes.push(rect);
    }));
    $('#joint').replaceChildren(...chart.nodes);
    const limit = Math.max(.05, Math.ceil(Math.max(...corr.map(Math.abs))*20)/20);
    const graph = frame($('#correlation'), [0, maxDay], [-limit, limit], dayTicks,
      [-limit, 0, limit], 'Day', decimal.format);
    let points = [];
    corr.forEach((r, i) => {
      if (r !== null) points.push([graph.x(i), graph.y(r)]);
      if (r === null || i === maxDay) {
        if (points.length) graph.nodes.push(trace(points, awarenessColor));
        points = [];
      }
    });
    cursor(graph, day);
    if (corr[day] !== null) graph.nodes.push(mark(graph.x(day), graph.y(corr[day]), awarenessColor));
    $('#correlation').replaceChildren(...graph.nodes);
    $('#correlation-title').textContent = label;
    $('#correlation-caption').textContent = 'Day ' + day + ' · ' +
      (corr[day] === null ? 'Undefined: no variation yet' : 'r = ' + corr[day].toFixed(3));
  }

  function rulePlot(plot, day, rules, axis, target) {
    const chart = frame(plot, [axis[0], axis.at(-1)], target ? [0,.3] : [-.1,.1],
      target ? shareTicks : [.5,1,1.5], target ? [0,.15,.3] : [-.1,0,.1],
      target ? 'Protection P' : 'Activity X', decimal.format);
    if (day === maxDay) {
      chart.nodes.push(svg('text', {x:chart.x(target ? .5 : 1), y:chart.y(target ? .18 : .035),
        'text-anchor':'middle'}, 'No terminal action'));
    } else {
      rules.forEach((rule, j) => chart.nodes.push(trace(rule[day].map((value, i) =>
        [chart.x(axis[i]), chart.y(value)]), policyLegend[j].color)));
    }
    plot.replaceChildren(...chart.nodes);
  }

  function drawControl(day) {
    drawTimeSeries($('#mean-control'), [{values:data.meanControl, color:ink[0], dt:data.dt}],
      [-.015, .005], [-.015, -.01, -.005, 0, .005], formatControl, day);
    $('#policy-day').textContent = day < maxDay ? '· Day ' + day : '· End of horizon';
    rulePlot($('#feedback'), day, data.dailyPolicy, data.policyExposure, false);
    if (stage === 3) {
      drawTimeSeries($('#target'), [{values:data.meanTarget, color:ink[1], dt:data.dt},
        {values:data.meanProtection, color:protectionColor}], [0,.25], [0,.1,.2,.25], decimal.format, day);
      rulePlot($('#target-rule'), day, data.dailyTarget, data.policyProtection, true);
    }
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
    histogramFigures.forEach((row, k) => {
      const key = variables[k];
      const limit = Math.ceil(Math.max(...data.hist[key].mass[day].flat())*20)/20;
      row.forEach((figure, i) => drawHistogram(figure, day, i, key, limit));
    });
    if (stage > 1) drawBehavior(day);
    drawTimeSeries($('#stage-plot'), dailyRuns.map((run, i) => ({
      values:run.shares.map(shares => shares[1]), color:colors[i]
    })), [0,.2], [0,.05,.1,.15,.2], tickPercent.format, day);
    drawControl(day);
    drawTimeSeries($('#comparison-sir'), [...baseSIR, ...eqSIR], [0, 1], shareAxis, tickPercent.format, day);
    drawTimeSeries($('#comparison-activity'), [
      {values: data.base.activity, color: ink[0], baseline: true},
      {values: data.eq.activity, color: ink[0]},
    ], [.92, 1.05], [.92, .96, 1, 1.05], decimal.format, day);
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
  render(Math.round(data.eq.peak[0]));
})();
