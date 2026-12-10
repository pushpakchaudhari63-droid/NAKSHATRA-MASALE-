(() => {
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function svgEl(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    return node;
  }

  function renderDailyBarChart(containerEl, series) {
    containerEl.replaceChildren();
    if (!series || series.length === 0) return;

    const width = 560;
    const height = 210;
    const padL = 38;
    const padR = 14;
    const padT = 18;
    const padB = 34;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const maxVal = Math.max(
      10,
      ...series.map((d) => Math.max(d.prodPackets, d.soldPackets))
    );

    const svg = svgEl('svg', {
      viewBox: `0 0 ${width} ${height}`,
      class: 'chart-svg',
      role: 'img',
      'aria-label': '7-Day Production vs Sales Packets'
    });

    // Horizontal grid lines
    for (let i = 0; i <= 4; i++) {
      const y = padT + (plotH * i) / 4;
      const val = Math.round(maxVal * (1 - i / 4));
      svg.appendChild(
        svgEl('line', {
          x1: padL,
          y1: y,
          x2: width - padR,
          y2: y,
          stroke: '#e6d1ab',
          'stroke-dasharray': '3,3',
          'stroke-width': '1'
        })
      );
      const lbl = svgEl('text', {
        x: padL - 6,
        y: y + 4,
        'text-anchor': 'end',
        fill: '#6b4438',
        'font-size': '10',
        'font-weight': '600'
      });
      lbl.textContent = String(val);
      svg.appendChild(lbl);
    }

    const groupW = plotW / series.length;
    const barW = Math.min(18, (groupW - 14) / 2);

    series.forEach((d, idx) => {
      const cx = padL + idx * groupW + groupW / 2;
      const prodH = (d.prodPackets / maxVal) * plotH;
      const soldH = (d.soldPackets / maxVal) * plotH;

      // Production bar (Gold)
      svg.appendChild(
        svgEl('rect', {
          x: cx - barW - 2,
          y: padT + plotH - prodH,
          width: barW,
          height: Math.max(prodH, 2),
          rx: 3,
          fill: '#d49b35'
        })
      );

      // Sales bar (Deep Red)
      svg.appendChild(
        svgEl('rect', {
          x: cx + 2,
          y: padT + plotH - soldH,
          width: barW,
          height: Math.max(soldH, 2),
          rx: 3,
          fill: '#8b1118'
        })
      );

      const xLbl = svgEl('text', {
        x: cx,
        y: height - 10,
        'text-anchor': 'middle',
        fill: '#2d1410',
        'font-size': '10',
        'font-weight': '700'
      });
      xLbl.textContent = d.label;
      svg.appendChild(xLbl);
    });

    containerEl.appendChild(svg);
  }

  function renderPaymentMixBars(containerEl, metrics) {
    containerEl.replaceChildren();
    const totalBilled = (metrics.total_paid_amount || 0) + (metrics.total_unpaid_amount || 0);
    const paidPct = totalBilled > 0 ? Math.round((metrics.total_paid_amount / totalBilled) * 100) : 0;
    const unpaidPct = totalBilled > 0 ? 100 - paidPct : 0;

    const totalMethod = (metrics.cash_received_total || 0) + (metrics.online_received_total || 0);
    const cashPct = totalMethod > 0 ? Math.round((metrics.cash_received_total / totalMethod) * 100) : 0;
    const onlinePct = totalMethod > 0 ? 100 - cashPct : 0;

    const makeBar = (title, leftLabel, leftPct, leftColor, rightLabel, rightPct, rightColor) => {
      const wrap = document.createElement('div');
      wrap.className = 'mix-row';

      const head = document.createElement('div');
      head.className = 'mix-head';
      const t = document.createElement('strong');
      t.textContent = title;
      head.appendChild(t);
      wrap.appendChild(head);

      const track = document.createElement('div');
      track.className = 'mix-track';
      const lBar = document.createElement('div');
      lBar.style.width = `${leftPct}%`;
      lBar.style.background = leftColor;
      const rBar = document.createElement('div');
      rBar.style.width = `${rightPct}%`;
      rBar.style.background = rightColor;
      track.append(lBar, rBar);
      wrap.appendChild(track);

      const legend = document.createElement('div');
      legend.className = 'mix-legend';
      const s1 = document.createElement('span');
      s1.textContent = `${leftLabel} (${leftPct}%)`;
      const s2 = document.createElement('span');
      s2.textContent = `${rightLabel} (${rightPct}%)`;
      legend.append(s1, s2);
      wrap.appendChild(legend);

      return wrap;
    };

    containerEl.appendChild(
      makeBar(
        'Collection Status (Paid vs Unpaid)',
        `Received ₹${(metrics.total_paid_amount || 0).toLocaleString('en-IN')}`,
        paidPct,
        '#1f7a3e',
        `Outstanding ₹${(metrics.total_unpaid_amount || 0).toLocaleString('en-IN')}`,
        unpaidPct,
        '#c0292b'
      )
    );

    containerEl.appendChild(
      makeBar(
        'Payment Mode (Cash vs Online)',
        `Cash ₹${(metrics.cash_received_total || 0).toLocaleString('en-IN')}`,
        cashPct,
        '#d49b35',
        `Online ₹${(metrics.online_received_total || 0).toLocaleString('en-IN')}`,
        onlinePct,
        '#1d4ed8'
      )
    );
  }

  window.NakshatraCharts = {
    renderDailyBarChart,
    renderPaymentMixBars
  };
})();
