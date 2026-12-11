"""Username/password check shared by the login form and HTTP Basic clients."""
import datetime

from flask import current_app

from munimap.extensions import db
from munimap.model import MBUser


class CredentialsRefused(Exception):
    def __init__(self, message, status):
        super().__init__(message)
        self.message = message
        self.status = status


def check_credentials(username, password):
    """The user if the credentials are valid, else CredentialsRefused.

    Same order and outcome as the AngularJS app (munimap/views/user.py):
    a wrong password counts as a failed attempt, a success resets the count.
    """
    user = MBUser.by_name(username or '')
    if not user:
        raise CredentialsRefused('Benutzername oder Passwort nicht korrekt', 401)
    if not user.mb_user_active:
        raise CredentialsRefused('Benutzer nicht aktiv. Bitte kontaktieren Sie uns.', 403)
    if user.mb_user_valid_to is not None and datetime.date.today() > user.mb_user_valid_to:
        raise CredentialsRefused('Benutzerkonto ist abgelaufen. Bitte kontaktieren Sie uns.', 403)
    if user.mb_user_login_count >= current_app.config['MAX_INVALID_LOGIN_ATTEMPTS']:
        # A successful password recovery resets the counter, so users with a
        # mail address can unlock themselves.
        raise CredentialsRefused('Zu viele ungültige Versuche. Setzen Sie Ihr Passwort über '
                                 '„Passwort vergessen?“ zurück oder wenden Sie sich an uns.', 403)
    if not user.check_password(password or ''):
        user.mb_user_login_count += 1
        db.session.commit()
        raise CredentialsRefused('Benutzername oder Passwort nicht korrekt', 401)

    if user.mb_user_login_count:
        user.mb_user_login_count = 0
        db.session.commit()
    return user
