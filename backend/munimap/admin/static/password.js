/* Password pages (forgot, recover, change): sends a form[data-password-form]
 * to its data-endpoint as JSON, with the CSRF token (csrfHeaders() in
 * session.js). The repeated password stays in the browser.
 *
 * After success: data-success → go there; data-done="replace" → the message
 * replaces the form; data-done="reset" → message and empty form. */

document.querySelectorAll('form[data-password-form]').forEach(function(form) {
  var message = form.querySelector('.form-message');

  function show(text, ok) {
    message.textContent = text;
    message.className = 'form-message ' + (ok ? 'form-success' : 'login-error');
  }

  form.addEventListener('submit', async function(e) {
    e.preventDefault();
    show('', true);

    var repeat = form.elements.password2;
    if (repeat && repeat.value !== form.elements.password.value) {
      show('Die beiden Passwörter stimmen nicht überein.', false);
      repeat.focus();
      return;
    }

    var body = {};
    Array.prototype.forEach.call(form.elements, function(el) {
      if (el.name && el.name !== 'password2') {
        body[el.name] = el.name === 'username' ? el.value.trim() : el.value;
      }
    });

    var button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    var res, data;
    try {
      res = await fetch(form.dataset.endpoint, {
        method: 'POST',
        headers: csrfHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body)
      });
      data = await res.json().catch(function() { return {}; });
    } catch (err) {
      button.disabled = false;
      show('Server nicht erreichbar. Bitte versuchen Sie es später erneut.', false);
      return;
    }
    button.disabled = false;

    if (!res.ok) {
      show(data.error || 'Das hat nicht geklappt.', false);
      return;
    }
    if (form.dataset.success) {
      window.location.assign(form.dataset.success);
    } else if (form.dataset.done === 'replace') {
      var done = document.createElement('p');
      done.className = 'form-success';
      done.textContent = data.message;
      form.replaceWith(done);
    } else {
      form.reset();
      show(data.message, true);
    }
  });
});
