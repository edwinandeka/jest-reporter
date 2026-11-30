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

    const esc = JestShared.esc;
    const icon = JestShared.icon;

    this.list.html((s.results.testResults || []).map((suite) => {
      const cases = suite.assertionResults && suite.assertionResults.length
        ? suite.assertionResults.map((a) => this.caseHtml(a.status, a.fullName || a.title, a.failureMessages))
        // suite que no llegó a correr (error de compilación, import roto…): su mensaje como caso
        : [this.caseHtml(suite.status, suite.name, suite.message)];

      return `
        <section class="suites-suite is-${esc(suite.status)}">
          <h3 class="suites-head">${icon(suite.status)} <span>${esc(suite.name)}</span></h3>
          <ul class="suites-cases">${cases.join("")}</ul>
        </section>`;
    }).join(""));
  },

  caseHtml: function (status, name, messages) {
    const esc = JestShared.esc;
    const failed = status === "failed";
    const hasBody = failed && messages && String(messages).length;
    const a11y = failed ? 'on-keydown="caseKey" role="button" aria-expanded="false" tabindex="0"' : "";

    return `
      <li class="suites-case is-${esc(status)} is-closed">
        <p class="suites-case-head" on-click="toggleCase" ${a11y}>
          <span class="suites-arrow" aria-hidden="true">▶</span>
          <span>${JestShared.icon(status)}</span>
          <span>${esc(name)}</span>
        </p>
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
