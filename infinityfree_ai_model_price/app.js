(() => {
  const VERSION = "20261207-price1";
  const W = 980;
  const H = 560;
  const M = { top: 24, right: 40, bottom: 64, left: 76 };
  const PLOT_W = W - M.left - M.right;
  const PLOT_H = H - M.top - M.bottom;
  const X_MIN = 0.05;
  const X_MAX = 100;
  const Y_MIN = 35;
  const Y_MAX = 78;
  const LOG_X_MIN = Math.log10(X_MIN);
  const LOG_X_MAX = Math.log10(X_MAX);

  function blended(m) {
    return (3 * m.inputPer1M + m.outputPer1M) / 4;
  }

  function xScale(price) {
    const p = Math.min(Math.max(price, X_MIN), X_MAX);
    return M.left + ((Math.log10(p) - LOG_X_MIN) / (LOG_X_MAX - LOG_X_MIN)) * PLOT_W;
  }

  function yScale(intel) {
    return M.top + (1 - (intel - Y_MIN) / (Y_MAX - Y_MIN)) * PLOT_H;
  }

  function fmtPrice(v) {
    return v >= 10 ? `$${v.toFixed(0)}` : `$${v.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}`;
  }

  function svgEl(name, attrs = {}) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  }

  function renderChart(svg, points, colors) {
    svg.replaceChildren();
    svg.append(svgEl("rect", { x: 0, y: 0, width: W, height: H, fill: "#fafbfc" }));
    const grid = svgEl("g", { stroke: "#e8eaef", "stroke-width": 1 });
    for (const y of [40, 50, 60, 70]) {
      const yy = yScale(y);
      grid.append(svgEl("line", { x1: M.left, x2: W - M.right, y1: yy, y2: yy }));
    }
    for (const x of [0.1, 0.3, 1, 3, 10, 30, 100]) {
      const xx = xScale(x);
      grid.append(svgEl("line", { x1: xx, x2: xx, y1: M.top, y2: H - M.bottom }));
    }
    svg.append(grid);

    const axis = svgEl("g", { fill: "#86909c", "font-size": 11 });
    for (const y of [40, 50, 60, 70]) {
      const t = svgEl("text", { x: M.left - 8, y: yScale(y) + 4, "text-anchor": "end" });
      t.textContent = String(y);
      axis.append(t);
    }
    for (const x of [0.1, 1, 10, 100]) {
      const t = svgEl("text", { x: xScale(x), y: H - M.bottom + 20, "text-anchor": "middle" });
      t.textContent = fmtPrice(x);
      axis.append(t);
    }
    const xl = svgEl("text", { x: M.left + PLOT_W / 2, y: H - 12, "text-anchor": "middle", fill: "#4e5969" });
    xl.textContent = "混合价 $/1M tokens（对数轴）";
    const yl = svgEl("text", {
      x: 16,
      y: M.top + PLOT_H / 2,
      transform: `rotate(-90 16 ${M.top + PLOT_H / 2})`,
      "text-anchor": "middle",
      fill: "#4e5969",
    });
    yl.textContent = "智力指数";
    axis.append(xl, yl);
    svg.append(axis);

    const dots = svgEl("g");
    for (const m of points) {
      const x = xScale(blended(m));
      const y = yScale(m.intelligence);
      const color = colors[m.vendor] ?? "#4e5969";
      dots.append(
        svgEl("circle", {
          cx: x,
          cy: y,
          r: 5,
          fill: color,
          stroke: "#fff",
          "stroke-width": 1.5,
        }),
      );
      const label = svgEl("text", {
        x: x + 7,
        y: y + 3,
        "font-size": 10,
        fill: "#1d2129",
      });
      label.textContent = m.name;
      dots.append(label);
    }
    svg.append(dots);
  }

  function renderLegend(container, colors, vendors) {
    container.replaceChildren();
    for (const v of vendors) {
      const span = document.createElement("span");
      const dot = document.createElement("i");
      dot.style.background = colors[v] ?? "#4e5969";
      span.append(dot, document.createTextNode(v));
      container.append(span);
    }
  }

  function renderTable(tbody, points, colors) {
    tbody.replaceChildren();
    const sorted = [...points].sort((a, b) => b.intelligence - a.intelligence || blended(a) - blended(b));
    for (const m of sorted) {
      const tr = document.createElement("tr");
      const mix = blended(m);
      const color = colors[m.vendor] ?? "#4e5969";
      tr.innerHTML = `
        <td><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${color};margin-right:6px"></span>${m.name}</td>
        <td>${m.vendor}</td>
        <td class="num">${m.intelligence}</td>
        <td class="num">${m.inputPer1M.toFixed(2)}</td>
        <td class="num">${m.outputPer1M.toFixed(2)}</td>
        <td class="num">${mix.toFixed(2)}</td>
      `;
      tbody.append(tr);
    }
  }

  fetch(`data.json?v=${encodeURIComponent(VERSION)}`)
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    })
    .then((payload) => {
      const points = payload.points ?? [];
      const colors = payload.vendorColors ?? {};
      document.getElementById("snapshotLine").textContent = `数据快照：${payload.snapshotDate ?? "—"}`;
      const vendors = [...new Set(points.map((p) => p.vendor))];
      renderChart(document.getElementById("chart"), points, colors);
      renderLegend(document.getElementById("legend"), colors, vendors);
      renderTable(document.getElementById("tableBody"), points, colors);
    })
    .catch(() => {
      document.getElementById("snapshotLine").textContent = "加载 data.json 失败";
    });
})();