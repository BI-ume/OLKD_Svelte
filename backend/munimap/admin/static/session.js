/* Login form and logout links of the server-rendered pages (/admin, /projects).
 * The session lives in a cookie; after either action the page reloads and
 * the server renders what the new session may see.
 *
 * Writes carry the session's CSRF token (munimap/csrf.py), which the server
 * puts into <meta name="csrf-token">. admin.js uses csrfHeaders() too. */

function csrfHeaders(extra) {
  var meta = document.querySelector('meta[name="csrf-token"]');
  return Object.assign({ 'X-CSRF-Token': meta ? meta.content : '' }, extra || {});
}

var loginForm = document.getElementById('login-form');
if (loginForm) {
  loginForm.addEventListener('submit', async function(e) {
    e.preventDefault();
    var error = document.getElementById('login-error');
    error.textContent = '';
    var res;
    try {
      res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: csrfHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          username: loginForm.username.value.trim(),
          password: loginForm.password.value
        })
      });
    } catch (err) {
      error.textContent = 'Anmeldung fehlgeschlagen. Server nicht erreichbar?';
      return;
    }
    if (res.ok) {
      window.location.reload();
      return;
    }
    var data = await res.json().catch(function() { return {}; });
    error.textContent = data.error || 'Anmeldung fehlgeschlagen.';
    loginForm.password.value = '';
    loginForm.password.focus();
  });
}

document.querySelectorAll('[data-logout]').forEach(function(link) {
  link.addEventListener('click', async function(e) {
    e.preventDefault();
    // Ask before the session is gone; only the admin page has a router
    if (window.Router && !Router.confirmLeave()) return;
    await fetch('/api/v1/auth/logout', { method: 'POST', headers: csrfHeaders() });
    window.location.reload();
  });
});
