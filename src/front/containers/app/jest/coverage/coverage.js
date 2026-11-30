/*
 * @module app/jest/coverage — tabla de cobertura de la última ejecución con Coverage.
 *
 * Solo visible con resultados que traen cobertura. Cada archivo abre el
 * código (VS Code pinta ahí la cobertura línea por línea).
 */
Titan.modules.create({
  scripts: ["jest-shared.js"],

  ready: function () {
    JestShared.paintIcons(this.container);
    return JestShared.watchState((s) => this.render(s));
  },

  render: function (s) {
    const coverage = s.status === "results" ? s.coverage : null;
    this.container.toggle(!!coverage);
    if (!coverage) return;

    const files = coverage.files || [];
    this.summary.text(`${files.length} ${files.length === 1 ? "file" : "files"}`);

    if (!files.length) {
      this.rows.html('<tr><td class="coverage-file" colspan="5">No source files were loaded by these tests.</td></tr>');
      this.foot.empty();
      return;
    }

    const esc = JestShared.esc;
    this.rows.html(files.map((f) => `
      <tr>
        <td class="coverage-file" title="${esc(f.path)}">
          <a href="#" class="coverage-link" on-click="openFile" data-path="${esc(f.path)}">${esc(f.relative)}</a>
        </td>
        ${this.cells(f)}
      </tr>`).join(""));

    this.foot.html(files.length > 1 ? `<tr><td class="coverage-file">All files</td>${this.cells(coverage.totals)}</tr>` : "");
  },

  cells: function (c) {
    const cell = (count, extra) => {
      const p = JestShared.percent(count);
      const width = p.value === null ? 0 : p.value;
      const detail = count && count.total ? `${count.covered} / ${count.total}` : "nothing to measure";
      return `
        <td class="${extra ? "coverage-extra" : ""}" title="${detail}">
          <span class="coverage-cell is-${p.level}">
            <span class="coverage-pct">${p.text}</span>
            <span class="coverage-bar" aria-hidden="true"><span style="width:${width.toFixed(1)}%"></span></span>
          </span>
        </td>`;
    };
    return cell(c.statements) + cell(c.branches, true) + cell(c.functions, true) + cell(c.lines);
  },

  openFile: function (el, event, data) {
    JestShared.send("jest/open-file", { path: String(data.path), line: 1 });
  }
});
