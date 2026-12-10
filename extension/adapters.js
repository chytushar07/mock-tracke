// Site adapters: CSS selectors per mock platform. Anything left out falls back to the
// generic detector in content.js. Add a site by adding an entry; no other code changes.
// Fields (all optional): question (container), label, stem, options (each option element),
// selected (selector matched against each option, or ":checked" for radios), tita (text input),
// section (active section name), mock (mock name), mark (element present when marked),
// submit (buttons that end a section), review: { item, label, correct, yours, time, solution }.
(function (root) {
  root.MT_ADAPTERS = [
    {
      id: 'fake-cat', hosts: [/^localhost$/], exam: null,
      question: '#question', label: '#q-label', stem: '#q-stem', options: '#options .opt',
      selected: '.opt.selected, .opt:has(input:checked)', tita: '#tita', section: '#section-tabs .active',
      mock: '#mock-name', mark: '#q-label.marked', submit: '#submit-section, #submit-test',
      review: { item: '.review-item', label: '.r-label', correct: '.r-correct', yours: '.r-yours', time: '.r-time', solution: '.r-solution' },
    },
    // Real platforms: selectors to be filled from the owner's test runs (see AGENTS.md "Adapters").
  ];
})(typeof self !== 'undefined' ? self : globalThis);
