"""Per-session CSRF token.

Every write to the admin and auth APIs has to send the session's token in
the X-CSRF-Token header. Another site can neither read the token nor set the
header on a cross-origin request (no CORS on those paths), so this holds
independently of cookie and CORS settings.

The server pages carry the token in <meta name="csrf-token">; the map app
gets it from /api/v1/auth/me and the login/logout answers.
"""
import hmac
import secrets

from flask import jsonify, request, session

HEADER = 'X-CSRF-Token'
_SESSION_KEY = 'csrf_token'
_SAFE_METHODS = ('GET', 'HEAD', 'OPTIONS')


def csrf_token():
    """The session's token, created on first use."""
    token = session.get(_SESSION_KEY)
    if not token:
        token = rotate_csrf_token()
    return token


def rotate_csrf_token():
    """A fresh token, on login and logout, so a token never outlives a session change."""
    token = secrets.token_urlsafe(32)
    session[_SESSION_KEY] = token
    return token


def check_csrf(include_reads=False):
    """For before_request hooks: an error response if a write lacks a valid token.

    `include_reads`: reads need the token too, for reads with side effects.
    """
    if request.method in _SAFE_METHODS and not include_reads:
        return None
    expected = session.get(_SESSION_KEY)
    sent = request.headers.get(HEADER, '')
    if not expected or not hmac.compare_digest(expected, sent):
        return jsonify({'code': 'csrf',
                        'error': 'Ungültige Anfrage (Sicherheitstoken fehlt oder ist abgelaufen). '
                                 'Bitte laden Sie die Seite neu.'}), 403
    return None
