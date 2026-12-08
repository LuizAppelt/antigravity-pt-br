(function (root, factory) {
  var api = factory();
  if (typeof globalThis !== 'undefined') {
    globalThis.__agPtBrTranslator = api;
  } else if (root) {
    root.__agPtBrTranslator = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SAFE_ATTRIBUTES = ['placeholder', 'title', 'aria-label'];

  var SKIP_TAGS = Object.create(null);
  SKIP_TAGS.SCRIPT = true;
  SKIP_TAGS.STYLE = true;
  SKIP_TAGS.CODE = true;
  SKIP_TAGS.PRE = true;
  SKIP_TAGS.TEXTAREA = true;
  SKIP_TAGS.INPUT = true;
  SKIP_TAGS.NOSCRIPT = true;

  var SKIP_SELECTORS = [
    '[contenteditable="true"]',
    '[data-ag-ptbr-skip]',
    '.markdown-body',
    '.prose',
    '.chat-message',
    '.message-content',
    '.monaco-editor',
    '.xterm',
    '[data-message-id]',
    '[data-role="assistant"]',
    '[data-role="user"]'
  ];

  var SKIP_SELECTOR_COMBINED = SKIP_SELECTORS.join(',');

  var originalTextMap = new WeakMap();
  var originalAttrMap = new WeakMap();

  var state = {
    mounted: false,
    mode: 'host',
    locale: 'pt-BR',
    exact: Object.create(null),
    exactCount: 0,
    patterns: [],
    optionPatterns: [],
    observer: null,
    rootNode: null,
    isApplying: false,
    pendingNodes: new Set(),
    flushScheduled: false,
    flushHandle: null,
    flushKind: null,
    modifiedTextNodes: new Set(),
    modifiedElements: new Set(),
    missingStrings: new Set(),
    runs: 0
  };

  function recordMissingString(raw) {
    if (!state.mounted || state.missingStrings.size >= 500) return;
    if (typeof raw !== 'string') return;
    var t = raw.trim();
    if (t.length < 3 || t.length > 140) return;
    if (/^[\d\s.,:%+\-*/()[\]{}]+$/.test(t)) return;
    if (/^(?:https?:\/\/|file:\/\/|[a-zA-Z]:\\|\/)/i.test(t)) return;
    if (/[áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]/.test(t)) return;
    if (!/[a-zA-Z]{2,}/.test(t)) return;
    state.missingStrings.add(t);
  }

  function compilePatternList(list) {
    var compiled = [];
    if (!Array.isArray(list)) {
      return compiled;
    }
    for (var i = 0; i < list.length; i++) {
      var entry = list[i];
      var source = null;
      var flags = '';
      var replacement = null;

      if (Array.isArray(entry)) {
        source = entry[0];
        flags = typeof entry[1] === 'string' ? entry[1] : '';
        replacement = entry[2];
      } else if (entry && typeof entry === 'object') {
        source = entry.regex;
        flags = typeof entry.flags === 'string' ? entry.flags : '';
        replacement = entry.replacement;
      }

      if (typeof source !== 'string' || typeof replacement !== 'string') {
        continue;
      }

      try {
        compiled.push({
          re: new RegExp(source, flags),
          replacement: replacement
        });
      } catch (_err) {
        // Ignore invalid regex entries safely.
      }
    }
    return compiled;
  }

  function buildExactMap(exactObj) {
    var map = Object.create(null);
    var count = 0;
    if (exactObj && typeof exactObj === 'object') {
      var keys = Object.keys(exactObj);
      for (var i = 0; i < keys.length; i++) {
        var key = keys[i];
        var val = exactObj[key];
        if (typeof val === 'string') {
          map[key] = val;
          count++;
        }
      }
    }
    return { map: map, count: count };
  }

  function translateString(raw, isOption) {
    if (typeof raw !== 'string' || raw.length === 0) {
      return raw;
    }

    var direct = state.exact[raw];
    if (typeof direct === 'string') {
      return direct;
    }

    var trimmed = raw.trim();
    if (trimmed.length === 0) {
      return raw;
    }

    var leadIdx = raw.indexOf(trimmed);
    var leading = leadIdx > 0 ? raw.slice(0, leadIdx) : '';
    var trailing = leadIdx + trimmed.length < raw.length ? raw.slice(leadIdx + trimmed.length) : '';

    var exactMatch = state.exact[trimmed];
    if (typeof exactMatch === 'string') {
      return leading + exactMatch + trailing;
    }

    if (isOption && state.optionPatterns.length > 0) {
      for (var o = 0; o < state.optionPatterns.length; o++) {
        var optPat = state.optionPatterns[o];
        if (optPat.re.test(trimmed)) {
          optPat.re.lastIndex = 0;
          var optOut = trimmed.replace(optPat.re, optPat.replacement);
          if (optOut !== trimmed) {
            return leading + optOut + trailing;
          }
        }
      }
    }

    for (var i = 0; i < state.patterns.length; i++) {
      var pat = state.patterns[i];
      if (pat.re.test(trimmed)) {
        pat.re.lastIndex = 0;
        var replaced = trimmed.replace(pat.re, pat.replacement);
        if (replaced !== trimmed) {
          return leading + replaced + trailing;
        }
      }
    }

    return raw;
  }

  function isSkippedElement(el) {
    if (!el || el.nodeType !== 1) {
      return false;
    }
    var tag = el.tagName ? String(el.tagName).toUpperCase() : '';
    if (SKIP_TAGS[tag]) {
      return true;
    }
    if (typeof el.getAttribute === 'function') {
      if (el.getAttribute('contenteditable') === 'true') {
        return true;
      }
      if (el.hasAttribute && el.hasAttribute('data-ag-ptbr-skip')) {
        return true;
      }
      if (el.getAttribute('data-ag-ptbr-skip') !== null) {
        return true;
      }
    }
    if (typeof el.matches === 'function') {
      try {
        if (el.matches(SKIP_SELECTOR_COMBINED)) {
          return true;
        }
      } catch (_err) {
        // Ignore selector errors on non-standard elements.
      }
    }
    return false;
  }

  function hasSkippedAncestor(node) {
    var cur = node && node.nodeType === 1 ? node : node ? node.parentNode : null;
    while (cur && cur.nodeType === 1) {
      if (isSkippedElement(cur)) {
        return true;
      }
      cur = cur.parentNode;
    }
    return false;
  }

  function translateTextNode(textNode) {
    if (!textNode || textNode.nodeType !== 3) {
      return;
    }
    if (hasSkippedAncestor(textNode)) {
      return;
    }

    var current = textNode.nodeValue;
    if (typeof current !== 'string' || current.length === 0) {
      return;
    }

    var parent = textNode.parentNode;
    var isOption = !!(parent && parent.tagName && String(parent.tagName).toUpperCase() === 'OPTION');
    var translated = translateString(current, isOption);

    if (translated !== current) {
      if (!originalTextMap.has(textNode)) {
        originalTextMap.set(textNode, current);
      }
      state.modifiedTextNodes.add(textNode);
      textNode.nodeValue = translated;
    } else {
      recordMissingString(current);
    }
  }

  function translateElementAttributes(el) {
    if (!el || el.nodeType !== 1 || typeof el.getAttribute !== 'function' || typeof el.setAttribute !== 'function') {
      return;
    }
    if (hasSkippedAncestor(el)) {
      return;
    }

    for (var i = 0; i < SAFE_ATTRIBUTES.length; i++) {
      var attr = SAFE_ATTRIBUTES[i];
      var val = el.getAttribute(attr);
      if (typeof val !== 'string' || val.length === 0) {
        continue;
      }
      var translated = translateString(val, false);
      if (translated !== val) {
        var attrRecord = originalAttrMap.get(el);
        if (!attrRecord) {
          attrRecord = Object.create(null);
          originalAttrMap.set(el, attrRecord);
        }
        if (!(attr in attrRecord)) {
          attrRecord[attr] = val;
        }
        state.modifiedElements.add(el);
        el.setAttribute(attr, translated);
      }
    }
  }

  function walkAndTranslate(node) {
    if (!node) {
      return;
    }

    if (node.nodeType === 3) {
      translateTextNode(node);
      return;
    }

    if (node.nodeType === 1) {
      if (isSkippedElement(node)) {
        return;
      }
      translateElementAttributes(node);
    }

    var children = node.childNodes;
    if (!children || children.length === 0) {
      return;
    }
    for (var i = 0; i < children.length; i++) {
      walkAndTranslate(children[i]);
    }
  }

  function cancelScheduledFlush() {
    if (!state.flushScheduled) {
      return;
    }
    state.flushScheduled = false;
    if (state.flushKind === 'raf' && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(state.flushHandle);
    } else if (state.flushKind === 'timeout' && typeof clearTimeout === 'function') {
      clearTimeout(state.flushHandle);
    }
    state.flushHandle = null;
    state.flushKind = null;
  }

  function flushQueue() {
    state.flushScheduled = false;
    state.flushHandle = null;
    state.flushKind = null;

    if (!state.mounted || state.pendingNodes.size === 0) {
      state.pendingNodes.clear();
      return;
    }

    var batch = Array.from(state.pendingNodes);
    state.pendingNodes.clear();

    state.isApplying = true;
    try {
      for (var i = 0; i < batch.length; i++) {
        walkAndTranslate(batch[i]);
      }
      state.runs++;
    } finally {
      state.isApplying = false;
    }
  }

  function scheduleFlush() {
    if (state.flushScheduled || !state.mounted) {
      return;
    }
    state.flushScheduled = true;
    if (typeof requestAnimationFrame === 'function') {
      state.flushKind = 'raf';
      state.flushHandle = requestAnimationFrame(flushQueue);
    } else {
      state.flushKind = 'timeout';
      state.flushHandle = setTimeout(flushQueue, 16);
    }
  }

  function handleMutations(records) {
    if (state.isApplying || !state.mounted || !Array.isArray(records)) {
      return;
    }
    var addedAny = false;
    for (var i = 0; i < records.length; i++) {
      var rec = records[i];
      if (rec.type === 'childList' && rec.addedNodes) {
        for (var j = 0; j < rec.addedNodes.length; j++) {
          state.pendingNodes.add(rec.addedNodes[j]);
          addedAny = true;
        }
      } else if (rec.type === 'characterData' && rec.target) {
        state.pendingNodes.add(rec.target);
        addedAny = true;
      } else if (rec.type === 'attributes' && rec.target) {
        state.pendingNodes.add(rec.target);
        addedAny = true;
      }
    }
    if (addedAny) {
      scheduleFlush();
    }
  }

  function restoreAll() {
    state.isApplying = true;
    try {
      state.modifiedTextNodes.forEach(function (textNode) {
        if (originalTextMap.has(textNode)) {
          textNode.nodeValue = originalTextMap.get(textNode);
          originalTextMap.delete(textNode);
        }
      });
      state.modifiedTextNodes.clear();

      state.modifiedElements.forEach(function (el) {
        var record = originalAttrMap.get(el);
        if (record && typeof el.setAttribute === 'function') {
          var attrs = Object.keys(record);
          for (var i = 0; i < attrs.length; i++) {
            el.setAttribute(attrs[i], record[attrs[i]]);
          }
          originalAttrMap.delete(el);
        }
      });
      state.modifiedElements.clear();
    } finally {
      state.isApplying = false;
    }
  }

  function destroy() {
    cancelScheduledFlush();
    state.pendingNodes.clear();

    if (state.observer && typeof state.observer.disconnect === 'function') {
      state.observer.disconnect();
    }
    state.observer = null;
    state.rootNode = null;

    restoreAll();

    state.mounted = false;
    return getStats();
  }

  function mount(options) {
    var opts = options && typeof options === 'object' ? options : {};
    var dict = opts.dict && typeof opts.dict === 'object' ? opts.dict : {};

    if (state.mounted) {
      destroy();
    }

    var builtExact = buildExactMap(dict.exact);
    state.exact = builtExact.map;
    state.exactCount = builtExact.count;
    state.patterns = compilePatternList(dict.patterns);
    state.optionPatterns = compilePatternList(dict.optionPatterns);
    state.mode = typeof opts.mode === 'string' && opts.mode ? opts.mode : 'host';
    state.locale = typeof dict.locale === 'string' && dict.locale ? dict.locale : 'pt-BR';
    state.runs = 0;

    var targetRoot = opts.root || (typeof document !== 'undefined' ? (document.body || document.documentElement) : null);
    state.rootNode = targetRoot;
    state.mounted = true;

    if (targetRoot) {
      state.isApplying = true;
      try {
        walkAndTranslate(targetRoot);
        state.runs++;
      } finally {
        state.isApplying = false;
      }

      if (typeof MutationObserver === 'function') {
        state.observer = new MutationObserver(handleMutations);
        state.observer.observe(targetRoot, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: SAFE_ATTRIBUTES
        });
      }
    }

    return getStats();
  }

  function getStats() {
    return {
      mounted: state.mounted,
      mode: state.mode,
      locale: state.locale,
      exactCount: state.exactCount,
      patternCount: state.patterns.length,
      translatedTextNodes: state.modifiedTextNodes.size,
      translatedAttributes: state.modifiedElements.size,
      missingCount: state.missingStrings.size,
      runs: state.runs
    };
  }

  function getMissingStrings() {
    return Array.from(state.missingStrings);
  }

  return {
    mount: mount,
    destroy: destroy,
    getStats: getStats,
    getMissingStrings: getMissingStrings
  };
});
