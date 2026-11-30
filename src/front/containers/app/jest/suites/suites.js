/*
 * @module app/jest/suites — suites y casos de la última ejecución.
 *
 * Solo visible con status "results". Los casos son plantilla HTML (no
 * sub-vistas): una ejecución puede traer cientos y montar una vista por caso
 * sería una lectura de disco por cada uno.
 *
 * Escucha "jest:failed-only" (Titan.events) que emite toolbar.
 */
Titan.modules.create({
  scripts: ["jest-shared.js"],

  ready: function () {
    this.applyFailedOnly(!!JestShared.prefs.get().failedOnly);
    Titan.events.on("jest:failed-only", (on) => this.applyFailedOnly(on));

    return JestShared.watchState((s) => this.render(s));
  },

  render: function (s) {
    const visible = s.status === "results" && !!s.results;
    this.container.toggle(visible);
    if (!visible) return;

    this.list.html((s.results.testResults || []).map((suite) => this.suiteHtml(suite)).join(""));

    // el primer fallo ya abierto: es lo que el usuario vino a leer
    const first = this.list.find(".suites-case.is-failed").first();
    if (first.length) this.toggleCase(first.children(".suites-case-head"));
  },

  suiteHtml: function (suite) {
    const esc = JestShared.esc;
    const path = String(suite.name || "").replace(/\\/g, "/");
    const cut = path.lastIndexOf("/");
    const file = path.slice(cut + 1);
    const dir = cut > 0 ? path.slice(0, cut) : "";

    const assertions = suite.assertionResults || [];
    const cases = assertions.length
      ? assertions.map((a) => this.caseHtml(a.status, a.ancestorTitles, a.title || a.fullName, a.duration, a.failureMessages))
      // suite que no llegó a correr (error de compilación, import roto…): su mensaje como caso
      : [this.caseHtml(suite.status, [], "Test suite failed to run", null, suite.message)];

    return `
      <section class="suites-suite is-${esc(suite.status)}">
        <h3 class="suites-head" title="${esc(path)}">
          ${JestShared.icon(suite.status)}
          <span class="suites-path">
            <span class="suites-file">${esc(file)}</span>
            <span class="suites-dir">${esc(dir)}</span>
          </span>
          <span class="suites-meta jest-num">${this.suiteMeta(suite, assertions)}</span>
        </h3>
        <ul class="suites-cases">${cases.join("")}</ul>
      </section>`;
  },

  /** "2 failed · 1 passed · 1 skipped · 38 ms" — solo lo que no es cero */
  suiteMeta: function (suite, assertions) {
    // no llegó a correr: un "0 ms" no dice nada
    if (!assertions.length && suite.status === "failed") return '<span class="jest-fail">failed to run</span>';
    const count = (kind) => assertions.filter((a) => JestShared.statusKind(a.status) === kind).length;
    const parts = [];
    const failed = count("failed");
    const passed = count("passed");
    const skipped = count("skipped");
    if (failed) parts.push(`<span class="jest-fail">${failed} failed</span>`);
    if (passed) parts.push(`${passed} passed`);
    if (skipped) parts.push(`${skipped} skipped`);
    const time = JestShared.duration(suite.endTime - suite.startTime);
    if (time) parts.push(time);
    return parts.join(" · ");
  },

  caseHtml: function (status, ancestors, title, duration, messages) {
    const esc = JestShared.esc;
    const kind = JestShared.statusKind(status);
    const failed = kind === "failed";
    const hasBody = failed && messages && String(messages).length;
    const a11y = failed ? 'on-keydown="caseKey" role="button" aria-expanded="false" tabindex="0"' : "";
    const path = (ancestors || []).length
      ? `<span class="suites-ancestors">${ancestors.map(esc).join(" › ")} › </span>`
      : "";
    const time = duration ? JestShared.duration(duration) : "";

    return `
      <li class="suites-case is-${kind} is-closed">
        <div class="suites-case-head" on-click="toggleCase" ${a11y}>
          ${JestShared.svg("chevron", "suites-arrow")}
          ${JestShared.icon(status)}
          <span class="suites-name">${path}${esc(title)}</span>
          ${time ? `<span class="suites-time jest-num">${time}</span>` : ""}
        </div>
        ${hasBody ? `<div class="suites-case-body"><pre class="jest-pre">${JestShared.formatMessage(messages)}</pre></div>` : ""}
      </li>`;
  },

  applyFailedOnly: function (on) {
    this.list.toggleClass("is-failed-only", !!on);
  },

  toggleCase: function (el) {
    const li = el.closest(".suites-case");
    if (!li.hasClass("is-failed")) return;
    li.toggleClass("is-closed");
    el.attr("aria-expanded", String(!li.hasClass("is-closed")));
  },

  caseKey: function (el, value, event) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    this.toggleCase(el);
  },

  /* enlaces archivo:línea que arma JestShared.formatMessage */
  openLink: function (el, event, data) {
    JestShared.send("jest/open-file", { path: String(data.path), line: Number(data.line) || 1 });
  }
});
