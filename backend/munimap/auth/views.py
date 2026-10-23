import datetime
import logging

from flask import Blueprint, current_app, jsonify, render_template, request
from flask_login import current_user, login_required, login_user, logout_user

from munimap.csrf import check_csrf, csrf_token, rotate_csrf_token
from munimap.extensions import db, login_manager
from munimap.mail import send_mail
from munimap.model import EmailVerification, MBUser, password_error

log = logging.getLogger('munimap.auth')

auth_bp = Blueprint('auth', __name__, url_prefix='/api/v1/auth', template_folder='templates')


@login_manager.user_loader
def load_user(user_id):
    # Re-checked on every request, so deactivating or expiring an account
    # ends its sessions too.
    user = db.session.get(MBUser, int(user_id))
    if user is None or user.is_disabled:
        return None
    return user


@login_manager.unauthorized_handler
def unauthorized():
    return jsonify({'error': 'Nicht angemeldet'}), 401


def _error(message, status=400):
    return jsonify({'error': message}), status


@auth_bp.before_request
def require_csrf_token():
    return check_csrf()


# Writes carry the CSRF token (munimap/csrf.py); request.get_json() also
# rejects anything that is not application/json with 415.

@auth_bp.post('/login')
def login():
    data = request.get_json()
    user = MBUser.by_name(data.get('username', ''))

    # Same order and outcome as the AngularJS app (munimap/views/user.py)
    if not user:
        return _error('Benutzername oder Passwort nicht korrekt', 401)
    if not user.mb_user_active:
        return _error('Benutzer nicht aktiv. Bitte kontaktieren Sie uns.', 403)
    if user.mb_user_valid_to is not None and datetime.date.today() > user.mb_user_valid_to:
        return _error('Benutzerkonto ist abgelaufen. Bitte kontaktieren Sie uns.', 403)
    if user.mb_user_login_count >= current_app.config['MAX_INVALID_LOGIN_ATTEMPTS']:
        # A successful password recovery resets the counter, so users with a
        # mail address can unlock themselves.
        return _error('Zu viele ungültige Versuche. Setzen Sie Ihr Passwort über „Passwort vergessen?“ '
                      'zurück oder wenden Sie sich an uns.', 403)
    if not user.check_password(data.get('password', '')):
        user.mb_user_login_count += 1
        db.session.commit()
        return _error('Benutzername oder Passwort nicht korrekt', 401)

    login_user(user, remember=True)
    user.mb_user_login_count = 0
    db.session.commit()
    return jsonify({'user': user.to_session_dict(), 'csrfToken': rotate_csrf_token()})


@auth_bp.post('/logout')
def logout():
    logout_user()
    return jsonify({'ok': True, 'csrfToken': rotate_csrf_token()})


@auth_bp.get('/me')
def me():
    user = current_user.to_session_dict() if current_user.is_authenticated else None
    return jsonify({'user': user, 'csrfToken': csrf_token()})


@auth_bp.post('/password')
@login_required
def change_password():
    data = request.get_json()
    if not current_user.check_password(data.get('passwordOld', '')):
        return _error('Das alte Passwort ist nicht korrekt')
    error = password_error(data.get('password'))
    if error:
        return _error(error)
    current_user.update_password(data['password'])
    db.session.commit()
    return jsonify({'message': 'Passwort geändert'})


@auth_bp.post('/password/recover')
def request_recovery():
    data = request.get_json()
    user = MBUser.by_name(data.get('username', ''))

    # Answer the same either way, so the endpoint does not reveal which
    # usernames exist.
    if user and user.email and not user.is_disabled:
        recover = EmailVerification.recover(user)
        db.session.add(recover)
        db.session.commit()
        base_url = current_app.config.get('PUBLIC_URL') or request.host_url
        url = f"{base_url.rstrip('/')}/password/recover/{recover.hash}"
        try:
            send_mail(
                user.email,
                'onlineKARTENdienst: Passwort zurücksetzen',
                render_template('recover_mail.txt', user=user, url=url)
            )
        except OSError as e:
            log.error(f'Recovery mail for user {user.id} failed: {e}')
            return _error('Die E-Mail konnte nicht gesendet werden. Bitte versuchen Sie es später erneut.', 502)
    else:
        log.info('Password recovery requested for an unknown, disabled or mail-less user')

    return jsonify({'message': 'Falls ein Konto mit E-Mail-Adresse existiert, wurde eine E-Mail mit Anweisungen versendet.'})


def _valid_recovery(token):
    verify = EmailVerification.by_hash(token)
    if verify is None or verify.expired:
        return None
    return verify


@auth_bp.get('/password/recover/<token>')
def check_recovery(token):
    verify = _valid_recovery(token)
    if verify is None:
        return _error('Der Link ist ungültig oder abgelaufen. Bitte fordern Sie einen neuen an.', 404)
    return jsonify({'username': verify.user.name})


@auth_bp.post('/password/recover/<token>')
def set_recovered_password(token):
    verify = _valid_recovery(token)
    if verify is None:
        return _error('Der Link ist ungültig oder abgelaufen. Bitte fordern Sie einen neuen an.', 404)
    data = request.get_json()
    error = password_error(data.get('password'))
    if error:
        return _error(error)

    user = verify.user
    user.update_password(data['password'])
    user.mb_user_login_count = 0
    db.session.delete(verify)
    db.session.commit()
    if user.is_disabled:
        return jsonify({'message': 'Passwort geändert', 'user': None, 'csrfToken': csrf_token()})
    login_user(user)
    return jsonify({'message': 'Passwort geändert', 'user': user.to_session_dict(),
                    'csrfToken': rotate_csrf_token()})
