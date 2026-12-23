/* OLKD Admin – every view has its own URL, so it can be bookmarked and
 * reached with the browser's back/forward buttons.
 *
 *   /admin/maps/list          /admin/maps/edit/<file>.yaml
 *   /admin/users/edit/<id>    /admin/logs/alkis    … see ROUTES
 *
 * The server delivers the same page for all of them (views.py); render()
 * opens the view that belongs to the current URL. Ordinary links to these
 * URLs work everywhere: the click handler below opens them without a reload.
 */
var Router = (function() {
  // admin.js section name → URL segment and actions; the first one is the default
  var ROUTES = {
    'app':                { base: 'maps',       actions: ['list', 'edit'] },
    'layers':             { base: 'layers',     actions: ['list', 'edit'] },
    'users':              { base: 'users',      actions: ['list', 'add', 'edit', 'duplicate'] },
    'groups':             { base: 'groups',     actions: ['list', 'add', 'edit'] },
    'protected-layers':   { base: 'layer-auth', actions: ['list', 'edit'] },
    'protected-projects': { base: 'projects',   actions: ['list', 'edit'] },
    'alkis-logs':         { base: 'logs',       actions: ['alkis'] }
  };
  var ACTIONS_WITH_ID = ['edit', 'duplicate'];

  // Position in this tab's history; tells back from forward in onPopState()
  var index = 0;
  var restoring = false;
  // Counts the opened views, see guard()
  var viewCount = 0;

  function path(section, action, id) {
    var route = ROUTES[section];
    return '/admin/' + route.base + '/' + (action || route.actions[0]) +
      (id != null ? '/' + encodeURIComponent(id) : '');
  }

  // → {section, action, id}, or null if the path is not an admin view
  function parse(pathname) {
    var parts = pathname.split('/').filter(Boolean);
    if (parts[0] !== 'admin' || parts.length > 4) return null;
    var section = Object.keys(ROUTES).find(function(s) { return ROUTES[s].base === parts[1]; });
    // Sections can be switched off on the server (ALKIS); then they have no menu entry
    if (!section || !document.querySelector('.sidebar-nav li[data-section="' + section + '"]')) return null;
    var action = parts[2] || ROUTES[section].actions[0];
    if (ROUTES[section].actions.indexOf(action) < 0) return null;
    if ((ACTIONS_WITH_ID.indexOf(action) > -1) !== (parts.length === 4)) return null;
    try {
      return { section: section, action: action, id: parts[3] && decodeURIComponent(parts[3]) };
    } catch (e) {
      return null;
    }
  }

  function render() {
    viewCount++;
    var route = parse(location.pathname);
    if (!route) {
      history.replaceState({ index: index }, '', path('app'));
      route = parse(location.pathname);
    }
    return loadSection(route.section, route.action, route.id);
  }

  // Returns a function that tells whether another view was opened since.
  // Views check it after waiting for the server, so that a late answer
  // cannot overwrite the view the user has moved on to.
  function guard() {
    var count = viewCount;
    return function() { return count !== viewCount; };
  }

  // ── Unsaved changes ───────────────────────────────────────────────────────
  function isDirty() {
    return dirty || Accounts.isDirty();
  }

  function confirmLeave() {
    if (isDirty() && !confirm('Ungespeicherte Änderungen verwerfen?')) return false;
    dirty = false;
    Accounts.discard();
    return true;
  }

  // ── Navigation ────────────────────────────────────────────────────────────
  // replace: the current view should not stay in the history (e.g. the empty
  // form once the new user exists). Resolves when the view is shown.
  async function go(url, replace) {
    if (!confirmLeave()) return;
    if (replace || url === location.pathname) {
      history.replaceState({ index: index }, '', url);
    } else {
      index++;
      history.pushState({ index: index }, '', url);
    }
    await render();
  }

  function onPopState() {
    if (restoring) {
      restoring = false;
      return;
    }
    if (!history.state || history.state.index === index) return;
    if (!confirmLeave()) {
      // The browser has already changed the URL: go back to where we were
      restoring = true;
      history.go(index - history.state.index);
      return;
    }
    index = history.state.index;
    render();
  }

  function onClick(e) {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    var link = e.target.closest('a[href^="/admin/"]');
    if (!link || link.target || !parse(link.pathname)) return;
    e.preventDefault();
    go(link.pathname);
  }

  function start() {
    if (history.state && history.state.index != null) index = history.state.index;
    else history.replaceState({ index: index }, '');
    window.addEventListener('popstate', onPopState);
    window.addEventListener('beforeunload', function(e) { if (isDirty()) e.preventDefault(); });
    document.addEventListener('click', onClick);
    render();
  }

  return {
    path: path,
    go: go,
    guard: guard,
    confirmLeave: confirmLeave,
    start: start
  };
})();
